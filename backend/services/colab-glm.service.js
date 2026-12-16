import net from 'node:net';
import { config } from '../config/index.js';
import { sanitizeText } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { runtimeSettingsRepository } from '../repositories/index.js';

export const COLAB_GLM_SETTINGS_KEY = 'colab_glm_endpoint';
const HEALTH_CACHE_TTL_MS = 15_000;
const HEALTH_TIMEOUT_MS = 4_000;
const ALLOWED_QUANT_TIERS = new Set(['2.51', '3.05', '4.05']);

function parseAllowedHosts(rawAllowed) {
  const value = rawAllowed !== undefined && rawAllowed !== null
    ? String(rawAllowed)
    : (process.env.GLM_ALLOWED_HOSTS ?? config.GLM_ALLOWED_HOSTS ?? '.trycloudflare.com');
  return value
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean);
}

function isPrivateOrReservedIp(hostname) {
  const clean = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) return true;
    if (/^fe[89ab][0-9a-f]?:/i.test(clean)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(clean) || /^f[cd][0-9a-f]{0,2}$/i.test(clean)) return true;
    return true; // Reject raw IPv6 literals
  }

  return false;
}

function matchesAllowlist(hostname, allowedHosts) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    return false;
  }
  return allowedHosts.some(pattern => {
    if (pattern.startsWith('.')) {
      return hostname.endsWith(pattern) && hostname.length > pattern.length;
    }
    return hostname === pattern;
  });
}

function sanitizeQuantTier(rawTier) {
  if (rawTier === undefined || rawTier === null || rawTier === '') {
    return '3.05';
  }
  const clean = String(rawTier).trim();
  if (ALLOWED_QUANT_TIERS.has(clean)) {
    return clean;
  }
  if (!/^[a-zA-Z0-9._-]{1,24}$/.test(clean)) {
    throw new ValidationError('Invalid quantTier format', 'quantTier');
  }
  return clean;
}

function sanitizeModelName(rawModel) {
  const fallback = process.env.GLM_MODEL || config.GLM_MODEL || 'glm-5.3-flash-uncensored-3.05bpw';
  if (rawModel === undefined || rawModel === null || String(rawModel).trim() === '') {
    return fallback;
  }
  const clean = String(rawModel).trim();
  if (clean.length > 128 || /[\r\n\0]/.test(clean)) {
    throw new ValidationError('Invalid modelName', 'modelName');
  }
  return clean;
}

function sanitizeMaxContext(rawMaxContext) {
  if (rawMaxContext === undefined || rawMaxContext === null || rawMaxContext === '') {
    return 131072;
  }
  const num = Number(rawMaxContext);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw new ValidationError('maxContext must be an integer', 'maxContext');
  }
  return Math.max(1024, Math.min(1048576, num));
}

/**
 * Validate and normalize a Colab GLM endpoint URL with strict SSRF and host-allowlist guards.
 */
export function validateEndpointUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ValidationError('endpointUrl is required', 'endpointUrl');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError('endpointUrl must be a valid URL', 'endpointUrl');
  }

  if (parsed.username || parsed.password) {
    throw new ValidationError('endpointUrl must not contain credentials', 'endpointUrl');
  }

  if (parsed.search || parsed.hash) {
    throw new ValidationError('endpointUrl must not contain query parameters or hash fragments', 'endpointUrl');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowedHosts = parseAllowedHosts(options.allowedHosts);
  const nodeEnv = String(process.env.NODE_ENV || '').toLowerCase();
  const isDevOrTest = nodeEnv === 'test' || nodeEnv === 'development';
  const isLocalHost = hostname === '127.0.0.1' || hostname === 'localhost';
  const localHttpAllowed = Boolean(
    options.allowLocalHttp ||
    String(process.env.GLM_ALLOW_LOCAL_HTTP || '').toLowerCase() === 'true' ||
    allowedHosts.some(h => h === '127.0.0.1' || h === 'localhost')
  );

  if (parsed.protocol === 'https:') {
    // HTTPS allowed subject to host & IP checks below
  } else if (parsed.protocol === 'http:' && isDevOrTest && isLocalHost && localHttpAllowed) {
    // Explicit local HTTP allowed ONLY in development/test
  } else {
    throw new ValidationError('endpointUrl must use https:', 'endpointUrl');
  }

  const allowLoopbackIp = isDevOrTest && isLocalHost && localHttpAllowed;
  if (!allowLoopbackIp && (net.isIP(hostname) !== 0 || isPrivateOrReservedIp(hostname))) {
    throw new ValidationError('endpointUrl cannot target private, link-local, or raw IP addresses', 'endpointUrl');
  }

  if (!matchesAllowlist(hostname, allowedHosts)) {
    throw new ValidationError('endpointUrl hostname is not in GLM_ALLOWED_HOSTS allowlist', 'endpointUrl');
  }

  return parsed.origin;
}

export class ColabGlmService {
  #healthCache = null;

  constructor({ settingsRepo = runtimeSettingsRepository, fetchImpl = null } = {}) {
    this.settingsRepo = settingsRepo;
    this.fetchImpl = fetchImpl;
  }

  clearHealthCache() {
    this.#healthCache = null;
  }

  async registerEndpoint({ endpointUrl, modelName, quantTier, maxContext, source = 'webhook' } = {}) {
    const normalizedOrigin = validateEndpointUrl(endpointUrl);
    const cleanModel = sanitizeModelName(modelName);
    const cleanQuant = sanitizeQuantTier(quantTier);
    const cleanMaxContext = sanitizeMaxContext(maxContext);
    const updatedAt = new Date().toISOString();

    const record = {
      endpointUrl: normalizedOrigin,
      modelName: cleanModel,
      quantTier: cleanQuant,
      maxContext: cleanMaxContext,
      source: source === 'admin' ? 'admin' : 'webhook',
      updatedAt
    };

    await this.settingsRepo.setJson(COLAB_GLM_SETTINGS_KEY, record);
    this.clearHealthCache();
    return { ...record, modelName: sanitizeText(record.modelName), quantTier: sanitizeText(record.quantTier) };
  }

  async unregisterEndpoint() {
    const deleted = await this.settingsRepo.delete(COLAB_GLM_SETTINGS_KEY);
    this.clearHealthCache();
    return { cleared: true, deleted };
  }

  async getActiveConfig() {
    const apiKey = process.env.GLM_API_KEY || config.GLM_API_KEY || '';
    const stored = await this.settingsRepo.getJson(COLAB_GLM_SETTINGS_KEY);

    if (stored && typeof stored.endpointUrl === 'string' && stored.endpointUrl.trim()) {
      try {
        const normalizedOrigin = validateEndpointUrl(stored.endpointUrl);
        return {
          endpointUrl: normalizedOrigin,
          modelName: sanitizeModelName(stored.modelName),
          quantTier: sanitizeQuantTier(stored.quantTier),
          maxContext: sanitizeMaxContext(stored.maxContext),
          apiKey,
          source: ['admin', 'webhook'].includes(stored.source) ? stored.source : 'runtime_settings',
          updatedAt: typeof stored.updatedAt === 'string' ? sanitizeText(stored.updatedAt) : null
        };
      } catch {
        // Ignore invalid persisted value and fall back to env
      }
    }

    const envEndpoint = process.env.GLM_ENDPOINT_URL || config.GLM_ENDPOINT_URL || '';
    if (envEndpoint && envEndpoint.trim()) {
      try {
        const normalizedOrigin = validateEndpointUrl(envEndpoint);
        return {
          endpointUrl: normalizedOrigin,
          modelName: sanitizeModelName(),
          quantTier: '3.05',
          maxContext: 131072,
          apiKey,
          source: 'env',
          updatedAt: null
        };
      } catch {
        return null;
      }
    }

    return null;
  }

  async checkHealth({ force = false } = {}) {
    if (!force && this.#healthCache && Date.now() < this.#healthCache.expiresAt) {
      return structuredClone(this.#healthCache.value);
    }

    const active = await this.getActiveConfig();
    const checkedAt = new Date().toISOString();

    if (!active) {
      const unconfigured = {
        configured: false,
        online: false,
        status: 'unconfigured',
        endpointUrl: null,
        modelName: sanitizeText(sanitizeModelName()),
        quantTier: null,
        maxContext: null,
        source: null,
        updatedAt: null,
        checkedAt,
        latencyMs: null,
        models: [],
        error: null
      };
      this.#healthCache = { value: unconfigured, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS };
      return structuredClone(unconfigured);
    }

    const fetchFn = this.fetchImpl || globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Health check timed out')), HEALTH_TIMEOUT_MS);
    const started = Date.now();

    let online = false;
    let latencyMs;
    let models = [];
    let errorMsg = null;

    try {
      const res = await fetchFn(`${active.endpointUrl}/v1/models`, {
        method: 'GET',
        headers: active.apiKey ? { Authorization: `Bearer ${active.apiKey}` } : {},
        redirect: 'error',
        signal: controller.signal
      });
      latencyMs = Date.now() - started;

      if (res.ok) {
        online = true;
        const body = await res.json().catch(() => null);
        if (Array.isArray(body?.data)) {
          models = body.data
            .map(item => (typeof item?.id === 'string' ? sanitizeText(item.id).slice(0, 128) : ''))
            .filter(Boolean);
        }
      } else {
        errorMsg = `Upstream returned HTTP ${res.status}`;
      }
    } catch (err) {
      latencyMs = Date.now() - started;
      errorMsg = err?.name === 'AbortError'
        ? 'Health probe timed out'
        : (err?.message || 'Health probe failed');
    } finally {
      clearTimeout(timer);
    }

    const result = {
      configured: true,
      online,
      status: online ? 'online' : 'offline',
      endpointUrl: active.endpointUrl,
      modelName: sanitizeText(active.modelName),
      quantTier: sanitizeText(active.quantTier),
      maxContext: active.maxContext,
      source: active.source,
      updatedAt: active.updatedAt,
      checkedAt,
      latencyMs,
      models,
      error: errorMsg ? sanitizeText(errorMsg) : null
    };

    this.#healthCache = { value: result, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS };
    return structuredClone(result);
  }
}

export const colabGlmService = new ColabGlmService();
