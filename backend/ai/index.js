import {
  geminiProvider,
  cloudOssProvider,
  OpenAICompatiblePort,
  ollamaProvider,
  modalGemmaProvider,
  colabGlmProvider
} from './providers/index.js';
import { AIGateway } from './ai-gateway.js';
import { OPENROUTER_CHAT_MODEL } from '../../shared/domain/provider-policy.js';

export {
  AIGateway,
  ALLOWED_PROVIDERS,
  STAGE_NAMES,
  PERMISSIVE_SAFETY_SETTINGS,
  resolveCloudOssConfig,
  isCloudOssConfigured,
  resolveStageRoute,
  enforceProviderAccess,
  normalizeProvider,
  normalizeProviderName,
  resolveStoredProvider,
  resolveStoredProviderName,
  isKanaArima,
  hasValidModalEndpoint,
  resolveProviderForCharacter,
  resolveModel,
  defaultTimeoutFor,
  sanitizePromptForGemini,
  isGemini35Model,
  stripThoughtAndRelTags,
  buildNormalizedTurns,
  buildSystemInstruction,
  buildFullPrompt,
  fetchWithTimeout,
  withRequestDeadline,
  labFailure,
  STAGE_PROFILE_NAMES,
  STAGE_SAMPLING_PROFILES,
  REGENERATE_DELTAS,
  REASONING_TO_THINKING,
  SAMPLING_BOUNDS,
  clampSamplingParams,
  resolveSamplingProfile
} from './ai-gateway.js';

export const AIOrchestrator = AIGateway;

export const aiGateway = new AIGateway({
  ports: {
    gemini: geminiProvider,
    cloud_oss: cloudOssProvider,
    [OPENROUTER_CHAT_MODEL]: new OpenAICompatiblePort(OPENROUTER_CHAT_MODEL),
    ollama: ollamaProvider,
    modal_gemma: modalGemmaProvider,
    colab_glm: colabGlmProvider
  }
});

export const aiOrchestrator = aiGateway;
