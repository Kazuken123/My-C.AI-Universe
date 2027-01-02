import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY = /password|passwd|passphrase|pass$|token|secret|authorization|credential|cookie|jwt|otp|reset[_ -]?code|(?:api|access|private|signing|r2)[_. -]?key|^key$|^auth$|^pwd$/i;
// Include project credentials even if dotenv loads them later. Cache names only,
// so rotation takes effect immediately without enumerating process.env per log.
const SECRET_NAMES = new Set([
  ...Object.keys(process.env).filter(key => SENSITIVE_KEY.test(key)),
  'JWT_SECRET', 'TURSO_AUTH_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY',
  'GLM_WEBHOOK_SECRET', 'GLM_API_KEY', 'GEMINI_API_KEY', 'GEMINI_RELAY_SECRET',
  'CLOUD_OSS_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY',
  'MODAL_API_KEY', 'HF_TOKEN', 'FISH_AUDIO_API_KEY', 'ARIZE_API_KEY',
  'UPSTASH_REDIS_REST_TOKEN', 'SMTP_PASS', 'GMAIL_APP_PASS', 'FACEBOOK_APP_SECRET'
]);
const CAPACITY = 250;
const recent = new Array(CAPACITY);
let cursor = 0;
let size = 0;
const stats = {
  totalLogs: 0, errorCount: 0, warnCount: 0, http4xx: 0, http5xx: 0,
  startedAt: new Date().toISOString()
};

function secretValues() {
  const values = new Set();
  for (const key of SECRET_NAMES) {
    const value = process.env[key]?.trim();
    if (value) {
      values.add(value);
      try { values.add(encodeURIComponent(value)); } catch {}
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

export function sanitizeText(value) {
  return redact(value, secretValues());
}

function redact(value, secrets) {
  let text = String(value ?? '');
  if (text.length > 65536) return '[truncated]';
  for (const secret of secrets) text = text.replaceAll(secret, REDACTED);
  return text
    .replace(/(:\/\/)[^/\s@]+@/g, '$1[REDACTED]@')
    .replace(/\?(?=[^\s#]*=)[^\s#]*/g, '?[REDACTED]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;"']+/gi, REDACTED)
    .replace(/\b(?:AIza|sk-|gsk_|hf_|ghp_|whsec_|cai-universe-local-dev-jwt-)[\w-]+/g, REDACTED)
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, REDACTED)
    .replace(/\b[a-f0-9]{32}:[a-f0-9]{128}\b|\$(?:2[aby]|argon2\w*)\$[^\s"']+/gi, REDACTED)
    .replace(/(?:password(?:[_ -]?hash)?|passwd|passphrase|pass|pwd|token|secret|authorization|credentials?|cookie|jwt|otp|reset[_ -]?code|(?:api|access|private|signing|r2)[_. -]?key(?:[_ -]?id)?|\bkey)["']?\s*[:=][^\r\n]*/gi, REDACTED);
}

function sanitizeMeta(meta, secrets) {
  if (!meta || typeof meta !== 'object') return {};
  // Bound retained data even for circular values and unusually large payloads.
  let remaining = 80;
  const clean = (value, depth) => {
    if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value !== 'object') return redact(value, secrets).slice(0, 2048);
    if (depth >= 6) return '[truncated]';
    if (value instanceof Date) return value.toJSON();
    if (value instanceof Error) {
      return { name: clean(value.name, depth + 1), message: clean(value.message, depth + 1) };
    }
    if (Array.isArray(value)) {
      const items = [];
      for (let i = 0; i < value.length && remaining-- > 0; i++) items.push(clean(value[i], depth + 1));
      return items;
    }
    const result = Object.create(null);
    for (const key of Object.keys(value)) {
      if (--remaining < 0) break;
      const safeKey = redact(key, secrets).slice(0, 128);
      result[safeKey] = SENSITIVE_KEY.test(key) ? REDACTED : clean(value[key], depth + 1);
    }
    return result;
  };
  try {
    return clean(meta, 0);
  } catch {
    return { truncated: true };
  }
}

function appendLog(record) {
  recent[cursor] = record;
  cursor = (cursor + 1) % CAPACITY;
  size = Math.min(CAPACITY, size + 1);
  if (record.level === 'error') stats.errorCount++;
  if (record.level === 'warn') stats.warnCount++;
  if (record.message === 'http.request') {
    const status = typeof record.meta.status === 'string' ? Number(record.meta.status) : record.meta.status;
    if (typeof status !== 'number') return;
    if (status >= 400 && status < 500) stats.http4xx++;
    if (status >= 500 && status < 600) stats.http5xx++;
  }
}

export function getRecentLogs({ level = '', search = '', limit = CAPACITY } = {}) {
  const severity = String(level).trim().toLowerCase();
  const query = String(search).trim().toLowerCase();
  const max = Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : CAPACITY;
  const results = [];
  for (let offset = 1; offset <= size && results.length < max; offset++) {
    const row = recent[(cursor - offset + CAPACITY) % CAPACITY];
    if (severity && severity !== 'all' && row.level !== severity) continue;
    if (query && !JSON.stringify(row).toLowerCase().includes(query)) continue;
    results.push(row);
  }
  return structuredClone(results);
}

export function getLogStats() {
  return { ...stats };
}

// Counters describe the lifetime of this process, even after clearing retained rows.
export function clearRecentLogs() {
  recent.fill(undefined);
  size = cursor = 0;
}

/**
 * Create a structured JSON logger suitable for container stdout ingestion.
 * @param {Object} [defaultMeta]
 */
export function createLogger(defaultMeta = {}) {
  const base = sanitizeMeta(defaultMeta, secretValues());

  const emit = (level, message, meta = {}) => {
    const secrets = secretValues();
    const fields = { ...base, ...sanitizeMeta(meta, secrets) };
    const record = {
      timestamp: new Date().toISOString(),
      level,
      message: redact(message, secrets).slice(0, 2048)
    };
    appendLog({ id: ++stats.totalLogs, ...record, meta: fields });
    const line = JSON.stringify({ ...fields, ...record });
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
    error: (message, meta) => emit('error', message, meta)
  };
}

export const logger = createLogger({ service: 'my-cai-universe' });

// Closed server-only diagnostics. Never pass request objects, provider errors,
// IDs, headers, URLs, or strings from upstream payloads into this event.
const LIMITER_TAGS = new Set(['global_ip', 'sensitive_ai', 'auth']);
const STORE_PAIRS = new Set([
  'memory:memory', 'upstash:upstash', 'upstash:memory_fallback', 'upstash:unknown', 'unknown:unknown'
]);
const OPENROUTER_REJECTION_TAGS = new Set([
  'registry_transport', 'registry_http', 'registry_invalid', 'registry_no_eligible',
  'completion_transport', 'completion_http_429', 'completion_http_other',
  'completion_incomplete', 'completion_empty', 'completion_invalid',
  'stream_pre_output_failure', 'stream_post_output_failure',
  'stream_pre_output_missing_stop', 'stream_post_output_missing_stop',
  'stream_pre_output_missing_done', 'stream_post_output_missing_done'
]);
const DIAGNOSTIC_INTERVAL_MS = 60_000;
const MAX_SUPPRESSED = 1_000_000;

// The admitted key space is fixed (16 rate limit tuples, 16 provider reasons,
// and one fallback notice). A flood never grows it or invokes the logger's
// redactor/ring for suppressed events. No timer or background storage.
export function createRateDiagnosticRecorder({
  now = () => performance.now(),
  warn = (message, fields) => logger.warn(message, fields)
} = {}) {
  const slots = new Map();
  function emit(key, message, fields) {
    const time = now();
    if (!Number.isFinite(time)) return;
    const last = slots.get(key);
    if (last && time - last.time < DIAGNOSTIC_INTERVAL_MS) {
      last.suppressed = Math.min(MAX_SUPPRESSED, last.suppressed + 1);
      return;
    }
    slots.set(key, { time, suppressed: 0 });
    const summary = last?.suppressed ? { ...fields, suppressedSinceLast: last.suppressed } : fields;
    try { warn(message, summary); } catch { /* diagnostics cannot change request behavior */ }
  }
  return {
    rateLimitRejection(gate, configuredStore, observedStore) {
      if (typeof gate !== 'string' || typeof configuredStore !== 'string' || typeof observedStore !== 'string') return;
      const pair = `${configuredStore}:${observedStore}`;
      if (gate === 'express_api' ? pair !== 'memory:memory' : !LIMITER_TAGS.has(gate) || !STORE_PAIRS.has(pair)) return;
      emit(`limit:${gate}:${pair}`, 'rate_limit.rejected', { gate, configuredStore, observedStore });
    },
    openRouterRejection(reason) {
      if (!OPENROUTER_REJECTION_TAGS.has(reason)) return;
      emit(`router:${reason}`, 'openrouter.rejected', { reason });
    },
    storeFallback() {
      emit('upstash-fallback', 'rate_limit.store_fallback', { configuredStore: 'upstash', observedStore: 'memory_fallback' });
    }
  };
}

const rateDiagnostics = createRateDiagnosticRecorder();
export const recordRateLimitRejection = rateDiagnostics.rateLimitRejection;
export const recordOpenRouterRejection = rateDiagnostics.openRouterRejection;
export const recordRateStoreFallback = rateDiagnostics.storeFallback;

/**
 * Attach X-Request-Id header and emit structured access logs on response completion.
 * @param {ReturnType<typeof createLogger>} [log]
 */
export function requestContextMiddleware(log = logger) {
  return (req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const safeRequestId =
      typeof incomingId === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incomingId.trim())
        ? incomingId.trim()
        : crypto.randomUUID();

    req.requestId = safeRequestId;
    res.setHeader('X-Request-Id', safeRequestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      const shouldLog = process.env.NODE_ENV !== 'test' || process.env.LOG_REQUESTS === 'true';
      if (!shouldLog) return;
      log.info('http.request', {
        requestId: safeRequestId,
        method: req.method,
        path: (req.originalUrl || req.url || '').split('?')[0],
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
        userId: req.user?.id || null
      });
    });

    next();
  };
}
