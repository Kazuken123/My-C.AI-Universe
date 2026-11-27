import { AIError } from '../errors.js';
import { config } from '../../config/index.js';
import { responseAlternativesSchema } from '../prompt/responseAlternatives.js';
import { buildFullPrompt, fetchWithTimeout, defaultTimeoutFor } from '../ai-gateway.js';

/**
 * Slim Ollama ProviderPort adapter.
 */
export class OllamaPort {
  constructor() {
    this.providerName = 'ollama';
  }

  buildFullPrompt(character, userMsg, memory = null, options = {}) {
    return buildFullPrompt(character, userMsg, memory, { ...options, provider: 'ollama' });
  }

  fetchWithTimeout(url, fetchOptions = {}, timeoutMs = defaultTimeoutFor('ollama')) {
    return fetchWithTimeout(url, fetchOptions, timeoutMs);
  }

  async generateRaw({
    model,
    prompt,
    schema,
    temperature = 0.1,
    timeout,
    signal
  } = {}) {
    try {
      const timeoutMs = timeout || defaultTimeoutFor('ollama');
      const res = await fetchWithTimeout(`${config.OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || config.OLLAMA_MODEL || 'qwen2.5:1.5b',
          prompt,
          ...(schema ? { format: schema } : {}),
          stream: false,
          options: { temperature }
        }),
        signal,
        timeout: timeoutMs
      }, timeoutMs);

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        console.error(`[OLLAMA UPSTREAM HTTP ${res.status}]`, text.slice(0, 300));
        throw new AIError(`Ollama upstream service returned HTTP ${res.status}`, 503);
      }

      const data = await res.json();
      if (data.done !== true || data.done_reason === 'length') {
        throw new AIError('Ollama response did not complete', 503);
      }
      const response = (data.response || '').trim();
      if (!response) {
        throw new AIError('Empty response from Ollama', 503);
      }
      return response;
    } catch (error) {
      if (signal?.aborted) {
        throw new AIError('Ollama request cancelled by client', 499, error);
      }
      if (error.name === 'AbortError' || error.name === 'TimeoutError') {
        throw new AIError('Ollama request timeout', 504);
      }
      if (error instanceof AIError) {
        throw error;
      }
      throw new AIError('Ollama service unavailable. Ensure `ollama serve` is running.', 503, error);
    }
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    try {
      const prompt = this.buildFullPrompt(character, userMsg, memory, options);
      const timeoutMs = defaultTimeoutFor('ollama', options);

      const res = await this.fetchWithTimeout(`${config.OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: options?.modelOverride || config.OLLAMA_MODEL || 'qwen2.5:1.5b',
          prompt,
          stream: false,
          ...(options?.labAlternatives ? { format: responseAlternativesSchema(options) } : {})
        }),
        signal: options?.signal,
        timeout: timeoutMs
      }, timeoutMs);

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        console.error(`[OLLAMA UPSTREAM HTTP ${res.status}]`, text.slice(0, 300));
        throw new AIError(`Ollama upstream service returned HTTP ${res.status}`, 503);
      }

      const data = await res.json();
      if (options?.requireComplete && (data.done !== true || data.done_reason === 'length')) {
        throw new AIError('Character response did not complete', 503);
      }
      const response = (data.response || '').trim();

      if (!response) {
        throw new AIError('Empty response from Ollama', 503);
      }

      return response;
    } catch (error) {
      if (options?.signal?.aborted) {
        throw new AIError('Ollama request cancelled by client', 499, error);
      }
      if (error.name === 'AbortError' || error.name === 'TimeoutError') {
        throw new AIError('Ollama request timeout', 504);
      }
      if (error instanceof AIError) {
        throw error;
      }
      console.error('[OLLAMA PROVIDER ERROR]', error.message);
      throw new AIError('Ollama service unavailable. Ensure `ollama serve` is running.', 503, error);
    }
  }

  async generateReply(character, userMsg, memory = null, options = {}) {
    return this.generateChat(character, userMsg, memory, options);
  }
}

export const OllamaProvider = OllamaPort;
export const ollamaProvider = new OllamaPort();

export async function chatWithOllama(character, userMsg, memory = null, options = {}) {
  return ollamaProvider.generateChat(character, userMsg, memory, options);
}
