import { config, CLOUD_OSS_PRESETS } from '../config/index.js';
import { ValidationError } from './errors.js';
import {
  ALLOWED_PROVIDERS, OPENROUTER_CHAT_MODEL, getOpenRouterModel,
  normalizeProvider as normalizeSharedProvider
} from '../../shared/domain/provider-policy.js';

export { ALLOWED_PROVIDERS };

export const STAGE_NAMES = Object.freeze([
  'chat_prose',
  'story_prose',
  'director_json',
  'appraisal_json'
]);

const JSON_CAPABLE_PROVIDERS = new Set(['gemini', 'cloud_oss', 'ollama']);

const PRESET_ALIASES = Object.freeze({
  groq: 'groq',
  cerebras: 'cerebras',
  openrouter: 'openrouter',
  huggingface: 'huggingface',
  hf: 'huggingface',
  hf_inference: 'huggingface'
});

const STAGE_ENV_KEYS = Object.freeze({
  chat_prose: Object.freeze({ provider: 'AI_STAGE_CHAT_PROSE_PROVIDER', model: 'AI_STAGE_CHAT_PROSE_MODEL' }),
  story_prose: Object.freeze({ provider: 'AI_STAGE_STORY_PROSE_PROVIDER', model: 'AI_STAGE_STORY_PROSE_MODEL' }),
  director_json: Object.freeze({ provider: 'AI_STAGE_DIRECTOR_JSON_PROVIDER', model: 'AI_STAGE_DIRECTOR_JSON_MODEL' }),
  appraisal_json: Object.freeze({ provider: 'AI_STAGE_APPRAISAL_JSON_PROVIDER', model: 'AI_STAGE_APPRAISAL_JSON_MODEL' })
});

function isRealSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return !lower.startsWith('your_') && !lower.includes('your_huggingface');
}

function normalizePresetKey(raw) {
  if (typeof raw !== 'string') return '';
  return PRESET_ALIASES[raw.trim().toLowerCase()] || '';
}

export function resolveCloudOssConfig(env = process.env) {
  const safeEnv = env || process.env;
  const explicitPreset = normalizePresetKey(safeEnv.CLOUD_OSS_PRESET);
  const explicitBaseUrl = typeof safeEnv.CLOUD_OSS_BASE_URL === 'string' ? safeEnv.CLOUD_OSS_BASE_URL.trim() : '';
  const explicitApiKey = isRealSecret(safeEnv.CLOUD_OSS_API_KEY) ? safeEnv.CLOUD_OSS_API_KEY.trim() : '';
  const groqKey = isRealSecret(safeEnv.GROQ_API_KEY) ? safeEnv.GROQ_API_KEY.trim() : '';
  const cerebrasKey = isRealSecret(safeEnv.CEREBRAS_API_KEY) ? safeEnv.CEREBRAS_API_KEY.trim() : '';
  const hfToken = isRealSecret(safeEnv.HF_TOKEN) ? safeEnv.HF_TOKEN.trim() : '';

  let presetId = explicitPreset;
  if (!presetId) {
    if (explicitBaseUrl && explicitApiKey) {
      presetId = 'custom';
    } else if (groqKey) {
      presetId = 'groq';
    } else if (cerebrasKey) {
      presetId = 'cerebras';
    } else if (explicitApiKey) {
      presetId = 'groq';
    } else if (hfToken) {
      presetId = 'huggingface';
    }
  }

  const preset = presetId && CLOUD_OSS_PRESETS[presetId] ? CLOUD_OSS_PRESETS[presetId] : null;
  let apiKey = explicitApiKey;
  if (!apiKey && preset) {
    const presetEnvVal = safeEnv[preset.apiKeyEnv];
    if (isRealSecret(presetEnvVal)) {
      apiKey = presetEnvVal.trim();
    }
  }
  if (!apiKey && hfToken) {
    apiKey = hfToken;
  }

  const baseUrl = explicitBaseUrl || preset?.baseUrl || '';
  // The generic lane must never become an alternate OpenRouter entry point.
  const hostname = URL.canParse(baseUrl) ? new URL(baseUrl).hostname.toLowerCase().replace(/\.$/, '') : '';
  const isOpenRouter = presetId === 'openrouter' || hostname === 'openrouter.ai' || hostname?.endsWith('.openrouter.ai');
  const proseModel = (typeof safeEnv.CLOUD_OSS_MODEL === 'string' && safeEnv.CLOUD_OSS_MODEL.trim())
    || preset?.proseModel
    || CLOUD_OSS_PRESETS.groq.proseModel;
  const jsonModel = (typeof safeEnv.CLOUD_OSS_JSON_MODEL === 'string' && safeEnv.CLOUD_OSS_JSON_MODEL.trim())
    || (typeof safeEnv.CLOUD_OSS_MODEL === 'string' && safeEnv.CLOUD_OSS_MODEL.trim())
    || preset?.jsonModel
    || CLOUD_OSS_PRESETS.groq.jsonModel;

  const rawFormat = typeof safeEnv.CLOUD_OSS_RESPONSE_FORMAT === 'string'
    ? safeEnv.CLOUD_OSS_RESPONSE_FORMAT.trim().toLowerCase()
    : '';
  const responseFormat = (rawFormat === 'json_schema' || rawFormat === 'json_object')
    ? rawFormat
    : (preset?.responseFormat || 'json_object');

  const parsedProseTimeout = Number(safeEnv.CLOUD_OSS_PROSE_TIMEOUT);
  const parsedJsonTimeout = Number(safeEnv.CLOUD_OSS_JSON_TIMEOUT);
  const proseTimeout = Number.isFinite(parsedProseTimeout) && parsedProseTimeout > 0
    ? parsedProseTimeout
    : (config.CLOUD_OSS_PROSE_TIMEOUT || 2500);
  const jsonTimeout = Number.isFinite(parsedJsonTimeout) && parsedJsonTimeout > 0
    ? parsedJsonTimeout
    : (config.CLOUD_OSS_JSON_TIMEOUT || 2000);

  return {
    preset: preset?.id || (explicitBaseUrl ? 'custom' : ''),
    baseUrl,
    apiKey,
    proseModel,
    jsonModel,
    responseFormat,
    proseTimeout,
    jsonTimeout,
    configured: Boolean(baseUrl && apiKey && !isOpenRouter)
  };
}

export const OPENROUTER_TIMEOUT_MS = 25000;

export function resolveOpenRouterConfig(env = process.env) {
  const apiKey = isRealSecret(env.OPENROUTER_API_KEY) ? env.OPENROUTER_API_KEY.trim() : '';
  return {
    preset: 'openrouter',
    baseUrl: CLOUD_OSS_PRESETS.openrouter.baseUrl,
    apiKey,
    configured: Boolean(apiKey),
    proseModel: OPENROUTER_CHAT_MODEL,
    jsonModel: OPENROUTER_CHAT_MODEL,
    responseFormat: 'json_schema'
  };
}

export function isCloudOssConfigured(env = process.env) {
  return resolveCloudOssConfig(env).configured;
}

export function enforceProviderAccess(provider, user = null) {
  if (provider === 'colab_glm' && user?.role !== 'admin') {
    return 'gemini';
  }
  return provider;
}

export function normalizeProvider(provider = config.AI_PROVIDER || 'gemini', allowed = ALLOWED_PROVIDERS) {
  try {
    return normalizeSharedProvider(provider, allowed);
  } catch (error) {
    throw new ValidationError(error.message, 'provider');
  }
}

export function resolveStoredProvider(storedProvider, fallback = config.AI_PROVIDER || 'gemini', allowed = ALLOWED_PROVIDERS) {
  if (getOpenRouterModel(storedProvider)) return storedProvider;
  if (typeof storedProvider === 'string' && allowed.includes(storedProvider.trim().toLowerCase())) {
    return storedProvider.trim().toLowerCase();
  }
  if (typeof fallback === 'string' && !getOpenRouterModel(fallback.trim().toLowerCase()) && allowed.includes(fallback.trim().toLowerCase())) {
    return fallback.trim().toLowerCase();
  }
  return allowed[0];
}

export function isKanaArima(character) {
  if (!character || character.mode === 'story') return false;
  const id = String(character.id || character._id || '').trim();
  const name = String(character.name || '').toLowerCase().trim();
  return id === '1766394139616' || name.includes('kana');
}

export function hasValidModalEndpoint() {
  const endpoint = process.env.MODAL_GEMMA_ENDPOINT || process.env.MODAL_ENDPOINT_URL || process.env.MODAL_GEMMA_URL;
  if (!endpoint || typeof endpoint !== 'string') return false;
  const trimmed = endpoint.trim();
  return trimmed.length > 0 && !trimmed.includes('your-workspace');
}

export function resolveProviderForCharacter(character, requestedProvider, allowed = ALLOWED_PROVIDERS) {
  let normalizedRequested;
  if (requestedProvider !== undefined) {
    normalizedRequested = normalizeProvider(requestedProvider, allowed);
  }

  if (normalizedRequested) {
    if (normalizedRequested === 'modal_gemma' && !hasValidModalEndpoint()) {
      return 'gemini';
    }
    return normalizedRequested;
  }

  if (character?.mode !== 'story' && isKanaArima(character) && hasValidModalEndpoint()) {
    return 'modal_gemma';
  }

  return 'gemini';
}

function defaultModelForStage(provider, isJsonStage, env = process.env) {
  if (provider === 'cloud_oss') {
    const cloud = resolveCloudOssConfig(env);
    return isJsonStage ? cloud.jsonModel : cloud.proseModel;
  }
  if (provider === 'colab_glm') {
    return env.GLM_MODEL || config.GLM_MODEL || 'glm-5.3-flash-uncensored-3.05bpw';
  }
  if (provider === 'modal_gemma') {
    return env.MODAL_MODEL || config.MODAL_MODEL || 'gemma-4-thinking';
  }
  if (provider === 'ollama') {
    return env.OLLAMA_MODEL || config.OLLAMA_MODEL || 'qwen2.5:1.5b';
  }
  if (isJsonStage) {
    return env.GEMINI_APPRAISAL_MODEL || config.GEMINI_APPRAISAL_MODEL || 'gemini-3.1-flash-lite';
  }
  return env.GEMINI_MODEL || config.GEMINI_MODEL || 'gemini-3.5-flash-lite';
}

function defaultTimeoutForStage(provider, isJsonStage, env = process.env) {
  if (provider === 'cloud_oss') {
    const cloud = resolveCloudOssConfig(env);
    return isJsonStage ? cloud.jsonTimeout : cloud.proseTimeout;
  }
  if (isJsonStage) {
    return provider === 'ollama' ? 12000 : 6000;
  }
  if (provider === 'colab_glm') {
    return config.GLM_TIMEOUT || 120000;
  }
  if (provider === 'modal_gemma') {
    return config.MODAL_TIMEOUT || 120000;
  }
  return config.AI_TIMEOUT || 30000;
}

/**
 * Declarative per-stage provider & model routing resolver.
 * Stages: 'chat_prose', 'story_prose', 'director_json', 'appraisal_json'.
 */
export function resolveStageRoute(
  stage,
  {
    requestedProvider,
    sessionProvider,
    character = null,
    user = null,
    allowed = ALLOWED_PROVIDERS,
    env = process.env
  } = {}
) {
  if (!STAGE_NAMES.includes(stage)) {
    throw new ValidationError(`Stage must be one of: ${STAGE_NAMES.join(', ')}`, 'stage');
  }

  const safeEnv = env || process.env;
  const envKeys = STAGE_ENV_KEYS[stage];
  const rawEnvProvider = typeof safeEnv[envKeys.provider] === 'string' ? safeEnv[envKeys.provider].trim() : '';
  const rawEnvModel = typeof safeEnv[envKeys.model] === 'string' ? safeEnv[envKeys.model].trim() : '';
  const isJsonStage = stage === 'director_json' || stage === 'appraisal_json';
  const explicitSelection = requestedProvider ?? sessionProvider;
  const openRouterModel = getOpenRouterModel(explicitSelection);
  if (openRouterModel) {
    if (!isJsonStage) normalizeProvider(explicitSelection, allowed);
    return {
      stage,
      provider: explicitSelection,
      model: explicitSelection,
      modelOverride: undefined,
      timeout: openRouterModel.disabledReason ? 0 : OPENROUTER_TIMEOUT_MS
    };
  }
  const configuredProvider = getOpenRouterModel(rawEnvProvider.toLowerCase()) ? '' : rawEnvProvider;
  const defaultProvider = safeEnv.AI_PROVIDER || config.AI_PROVIDER || 'gemini';

  let provider;
  if (isJsonStage) {
    const jsonAllowed = allowed.filter(p => JSON_CAPABLE_PROVIDERS.has(p));
    const effectiveAllowed = jsonAllowed.length > 0 ? jsonAllowed : ['gemini'];
    const candidate = configuredProvider || requestedProvider || sessionProvider || defaultProvider;
    const normalizedCandidate = typeof candidate === 'string' ? candidate.trim().toLowerCase() : '';
    provider = effectiveAllowed.includes(normalizedCandidate) ? normalizedCandidate : 'gemini';
  } else {
    const candidate = requestedProvider ?? (configuredProvider || sessionProvider || undefined);
    const resolved = stage === 'story_prose'
      ? (candidate !== undefined
        ? normalizeProvider(candidate, allowed)
        : resolveStoredProvider(undefined, defaultProvider, allowed))
      : resolveProviderForCharacter(character, candidate, allowed);
    provider = enforceProviderAccess(resolved, user);
  }

  const modelOverride = rawEnvModel || undefined;
  const model = modelOverride || defaultModelForStage(provider, isJsonStage, safeEnv);
  const timeout = defaultTimeoutForStage(provider, isJsonStage, safeEnv);

  return {
    stage,
    provider,
    model,
    modelOverride,
    timeout
  };
}
