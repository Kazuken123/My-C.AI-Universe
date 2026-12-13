import { AIError } from '../errors.js';
import {
  buildNormalizedTurns,
  buildSystemInstruction,
  fetchWithTimeout,
  defaultTimeoutFor
} from '../ai-gateway.js';

/**
 * Slim Modal Serverless Gemma 4 ProviderPort adapter.
 * Consumes AIGateway.buildNormalizedTurns so recency, variation, and response-alternatives
 * notes work identically across Gemini and Modal Gemma, while enforcing skipExemplars: true
 * and the 120000ms cold-start timeout budget.
 */
export class ModalGemmaPort {
  constructor() {
    this.providerName = 'modal_gemma';
  }

  get endpointUrl() {
    return (
      process.env.MODAL_GEMMA_ENDPOINT ||
      process.env.MODAL_ENDPOINT_URL ||
      process.env.MODAL_GEMMA_URL ||
      process.env.MODAL_API_URL ||
      'https://your-workspace--cai-gemma4-serverless-fastapi-app.modal.run'
    ).replace(/\/+$/, '');
  }

  get apiKey() {
    return process.env.MODAL_API_KEY || 'universe-secret-key-2026';
  }

  get modelName() {
    return process.env.MODAL_MODEL || 'gemma-4-thinking';
  }

  buildMessages(character, userMsg, memory = null, options = {}) {
    const safeOptions = options || {};
    const isStory = Boolean(
      safeOptions.storyMode ||
      safeOptions.story ||
      safeOptions.mode === 'story' ||
      character?.mode === 'story'
    );
    const turns = buildNormalizedTurns({
      character,
      userMsg,
      memory,
      options: {
        ...safeOptions,
        provider: 'modal_gemma',
        openingUserTurn: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '*Enters scene*'),
        fallbackContinuationPrompt: safeOptions.fallbackContinuationPrompt ?? true
      }
    });

    const systemPrompt = buildSystemInstruction(character, {
      ...safeOptions,
      userMsg,
      memory,
      provider: 'modal_gemma',
      model: this.modelName,
      skipExemplars: true
    });

    return [
      { role: 'system', content: systemPrompt },
      ...turns.map(t => ({
        role: t.role === 'model' ? 'assistant' : 'user',
        content: t.text
      }))
    ];
  }

  #mapError(error, options = {}) {
    if (options?.signal?.aborted) {
      return new AIError('Modal Gemma request cancelled by client', 499, error);
    }
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      return new AIError('Modal Gemma request timed out (cold start or scaling)', 504, error);
    }
    if (error instanceof AIError) {
      return error;
    }
    return new AIError(`Modal Gemma unavailable: ${error?.message || 'Unknown error'}`, 503, error);
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    try {
      const messages = this.buildMessages(character, userMsg, memory, options);
      const url = `${this.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('modal_gemma', options);

      const requestPayload = {
        model: options?.modelOverride || this.modelName,
        messages,
        temperature: typeof options?.temperature === 'number' ? options.temperature : 1.0,
        top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
        top_k: typeof options?.top_k === 'number' ? options.top_k : 64,
        max_tokens: options?.max_tokens || 1024,
        stream: false
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(requestPayload),
        signal: options?.signal,
        timeout
      }, timeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[MODAL GEMMA HTTP ${res.status}]`, errText.slice(0, 300));
        throw new AIError(`Modal Gemma upstream returned HTTP ${res.status}`, res.status >= 500 ? 503 : res.status);
      }

      const data = await res.json();
      const rawResponse = data?.choices?.[0]?.message?.content || '';

      if (!rawResponse.trim()) {
        throw new AIError('Empty response from Modal Gemma server', 503);
      }

      return rawResponse.trim();
    } catch (error) {
      throw this.#mapError(error, options);
    }
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    let reader = null;
    try {
      if (options?.signal?.aborted) {
        throw new AIError('Modal Gemma request cancelled by client', 499, options.signal.reason);
      }

      const messages = this.buildMessages(character, userMsg, memory, options);
      const url = `${this.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('modal_gemma', options);

      const requestPayload = {
        model: options?.modelOverride || this.modelName,
        messages,
        temperature: typeof options?.temperature === 'number' ? options.temperature : 1.0,
        top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
        top_k: typeof options?.top_k === 'number' ? options.top_k : 64,
        max_tokens: options?.max_tokens || 1024,
        stream: true
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(requestPayload),
        signal: options?.signal,
        timeout
      }, timeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new AIError(`Modal Gemma streaming error HTTP ${res.status}: ${errText.slice(0, 200)}`, res.status >= 500 ? 503 : res.status);
      }

      if (!res.body) {
        throw new AIError('Modal Gemma streaming body empty', 503);
      }

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.replace(/^data:\s*/, '');
          if (dataStr === '[DONE]') return;

          try {
            const parsed = JSON.parse(dataStr);
            const token = parsed?.choices?.[0]?.delta?.content;
            if (token) {
              yield token;
            }
          } catch {
            // Partial JSON chunk, ignore and continue
          }
        }
      }
    } catch (error) {
      throw this.#mapError(error, options);
    } finally {
      if (reader) {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
    }
  }

  async generateRaw({
    model,
    prompt,
    systemInstruction,
    temperature = 0.3,
    maxOutputTokens,
    timeout,
    signal
  } = {}) {
    try {
      const url = `${this.endpointUrl}/v1/chat/completions`;
      const timeoutMs = timeout || defaultTimeoutFor('modal_gemma');
      const messages = [
        ...(systemInstruction ? [{ role: 'system', content: String(systemInstruction) }] : []),
        { role: 'user', content: String(prompt || '') }
      ];

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model: model || this.modelName,
          messages,
          temperature,
          max_tokens: maxOutputTokens || 512,
          stream: false
        }),
        signal,
        timeout: timeoutMs
      }, timeoutMs);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new AIError(`Modal Gemma upstream returned HTTP ${res.status}: ${errText.slice(0, 200)}`, res.status >= 500 ? 503 : res.status);
      }

      const data = await res.json();
      const rawResponse = (data?.choices?.[0]?.message?.content || '').trim();
      if (!rawResponse) {
        throw new AIError('Empty response from Modal Gemma server', 503);
      }
      return rawResponse;
    } catch (error) {
      throw this.#mapError(error, { signal });
    }
  }

  async generateReply(character, userMsg, memory = null, options = {}) {
    return this.generateChat(character, userMsg, memory, options);
  }

  async *generateReplyStream(character, userMsg, memory = null, options = {}) {
    yield* this.generateChatStream(character, userMsg, memory, options);
  }
}

export const ModalGemmaProvider = ModalGemmaPort;
export const modalGemmaProvider = new ModalGemmaPort();

export async function chatWithModalGemma(character, userMsg, memory = null, options = {}) {
  return modalGemmaProvider.generateChat(character, userMsg, memory, options);
}
