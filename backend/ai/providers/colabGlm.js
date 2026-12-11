import { AIError } from '../errors.js';
import {
  buildNormalizedTurns,
  buildSystemInstruction,
  fetchWithTimeout,
  readStreamChunkWithTimeout,
  defaultTimeoutFor
} from '../ai-gateway.js';
import { colabGlmService } from '../../services/colab-glm.service.js';

export const GLM_REASONING_LEVELS = Object.freeze(['off', 'low', 'medium', 'high']);

/**
 * Normalize reasoning level to one of: 'off', 'low', 'medium', 'high'.
 */
export function normalizeReasoningLevel(level) {
  if (typeof level !== 'string') return 'off';
  const clean = level.trim().toLowerCase();
  return GLM_REASONING_LEVELS.includes(clean) ? clean : 'off';
}

/**
 * Strip <think>...</think> blocks (including unclosed trailing blocks) from non-streaming text.
 */
export function stripThinkingTags(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/<think\b[^>]*>[\s\S]*$/gi, '')
    .replace(/<\/think>/gi, '')
    .trim();
}

/**
 * Map reasoning level and requested max_tokens to OpenAI-compatible GLM payload fields.
 */
export function buildReasoningPayload(reasoningLevel, requestedMaxTokens) {
  const level = normalizeReasoningLevel(reasoningLevel);
  const baseTokens = Number.isFinite(Number(requestedMaxTokens)) && Number(requestedMaxTokens) > 0
    ? Math.trunc(Number(requestedMaxTokens))
    : 1024;

  if (level === 'off') {
    return {
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: baseTokens
    };
  }

  const floor = level === 'low' ? 2048 : level === 'medium' ? 3072 : 4096;
  return {
    chat_template_kwargs: { enable_thinking: true },
    reasoning_effort: level,
    max_tokens: Math.max(baseTokens, floor)
  };
}

/**
 * Stateful streaming filter that removes <think>...</think> blocks even when tags
 * or bodies are split across arbitrary SSE chunks.
 */
export function createThinkTagStreamFilter(onEmit) {
  let buffer = '';
  let insideThink = false;
  let hasEmittedVisible = false;
  let trimLeadingNewlines = false;

  const emitText = (chunk) => {
    if (!chunk) return;
    let out = chunk;
    if (trimLeadingNewlines && !hasEmittedVisible) {
      out = out.replace(/^[\r\n]+/, '');
      if (!out) return;
    }
    trimLeadingNewlines = false;
    hasEmittedVisible = true;
    onEmit(out);
  };

  const processBuffer = () => {
    while (buffer.length > 0) {
      if (insideThink) {
        const closeMatch = /<\/think>/i.exec(buffer);
        if (closeMatch) {
          buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
          insideThink = false;
          if (!hasEmittedVisible) {
            trimLeadingNewlines = true;
          }
          continue;
        }
        // Keep up to 7 trailing chars in case '</think>' spans across chunks
        const lastLt = buffer.lastIndexOf('<');
        if (lastLt !== -1 && buffer.length - lastLt <= 8 && '</think>'.startsWith(buffer.slice(lastLt).toLowerCase())) {
          buffer = buffer.slice(lastLt);
        } else {
          buffer = '';
        }
        break;
      }

      const openMatch = /<think(?:\s[^>]*)?>/i.exec(buffer);
      const strayCloseMatch = /<\/think>/i.exec(buffer);

      if (openMatch && (!strayCloseMatch || openMatch.index <= strayCloseMatch.index)) {
        emitText(buffer.slice(0, openMatch.index));
        buffer = buffer.slice(openMatch.index + openMatch[0].length);
        insideThink = true;
        continue;
      }

      if (strayCloseMatch) {
        emitText(buffer.slice(0, strayCloseMatch.index));
        buffer = buffer.slice(strayCloseMatch.index + strayCloseMatch[0].length);
        continue;
      }

      const lastLt = buffer.lastIndexOf('<');
      if (lastLt !== -1) {
        const tail = buffer.slice(lastLt);
        const lowerTail = tail.toLowerCase();
        const isPartialTag =
          '<think'.startsWith(lowerTail) ||
          '</think>'.startsWith(lowerTail) ||
          /^<think(?:\s[^>]*)?$/i.test(tail);
        if (isPartialTag) {
          emitText(buffer.slice(0, lastLt));
          buffer = tail;
          break;
        }
      }

      emitText(buffer);
      buffer = '';
      break;
    }
  };

  return {
    push(chunk) {
      if (typeof chunk !== 'string' || !chunk) return;
      buffer += chunk;
      processBuffer();
    },
    flush() {
      if (insideThink) {
        buffer = '';
        return;
      }
      if (buffer) {
        emitText(buffer);
        buffer = '';
      }
    }
  };
}

/**
 * Colab G4 GLM-5.3-Flash ProviderPort adapter.
 * Connects to the dynamically registered Cloudflare Tunnel OpenAI-compatible endpoint
 * and supports reasoning levels ('off' | 'low' | 'medium' | 'high') with strict tag stripping.
 */
export class ColabGlmPort {
  constructor({ service = colabGlmService } = {}) {
    this.providerName = 'colab_glm';
    this.service = service;
  }

  buildMessages(character, userMsg, memory = null, options = {}, modelName = 'glm-5.3-flash-uncensored-3.05bpw') {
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
        provider: 'colab_glm',
        openingUserTurn: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '*Enters scene*'),
        fallbackContinuationPrompt: safeOptions.fallbackContinuationPrompt ?? true
      }
    });

    const systemPrompt = buildSystemInstruction(character, {
      ...safeOptions,
      userMsg,
      memory,
      provider: 'colab_glm',
      model: modelName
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
        return new AIError('Colab GLM request timed out', 504, error);
      }
      return new AIError('Colab GLM request cancelled by client', 499, error);
    }
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      return new AIError('Colab GLM request timed out', 504, error);
    }
    if (error instanceof AIError) {
      return error;
    }
    return new AIError(`Colab GLM unavailable: ${error?.message || 'Unknown error'}`, 503, error);
  }

  async #resolveActiveConfig() {
    const active = await this.service.getActiveConfig();
    if (!active || !active.endpointUrl) {
      throw new AIError('Colab GLM endpoint is offline or unconfigured', 503);
    }
    return active;
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    try {
      const active = await this.#resolveActiveConfig();
      const targetModel = options?.modelOverride || active.modelName;
      const messages = this.buildMessages(character, userMsg, memory, options, targetModel);
      const url = `${active.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('colab_glm', options);
      const reasoning = buildReasoningPayload(options?.reasoningLevel, options?.max_tokens);

      const requestPayload = {
        model: targetModel,
        messages,
        temperature: typeof options?.temperature === 'number' ? options.temperature : 0.85,
        top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
        ...reasoning,
        stream: false
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(active.apiKey ? { Authorization: `Bearer ${active.apiKey}` } : {})
        },
        redirect: 'error',
        body: JSON.stringify(requestPayload),
        signal: options?.signal,
        timeout
      }, timeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[COLAB GLM HTTP ${res.status}]`, errText.slice(0, 300));
        throw new AIError(`Colab GLM upstream returned HTTP ${res.status}`, res.status >= 500 ? 503 : res.status);
      }

      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content || '';
      const cleaned = stripThinkingTags(rawContent);

      if (!cleaned) {
        throw new AIError('Empty response from Colab GLM server', 503);
      }

      return cleaned;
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

      const active = await this.#resolveActiveConfig();
      const targetModel = options?.modelOverride || active.modelName;
      const messages = this.buildMessages(character, userMsg, memory, options, targetModel);
      const url = `${active.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('colab_glm', options);
      const idleTimeoutMs = typeof options?.idleTimeoutMs === 'number' && options.idleTimeoutMs > 0
        ? Math.min(options.idleTimeoutMs, timeout)
        : timeout;
      const totalDeadlineAt = Date.now() + timeout;
      const reasoning = buildReasoningPayload(options?.reasoningLevel, options?.max_tokens);

      const requestPayload = {
        model: targetModel,
        messages,
        temperature: typeof options?.temperature === 'number' ? options.temperature : 0.85,
        top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
        ...reasoning,
        stream: true
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(active.apiKey ? { Authorization: `Bearer ${active.apiKey}` } : {})
        },
        redirect: 'error',
        body: JSON.stringify(requestPayload),
        signal: options?.signal,
        timeout
      }, timeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new AIError(`Colab GLM streaming error HTTP ${res.status}: ${errText.slice(0, 200)}`, res.status >= 500 ? 503 : res.status);
      }

      if (!res.body) {
        throw new AIError('Colab GLM streaming body empty', 503);
      }

      const pendingTokens = [];
      let yieldedAny = false;
      const filter = createThinkTagStreamFilter((cleanChunk) => {
        if (cleanChunk) pendingTokens.push(cleanChunk);
      });

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamDone = false;

      const processSseLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) return false;
        const dataStr = trimmed.replace(/^data:\s*/, '');
        if (dataStr === '[DONE]') {
          return true;
        }

        try {
          const parsed = JSON.parse(dataStr);
          const token = parsed?.choices?.[0]?.delta?.content;
          if (typeof token === 'string' && token.length > 0) {
            filter.push(token);
          }
        } catch {
          // Partial JSON chunk; continue reading
        }
        return false;
      };

      while (!streamDone) {
        const remainingTotalMs = totalDeadlineAt - Date.now();
        if (remainingTotalMs <= 0) {
          const timeoutErr = new DOMException('Colab GLM stream total timeout exceeded', 'TimeoutError');
          await Promise.resolve(reader.cancel(timeoutErr)).catch(() => {});
          throw timeoutErr;
        }
        const readBudgetMs = Math.min(idleTimeoutMs, remainingTotalMs);
        const { done, value } = await readStreamChunkWithTimeout(reader, readBudgetMs, options?.signal);
        if (done) {
          streamFinished = true;
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const finalLine of buffer.split('\n')) {
              if (processSseLine(finalLine)) {
                streamDone = true;
                break;
              }
            }
          }
          buffer = '';
          while (pendingTokens.length > 0) {
            const out = pendingTokens.shift();
            yieldedAny = true;
            yield out;
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (processSseLine(line)) {
            streamDone = true;
            streamFinished = true;
            break;
          }
          while (pendingTokens.length > 0) {
            const out = pendingTokens.shift();
            yieldedAny = true;
            yield out;
          }
        }
      }

      filter.flush();
      while (pendingTokens.length > 0) {
        const out = pendingTokens.shift();
        yieldedAny = true;
        yield out;
      }

      if (!yieldedAny) {
        throw new AIError('Empty streaming response from Colab GLM server', 503);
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

export const ColabGlmProvider = ColabGlmPort;
export const colabGlmProvider = new ColabGlmPort();

export async function chatWithColabGlm(character, userMsg, memory = null, options = {}) {
  return colabGlmProvider.generateChat(character, userMsg, memory, options);
}
