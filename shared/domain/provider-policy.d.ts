export const OPENROUTER_CHAT_MODEL: 'z-ai/glm-5.3:free';
export type OpenRouterModelChoice = Readonly<{ id: string; label: string; disabledReason: string }>;
export const OPENROUTER_MODELS: readonly OpenRouterModelChoice[];
export function getOpenRouterModel(selection: unknown): OpenRouterModelChoice | undefined;
export const ALLOWED_PROVIDERS: readonly ['gemini', 'cloud_oss', 'ollama', 'modal_gemma', 'colab_glm', typeof OPENROUTER_CHAT_MODEL];

export function normalizeProvider(provider?: string, allowed?: readonly string[]): string;
