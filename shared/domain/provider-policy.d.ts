export declare const ALLOWED_PROVIDERS: readonly ['gemini', 'cloud_oss', 'ollama', 'modal_gemma', 'colab_glm'];

export function normalizeProvider(provider?: string, allowed?: readonly string[]): string;
