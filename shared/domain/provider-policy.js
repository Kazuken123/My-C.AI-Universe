export const OPENROUTER_CHAT_MODEL = 'z-ai/glm-5.3:free';

export const OPENROUTER_MODELS = Object.freeze([
  { id: OPENROUTER_CHAT_MODEL, label: 'GLM 5.3', disabledReason: '' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra 550B A55B', disabledReason: 'NVIDIA logs free requests' },
  { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL', disabledReason: 'NVIDIA logs free requests' },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning', disabledReason: 'NVIDIA logs free requests' },
  { id: 'prime-intellect/intellect-4:free', label: 'INTELLECT-4', disabledReason: 'Zero data retention unverified' },
  { id: 'cognitivecomputations/dolphin-mistral-24b-venice-edition:free', label: 'Dolphin Mistral 24B Venice Edition', disabledReason: 'Free endpoint unavailable' }
].map(Object.freeze));

export function getOpenRouterModel(selection) {
  return OPENROUTER_MODELS.find(model => model.id === selection);
}

export const ALLOWED_PROVIDERS = ['gemini', 'cloud_oss', 'ollama', 'modal_gemma', 'colab_glm', OPENROUTER_CHAT_MODEL];

export function normalizeProvider(provider = 'gemini', allowed = ALLOWED_PROVIDERS) {
  const normalized = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  const choice = getOpenRouterModel(normalized);
  if (!allowed.includes(normalized) || choice?.disabledReason || (choice && provider !== normalized)) {
    const error = new Error(choice?.disabledReason
      ? `${choice.label} is unavailable for chat. ${choice.disabledReason}.`
      : `Provider must be one of: ${allowed.join(', ')}`);
    error.status = 400;
    error.code = 400;
    error.field = 'provider';
    throw error;
  }
  return normalized;
}
