export const ALLOWED_PROVIDERS = ['gemini', 'cloud_oss', 'ollama', 'modal_gemma', 'colab_glm'];

export function normalizeProvider(provider = 'gemini', allowed = ALLOWED_PROVIDERS) {
  if (typeof provider !== 'string' || !allowed.includes(provider.trim().toLowerCase())) {
    const error = new Error(`Provider must be one of: ${allowed.join(', ')}`);
    error.status = 400;
    error.code = 400;
    error.field = 'provider';
    throw error;
  }
  return provider.trim().toLowerCase();
}
