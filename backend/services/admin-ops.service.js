import { config } from '../config/index.js';
import { NotFoundError, ValidationError } from '../core/errors.js';
import { backgroundTaskRegistry } from '../core/background-tasks.js';
import { getProviderStats } from '../core/ops-telemetry.js';
import { getLogStats, sanitizeText } from '../core/logger.js';
import { resolveCloudOssConfig, resolveStageRoute, STAGE_NAMES } from '../core/provider-policy.js';
import { getTracingConfig, isTracingEnabled, resolveTracingConfig } from '../core/tracing.js';
import { r2StorageService } from '../core/r2-client.js';
import { DatabaseConnection } from '../db/database.js';
import { adminOpsRepository, userRepository, storyRepository, characterRepository } from '../repositories/index.js';
import { colabGlmService, COLAB_GLM_SETTINGS_KEY } from './colab-glm.service.js';
import { emailService } from './email.service.js';

function host(url) {
  try {
    return sanitizeText(new URL(url).host);
  } catch {
    return '';
  }
}

// The DB connection's engineName includes the raw connection URL or local path.
export function databaseEngine(connection = DatabaseConnection.getInstance()) {
  return connection.isTurso ? 'Turso Cloud libSQL' : 'Local SQLite';
}

function inspectConfig(activeGlm) {
  const env = process.env;
  const cloud = resolveCloudOssConfig();
  const modal = env.MODAL_GEMMA_ENDPOINT || env.MODAL_ENDPOINT_URL || env.MODAL_GEMMA_URL || env.MODAL_API_URL;
  const tracing = getTracingConfig() || resolveTracingConfig();
  const providers = {
    gemini: {
      configured: Boolean(env.GEMINI_API_KEY?.trim()),
      host: host(env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com'),
      model: sanitizeText(config.GEMINI_MODEL),
      fallbackModel: sanitizeText(config.GEMINI_FALLBACK_MODEL)
    },
    cloud_oss: {
      configured: cloud.configured, host: host(cloud.baseUrl), preset: cloud.preset,
      model: sanitizeText(cloud.proseModel), jsonModel: sanitizeText(cloud.jsonModel)
    },
    colab_glm: {
      configured: Boolean(activeGlm), host: host(activeGlm?.endpointUrl),
      model: sanitizeText(activeGlm?.modelName || config.GLM_MODEL),
      webhookConfigured: Boolean((env.GLM_WEBHOOK_SECRET || config.GLM_WEBHOOK_SECRET).trim())
    },
    modal_gemma: {
      configured: Boolean(host(modal) && !modal.includes('your-workspace') && config.MODAL_API_KEY),
      host: host(modal), model: sanitizeText(config.MODAL_MODEL)
    },
    ollama: {
      configured: Boolean(host(config.OLLAMA_URL)), host: host(config.OLLAMA_URL),
      model: sanitizeText(config.OLLAMA_MODEL)
    }
  };
  const stageRoutes = STAGE_NAMES.map(stage => {
    const prefix = `AI_STAGE_${stage.toUpperCase()}`;
    const overridden = Boolean(env[`${prefix}_MODEL`]?.trim() || env[`${prefix}_PROVIDER`]?.trim());
    try {
      const { provider, model, timeout } = resolveStageRoute(stage, { user: { role: 'admin' } });
      return { stage, provider, model: sanitizeText(model), timeout, overridden, configured: providers[provider].configured };
    } catch {
      // A malformed stage override must not take down diagnostics.
      return { stage, provider: 'Invalid route', model: '', timeout: null, overridden, configured: false };
    }
  });
  const integrations = {
    r2: { configured: r2StorageService.isConfigured(), bucket: sanitizeText(config.R2_BUCKET_NAME), publicUrl: host(config.R2_PUBLIC_URL) },
    memory: { configured: Boolean(host(config.MEMORY_SERVICE_URL)), url: host(config.MEMORY_SERVICE_URL) },
    fishAudio: { configured: Boolean(config.FISH_AUDIO_API_KEY.trim()), model: sanitizeText(config.FISH_AUDIO_MODEL) },
    google: { configured: Boolean(config.GOOGLE_CLIENT_ID) },
    facebook: { configured: Boolean(config.FACEBOOK_APP_ID && config.FACEBOOK_APP_SECRET) },
    email: { configured: Boolean(emailService.transporter) },
    arize: { enabled: isTracingEnabled(), projectName: sanitizeText(tracing.projectName), endpoint: host(tracing.endpoint) }
  };
  return { providers, stageRoutes, integrations };
}

function readiness({ providers, integrations, stageRoutes }) {
  const production = process.env.NODE_ENV === 'production';
  const proxy = process.env.TRUST_PROXY?.trim();
  const checks = [];
  function check(rule, ok, success, issue, severity = 'medium', optional = false) {
    checks.push({ id: checks.length + 1, rule, status: ok ? 'pass' : optional ? 'info' : 'fail', severity, detail: ok ? success : issue });
  }
  check('JWT signing', config.JWT_SECRET.trim() && config.JWT_SECRET !== 'cai-universe-local-dev-jwt-key-never-use-in-production',
    'Custom signing secret set.', 'Set a private JWT_SECRET before deployment.', 'critical');
  check('Gemini', providers.gemini.configured, 'API key present.', 'Set GEMINI_API_KEY to enable generation and fallback.', 'high');
  check('Administrator recovery', config.ADMIN_EMAILS.length || config.ADMIN_USERNAMES.length,
    'Administrator identities configured.', 'Set ADMIN_USERNAMES or ADMIN_EMAILS for administrator recovery.');
  check('GLM webhook', providers.colab_glm.webhookConfigured, 'Shared secret present.',
    'Set GLM_WEBHOOK_SECRET to allow automatic tunnel registration.', 'medium', !providers.colab_glm.configured);
  check('Proxy trust', proxy && !['0', 'false'].includes(proxy.toLowerCase()), 'Proxy trust configured. Verify the hop count.',
    'Direct IP mode. Set TRUST_PROXY to the trusted hop count behind a proxy.', 'high', !production);
  check('Media storage', integrations.r2.configured, 'R2 credentials and bucket set.',
    'Database fallback in use. Configure R2 to offload media.', 'low', true);
  check('Database persistence', DatabaseConnection.getInstance().isTurso, 'Turso Cloud selected.',
    'Local SQLite. Verify persistent disk and backups or configure Turso.', 'high', !production);
  check('Arize tracing', integrations.arize.enabled, 'Trace pipeline active.',
    'Tracing inactive. Check Arize credentials to enable it.', 'low', true);
  const unavailable = stageRoutes.filter(route => !route.configured).map(route => route.stage);
  check('AI stage coverage', !unavailable.length, 'All default stages have configured providers.',
    `Check provider settings for ${unavailable.join(', ')}.`, 'high');
  return checks;
}

async function httpProbe(base, path) {
  const started = performance.now();
  let error = null;
  try {
    const url = new URL(base);
    url.pathname = url.pathname.replace(/\/+$/, '') + path;
    url.search = '';
    url.hash = '';
    const response = await fetch(url, { signal: AbortSignal.timeout(2500), redirect: 'error' });
    await response.body?.cancel();
    if (!response.ok) error = `HTTP ${response.status}`;
  } catch (err) {
    error = err.name === 'TimeoutError' ? 'Timed out after 2500 ms' : 'Connection failed';
  }
  return { ok: !error, latencyMs: Math.round(performance.now() - started), error };
}

async function glmProbe() {
  try {
    const result = await colabGlmService.checkHealth({ force: true });
    return {
      ok: result.configured ? result.online : null, latencyMs: result.latencyMs,
      error: result.error ? sanitizeText(result.error) : null
    };
  } catch {
    return { ok: false, latencyMs: null, error: 'Could not check tunnel' };
  }
}

async function ping() {
  const result = await adminOpsRepository.pingDatabase();
  return { ...result, engineName: databaseEngine() };
}

export async function probeIntegrations() {
  const [database, colab_glm, memory, ollama] = await Promise.all([
    ping(), glmProbe(), httpProbe(config.MEMORY_SERVICE_URL, '/health'), httpProbe(config.OLLAMA_URL, '/api/tags')
  ]);
  return { checkedAt: new Date().toISOString(), database, colab_glm, memory, ollama };
}

export async function getSystemStatus({ probeServices = false } = {}) {
  const [live, activeGlm] = await Promise.all([
    probeServices ? probeIntegrations() : ping(),
    colabGlmService.getActiveConfig().catch(() => null)
  ]);
  const settings = inspectConfig(activeGlm);
  const { rss, heapUsed, heapTotal } = process.memoryUsage();
  return {
    database: probeServices ? live.database : live,
    ...(probeServices ? { probes: live } : {}),
    ...settings,
    readiness: readiness(settings),
    aiTelemetry: getProviderStats(),
    backgroundTasks: backgroundTaskRegistry.getStats(),
    logStats: getLogStats(),
    runtime: { uptimeSeconds: Math.floor(process.uptime()), nodeVersion: process.version, platform: process.platform, rss, heapUsed, heapTotal }
  };
}

function requireChange(count, description) {
  if (!count) throw new NotFoundError(description);
  return { success: true, affected: count };
}

// Perform the last-admin check in the same write transaction as the change.
async function changeAccount(id, actorId, role) {
  return userRepository.runInTransaction(async tx => {
    const user = await userRepository.findById(id, tx);
    if (!user) throw new NotFoundError('User not found');
    if (id === actorId && role !== 'admin') {
      throw new ValidationError('You cannot delete or demote your own admin account');
    }
    if (user.role === 'admin' && role !== 'admin' && await userRepository.countAdmins(tx) <= 1) {
      throw new ValidationError('Cannot delete or demote the last remaining administrator');
    }
    if (role !== null) {
      await userRepository.updateRole(id, role, tx);
      user.role = role;
    } else {
      await storyRepository.deleteDraftsByOwnerUserId(id, tx);
      await storyRepository.anonymizeCreatorByOwnerUserId(id, '@deleted', tx);
      await characterRepository.anonymizeCreatorByOwnerUserId(id, '@deleted', tx);
      await userRepository.deleteById(id, tx);
    }
    return user;
  });
}

export const adminOpsService = {
  updateUserRole: (id, actorId, role) => changeAccount(id, actorId, role),
  deleteUser: (id, actorId) => changeAccount(id, actorId, null),

  async getOperations() {
    const [status, activity, tableCounts, migrations, recentSessions, runtimeSettings] = await Promise.all([
      getSystemStatus(), adminOpsRepository.getActivitySummary(), adminOpsRepository.getTableRowCounts(),
      adminOpsRepository.getAppliedMigrations(), adminOpsRepository.getRecentSessions(), adminOpsRepository.listRuntimeSettings()
    ]);
    return { ...status, capturedAt: new Date().toISOString(), activity, tableCounts, migrations, recentSessions, runtimeSettings };
  },

  async getOverviewExtras() {
    const [health, activity] = await Promise.all([getSystemStatus(), adminOpsRepository.getActivitySummary()]);
    const { aiTelemetry, backgroundTasks, logStats, ...status } = health;
    return { activity, health: status, aiTelemetry, backgroundTasks, logStats };
  },

  getUsers: () => adminOpsRepository.getEnrichedUsers(),
  getStories: () => adminOpsRepository.getAdminStories(),
  async getQuarantinedMemories() {
    const rows = await adminOpsRepository.getQuarantinedMemories();
    return rows.map(row => ({ ...row, content: sanitizeText(row.content) }));
  },

  async updateStoryVisibility(id, visibility) {
    if (!['public', 'draft'].includes(visibility)) throw new ValidationError('Choose public or draft', 'visibility');
    return requireChange(await adminOpsRepository.updateStoryVisibility(id, visibility), 'Story not found');
  },
  async deleteStory(id) {
    return requireChange(await adminOpsRepository.deleteStoryById(id), 'Story not found');
  },
  async updateMemoryVisibility(id, visibility) {
    if (!['session', 'global'].includes(visibility)) throw new ValidationError('Choose session or global', 'visibility');
    return requireChange(await adminOpsRepository.updateMemoryVisibility(id, visibility), 'No eligible quarantined memory for this scope');
  },
  async deleteMemory(id) {
    return requireChange(await adminOpsRepository.deleteMemoryById(id), 'Quarantined memory not found');
  },
  async deleteRuntimeSetting(key) {
    if (key !== COLAB_GLM_SETTINGS_KEY) throw new ValidationError('Unsupported runtime setting', 'key');
    const result = requireChange(await adminOpsRepository.deleteRuntimeSetting(key), 'Setting not found');
    colabGlmService.clearHealthCache();
    return result;
  },
  async purgeExpiredPasswordResets() {
    return { success: true, deleted: await adminOpsRepository.purgeExpiredPasswordResets() };
  },
  async expireStaleResponseLabTrials() {
    return { success: true, affected: await adminOpsRepository.expireStaleResponseLabTrials() };
  }
};
