import { geminiProvider, ollamaProvider, modalGemmaProvider, colabGlmProvider } from './providers/index.js';
import { AIGateway } from './ai-gateway.js';

export {
  AIGateway,
  ALLOWED_PROVIDERS,
  PERMISSIVE_SAFETY_SETTINGS,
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
    ollama: ollamaProvider,
    modal_gemma: modalGemmaProvider,
    colab_glm: colabGlmProvider
  }
});

export const aiOrchestrator = aiGateway;

export async function chatWithAI(character, userMsg, memory = null, options = {}) {
  return aiGateway.chat(character, userMsg, memory, options);
}
