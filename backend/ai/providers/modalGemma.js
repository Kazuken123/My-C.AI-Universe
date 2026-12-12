import { AIError } from '../errors.js';
import {
  buildNormalizedTurns,
  buildSystemInstruction,
  fetchWithTimeout,
  readStreamChunkWithTimeout,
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
      const reason = options.signal.reason;
      if (reason instanceof AIError) {
        return reason;
      }
      if (reason?.name === 'TimeoutError' || reason?.status === 504) {
        return new AIError('Modal Gemma request timed out (cold start or scaling)', 504, error);
      }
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
    let streamFinished = false;
    try {
      if (options?.signal?.aborted) {
        throw this.#mapError(options.signal.reason, options);
      }

      const messages = this.buildMessages(character, userMsg, memory, options);
      const url = `${this.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('modal_gemma', options);
      const idleTimeoutMs = typeof options?.idleTimeoutMs === 'number' && options.idleTimeoutMs > 0
        ? Math.min(options.idleTimeoutMs, timeout)
        : timeout;
      const totalDeadlineAt = Date.now() + timeout;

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
        const remainingTotalMs = totalDeadlineAt - Date.now();
        if (remainingTotalMs <= 0) {
          const timeoutErr = new DOMException('Modal Gemma stream total timeout exceeded', 'TimeoutError');
          await Promise.resolve(reader.cancel(timeoutErr)).catch(() => {});
          throw timeoutErr;
        }
        const readBudgetMs = Math.min(idleTimeoutMs, remainingTotalMs);
        const { done, value } = await readStreamChunkWithTimeout(reader, readBudgetMs, options?.signal);
        if (done) {
          streamFinished = true;
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.replace(/^data:\s*/, '');
          if (dataStr === '[DONE]') {
            streamFinished = true;
            return;
          }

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
        if (!streamFinished) {
          try { await reader.cancel(); } catch { /* ignore */ }
        }
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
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
