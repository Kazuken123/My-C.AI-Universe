import { AIError } from '../errors.js';
import { defaultTimeoutFor } from '../ai-gateway.js';
import { colabGlmService } from '../../services/colab-glm.service.js';
import {
  buildOpenAICompatibleMessages,
  mapOpenAICompatibleError,
  postOpenAICompatibleChat,
  streamOpenAICompatibleChat
} from './openaiCompatibleTransport.js';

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
    return buildOpenAICompatibleMessages({
      provider: 'colab_glm',
      character,
      userMsg,
      memory,
      options,
      modelName
    });
  }

  async #resolveActiveConfig() {
    const active = await this.service.getActiveConfig();
    if (!active || !active.endpointUrl) {
      throw new AIError('Colab GLM endpoint is offline or unconfigured', 503);
    }
    return active;
  }

  #buildRequestPayload(targetModel, messages, options = {}, stream = false) {
    const reasoning = buildReasoningPayload(options?.reasoningLevel, options?.max_tokens);
    return {
      model: targetModel,
      messages,
      temperature: typeof options?.temperature === 'number' ? options.temperature : 0.85,
      top_p: typeof options?.top_p === 'number' ? options.top_p : 0.95,
      ...reasoning,
      stream
    };
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    try {
      const active = await this.#resolveActiveConfig();
      const targetModel = options?.modelOverride || active.modelName;
      const messages = this.buildMessages(character, userMsg, memory, options, targetModel);
      const url = `${active.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('colab_glm', options);
      const payload = this.#buildRequestPayload(targetModel, messages, options, false);

      return await postOpenAICompatibleChat({
        url,
        apiKey: active.apiKey,
        payload,
        signal: options?.signal,
        timeout,
        label: 'Colab GLM',
        logTag: 'COLAB GLM',
        transformContent: stripThinkingTags
      });
    } catch (error) {
      throw mapOpenAICompatibleError(error, { label: 'Colab GLM', signal: options?.signal });
    }
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    try {
      if (options?.signal?.aborted) {
        throw mapOpenAICompatibleError(options.signal.reason, { label: 'Colab GLM', signal: options?.signal });
      }

      const active = await this.#resolveActiveConfig();
      const targetModel = options?.modelOverride || active.modelName;
      const messages = this.buildMessages(character, userMsg, memory, options, targetModel);
      const url = `${active.endpointUrl}/v1/chat/completions`;
      const timeout = defaultTimeoutFor('colab_glm', options);
      const payload = this.#buildRequestPayload(targetModel, messages, options, true);

      yield* streamOpenAICompatibleChat({
        url,
        apiKey: active.apiKey,
        payload,
        signal: options?.signal,
        timeout,
        idleTimeoutMs: options?.idleTimeoutMs,
        label: 'Colab GLM',
        createTokenFilter: createThinkTagStreamFilter
      });
    } catch (error) {
      throw mapOpenAICompatibleError(error, { label: 'Colab GLM', signal: options?.signal });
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
      const active = await this.#resolveActiveConfig();
      const targetModel = model || active.modelName;
      const url = `${active.endpointUrl}/v1/chat/completions`;
      const timeoutMs = timeout || defaultTimeoutFor('colab_glm');
      const reasoning = buildReasoningPayload('off', maxOutputTokens || 512);
      const messages = [
        ...(systemInstruction ? [{ role: 'system', content: String(systemInstruction) }] : []),
        { role: 'user', content: String(prompt || '') }
      ];

      return await postOpenAICompatibleChat({
        url,
        apiKey: active.apiKey,
        payload: {
          model: targetModel,
          messages,
          temperature,
          ...reasoning,
          stream: false
        },
        signal,
        timeout: timeoutMs,
        label: 'Colab GLM',
        logTag: 'COLAB GLM',
        transformContent: stripThinkingTags
      });
    } catch (error) {
      throw mapOpenAICompatibleError(error, { label: 'Colab GLM', signal });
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
