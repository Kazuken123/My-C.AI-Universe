import { AIError } from '../errors.js';
import { resolveCloudOssConfig } from '../../core/provider-policy.js';
import { responseAlternativesSchema } from '../prompt/responseAlternatives.js';
import {
  buildNormalizedTurns,
  buildSystemInstruction,
  fetchWithTimeout,
  defaultTimeoutFor
} from '../ai-gateway.js';

function trimTrailingSlashes(value) {
  const str = String(value || '').trim();
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return str.slice(0, end);
}

function buildChatCompletionsUrl(baseUrl) {
  const clean = trimTrailingSlashes(baseUrl);
  if (clean.endsWith('/chat/completions')) {
    return clean;
  }
  return `${clean}/chat/completions`;
}

function redactSecrets(text, apiKey = '') {
  let output = String(text || '');
  const candidates = [
    apiKey,
    process.env.CLOUD_OSS_API_KEY,
    process.env.GROQ_API_KEY,
    process.env.CEREBRAS_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.HF_TOKEN
  ].filter(v => typeof v === 'string' && v.trim().length >= 4);

  for (const secret of candidates) {
    output = output.split(secret.trim()).join('[REDACTED]');
  }
  return output.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

function extractTextFromPartContainer(item) {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return '';
  if (typeof item.content === 'string') return item.content;
  if (typeof item.text === 'string') return item.text;
  if (Array.isArray(item.parts)) {
    return item.parts
      .map(p => (typeof p === 'string' ? p : (p?.text || '')))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function buildRawMessages({ prompt, contents, systemInstruction, ensureJsonKeyword = false }) {
  const messages = [];

  if (systemInstruction) {
    const sysText = extractTextFromPartContainer(systemInstruction).trim();
    if (sysText) {
      messages.push({ role: 'system', content: sysText });
    }
  }

  if (Array.isArray(contents) && contents.length > 0) {
    for (const entry of contents) {
      const text = extractTextFromPartContainer(entry).trim();
      if (!text) continue;
      const role = entry?.role === 'model' || entry?.role === 'assistant'
        ? 'assistant'
        : (entry?.role === 'system' ? 'system' : 'user');
      messages.push({ role, content: text });
    }
  } else if (typeof contents === 'string' && contents.trim()) {
    messages.push({ role: 'user', content: contents.trim() });
  } else if (typeof prompt === 'string' && prompt.trim()) {
    messages.push({ role: 'user', content: prompt.trim() });
  }

  if (ensureJsonKeyword) {
    const hasJsonWord = messages.some(m => typeof m.content === 'string' && m.content.toLowerCase().includes('json'));
    if (!hasJsonWord) {
      messages.unshift({
        role: 'system',
        content: 'Respond strictly with a valid JSON object matching the requested structure.'
      });
    }
  }

  return messages;
}

function buildResponseFormat(schema, responseFormatMode) {
  if (!schema) return undefined;
  if (responseFormatMode === 'json_schema') {
    return {
      type: 'json_schema',
      json_schema: {
        name: 'structured_output',
        strict: false,
        schema
      }
    };
  }
  return { type: 'json_object' };
}

/**
 * Unified OpenAI-compatible Cloud OSS ProviderPort adapter.
 * Supports Groq, Cerebras, OpenRouter :free, Hugging Face Inference (via HF_TOKEN),
 * and custom OpenAI-compatible /chat/completions endpoints with fast-failover budgets.
 */
export class OpenAICompatiblePort {
  constructor() {
    this.providerName = 'cloud_oss';
  }

  getRuntimeConfig() {
    return resolveCloudOssConfig(process.env);
  }

  get isConfigured() {
    return this.getRuntimeConfig().configured;
  }

  get modelName() {
    return this.getRuntimeConfig().proseModel;
  }

  get jsonModelName() {
    return this.getRuntimeConfig().jsonModel;
  }

  #buildHeaders(runtimeConfig) {
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${runtimeConfig.apiKey}`
    };
    if (runtimeConfig.preset === 'openrouter') {
      if (process.env.PUBLIC_BASE_URL) {
        headers['HTTP-Referer'] = process.env.PUBLIC_BASE_URL;
      }
      headers['X-Title'] = 'My-C.AI-Universe';
    }
    return headers;
  }

  #requireConfigured() {
    const runtimeConfig = this.getRuntimeConfig();
    if (!runtimeConfig.configured) {
      throw new AIError('Cloud OSS provider is not configured (set CLOUD_OSS_PRESET + API key or HF_TOKEN)', 503);
    }
    return runtimeConfig;
  }

  #mapError(error, { signal, apiKey = '' } = {}) {
    if (signal?.aborted) {
      return new AIError('Cloud OSS request cancelled by client', 499);
    }
    if (error instanceof AIError) {
      const safeMsg = redactSecrets(error.message, apiKey);
      return safeMsg === error.message ? error : new AIError(safeMsg, error.status);
    }
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      return new AIError('Cloud OSS request timed out', 504);
    }
    const safeMsg = redactSecrets(error?.message || 'Unknown error', apiKey);
    return new AIError(`Cloud OSS unavailable: ${safeMsg}`, 503);
  }

  #throwHttpError(status, errText, apiKey) {
    const safeSnippet = redactSecrets(String(errText || '').slice(0, 200), apiKey);
    if (status === 429) {
      throw new AIError('Cloud OSS rate limit exceeded (HTTP 429)', 429);
    }
    if (status === 503 || status >= 500) {
      throw new AIError(`Cloud OSS upstream returned HTTP ${status}`, 503);
    }
    if (status === 401 || status === 403) {
      throw new AIError(`Cloud OSS authentication failed (HTTP ${status})`, status);
    }
    throw new AIError(`Cloud OSS upstream error HTTP ${status}${safeSnippet ? `: ${safeSnippet}` : ''}`, status);
  }

  buildMessages(character, userMsg, memory = null, options = {}) {
    const safeOptions = options || {};
    const runtimeConfig = this.getRuntimeConfig();
    const model = safeOptions.modelOverride || runtimeConfig.proseModel;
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
        provider: 'cloud_oss',
        openingUserTurn: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '[Scene Start]'),
        fallbackContinuationPrompt: safeOptions.fallbackContinuationPrompt ?? true
      }
    });

    const systemPrompt = buildSystemInstruction(character, {
      ...safeOptions,
      userMsg,
      memory,
      provider: 'cloud_oss',
      model
    });

    return [
      { role: 'system', content: systemPrompt },
      ...turns.map(t => ({
        role: t.role === 'model' ? 'assistant' : 'user',
        content: t.text
      }))
    ];
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    let apiKey = '';
    try {
      if (options?.signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const messages = this.buildMessages(character, userMsg, memory, options);
      const url = buildChatCompletionsUrl(runtimeConfig.baseUrl);
      const timeout = defaultTimeoutFor('cloud_oss', options);
      const model = options?.modelOverride || runtimeConfig.proseModel;

      const requestPayload = {
        model,
        messages,
        temperature: typeof options?.temperature === 'number'
          ? options.temperature
          : (options?.isRegenerate ? 0.95 : 0.85),
        max_tokens: options?.max_tokens || options?.maxOutputTokens || 1024,
        stream: false
      };

      if (options?.labAlternatives) {
        const schema = responseAlternativesSchema(options);
        requestPayload.response_format = buildResponseFormat(schema, runtimeConfig.responseFormat);
      }

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: this.#buildHeaders(runtimeConfig),
        body: JSON.stringify(requestPayload),
        signal: options?.signal,
        timeout
      }, timeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.#throwHttpError(res.status, errText, apiKey);
      }

      const data = await res.json();
      const rawResponse = data?.choices?.[0]?.message?.content || '';
      if (!rawResponse.trim()) {
        throw new AIError('Empty response from Cloud OSS', 503);
      }

      return rawResponse.trim();
    } catch (error) {
      throw this.#mapError(error, { signal: options?.signal, apiKey });
    }
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    let reader = null;
    let firstTokenTimer = null;
    let removeCallerListener = null;
    let apiKey = '';
    let hasYielded = false;

    try {
      if (options?.signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const messages = this.buildMessages(character, userMsg, memory, options);
      const url = buildChatCompletionsUrl(runtimeConfig.baseUrl);
      const firstTokenTimeout = defaultTimeoutFor('cloud_oss', options);
      const model = options?.modelOverride || runtimeConfig.proseModel;

      const streamController = new AbortController();
      firstTokenTimer = setTimeout(() => {
        streamController.abort(new DOMException('Cloud OSS first-token timed out', 'TimeoutError'));
      }, firstTokenTimeout);

      let combinedSignal = streamController.signal;
      if (options?.signal) {
        if (typeof AbortSignal.any === 'function') {
          combinedSignal = AbortSignal.any([streamController.signal, options.signal]);
        } else {
          const onCallerAbort = () => streamController.abort(options.signal.reason);
          options.signal.addEventListener('abort', onCallerAbort, { once: true });
          removeCallerListener = () => options.signal.removeEventListener('abort', onCallerAbort);
        }
      }

      const requestPayload = {
        model,
        messages,
        temperature: typeof options?.temperature === 'number'
          ? options.temperature
          : (options?.isRegenerate ? 0.95 : 0.85),
        max_tokens: options?.max_tokens || options?.maxOutputTokens || 1024,
        stream: true
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: this.#buildHeaders(runtimeConfig),
        body: JSON.stringify(requestPayload),
        signal: combinedSignal,
        timeout: firstTokenTimeout
      }, firstTokenTimeout);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.#throwHttpError(res.status, errText, apiKey);
      }

      if (!res.body) {
        throw new AIError('Cloud OSS streaming body empty', 503);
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
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') {
            if (!hasYielded) {
              throw new AIError('Empty stream response from Cloud OSS', 503);
            }
            return;
          }

          try {
            const parsed = JSON.parse(dataStr);
            const token = parsed?.choices?.[0]?.delta?.content;
            if (token) {
              if (!hasYielded) {
                hasYielded = true;
                if (firstTokenTimer) {
                  clearTimeout(firstTokenTimer);
                  firstTokenTimer = null;
                }
              }
              yield token;
            }
          } catch {
            // Partial SSE JSON chunk; wait for next line
          }
        }
      }

      if (!hasYielded) {
        throw new AIError('Empty stream response from Cloud OSS', 503);
      }
    } catch (error) {
      throw this.#mapError(error, { signal: options?.signal, apiKey });
    } finally {
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer);
      }
      if (removeCallerListener) {
        removeCallerListener();
      }
      if (reader) {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
    }
  }

  async generateRaw({
    model,
    prompt,
    contents,
    systemInstruction,
    schema,
    temperature = 0.2,
    maxOutputTokens,
    timeout,
    signal,
    requireComplete = false
  } = {}) {
    let apiKey = '';
    try {
      if (signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const url = buildChatCompletionsUrl(runtimeConfig.baseUrl);
      const timeoutMs = defaultTimeoutFor('cloud_oss', {
        timeout,
        task: schema ? 'json' : 'chat',
        schema
      });
      const targetModel = model || (schema ? runtimeConfig.jsonModel : runtimeConfig.proseModel);
      const responseFormat = buildResponseFormat(schema, runtimeConfig.responseFormat);
      const ensureJsonKeyword = Boolean(schema && responseFormat?.type === 'json_object');
      const messages = buildRawMessages({ prompt, contents, systemInstruction, ensureJsonKeyword });

      const requestPayload = {
        model: targetModel,
        messages,
        temperature: typeof temperature === 'number' ? temperature : 0.2,
        ...(typeof maxOutputTokens === 'number' ? { max_tokens: maxOutputTokens } : {}),
        ...(responseFormat ? { response_format: responseFormat } : {}),
        stream: false
      };

      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: this.#buildHeaders(runtimeConfig),
        body: JSON.stringify(requestPayload),
        signal,
        timeout: timeoutMs
      }, timeoutMs);

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.#throwHttpError(res.status, errText, apiKey);
      }

      const data = await res.json();
      const choice = data?.choices?.[0];
      if (requireComplete && choice?.finish_reason && choice.finish_reason !== 'stop') {
        throw new AIError('Cloud OSS response did not complete', 503);
      }

      const text = (choice?.message?.content || '').trim();
      if (!text) {
        throw new AIError('Empty response from Cloud OSS', 503);
      }

      return text;
    } catch (error) {
      throw this.#mapError(error, { signal, apiKey });
    }
  }

  async generateReply(character, userMsg, memory = null, options = {}) {
    return this.generateChat(character, userMsg, memory, options);
  }

  async *generateReplyStream(character, userMsg, memory = null, options = {}) {
    yield* this.generateChatStream(character, userMsg, memory, options);
  }
}

export const OpenAICompatibleProvider = OpenAICompatiblePort;
export const cloudOssProvider = new OpenAICompatiblePort();

export async function chatWithCloudOss(character, userMsg, memory = null, options = {}) {
  return cloudOssProvider.generateChat(character, userMsg, memory, options);
}
