import { AIError } from '../errors.js';
import { recordOpenRouterRejection } from '../../core/logger.js';
import { resolveCloudOssConfig, resolveOpenRouterConfig } from '../../core/provider-policy.js';
import { OPENROUTER_CHAT_MODEL } from '../../../shared/domain/provider-policy.js';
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

// OpenRouter's ZDR routing may include Safety Retention under account settings.
// Check the public registry without sending a credential or any turn data.
const OPENROUTER_ENDPOINT = 'decart/fp4';

async function postOpenRouter(runtime, payload, callerSignal, timeout) {
  if (payload.model !== OPENROUTER_CHAT_MODEL) {
    throw new AIError('OpenRouter requires the exact selected free model', 400);
  }
  const deadline = AbortSignal.timeout(Math.ceil(timeout));
  const signal = callerSignal ? AbortSignal.any([deadline, callerSignal]) : deadline;
  let registry;
  try {
    registry = await fetch(`${runtime.baseUrl}/endpoints/zdr`, { signal, redirect: 'error', cache: 'no-store' });
  } catch (error) {
    if (!callerSignal?.aborted) recordOpenRouterRejection('registry_transport');
    throw error;
  }
  let endpoints;
  try {
    endpoints = registry.ok ? (await registry.json()).data : null;
  } catch (error) {
    if (!callerSignal?.aborted) recordOpenRouterRejection('registry_invalid');
    throw error;
  }
  let eligible;
  try {
    eligible = Array.isArray(endpoints) && endpoints.some(endpoint =>
      endpoint.model_id === OPENROUTER_CHAT_MODEL &&
      endpoint.tag === OPENROUTER_ENDPOINT &&
      endpoint.safety_retention === false &&
      endpoint.pricing?.prompt === '0' &&
      endpoint.pricing?.completion === '0' &&
      Object.entries(endpoint.pricing).every(([key, price]) => key === 'discount' || price === '0') &&
      (!payload.response_format || (
        endpoint.supported_parameters?.includes('response_format') &&
        endpoint.supported_parameters?.includes('structured_outputs')
      ))
    );
  } catch (error) {
    if (!callerSignal?.aborted) recordOpenRouterRejection('registry_invalid');
    throw error;
  }
  if (!eligible) {
    recordOpenRouterRejection(!registry.ok ? 'registry_http' : Array.isArray(endpoints) ? 'registry_no_eligible' : 'registry_invalid');
    throw new AIError('OpenRouter has no eligible free zero-data-retention endpoint for this request', 503);
  }

  let response;
  try {
    response = await fetch(buildChatCompletionsUrl(runtime.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${runtime.apiKey}` },
      body: JSON.stringify({
        ...payload,
        reasoning: { effort: 'low', exclude: true },
        provider: {
          only: [OPENROUTER_ENDPOINT],
          allow_fallbacks: false,
          require_parameters: true,
          data_collection: 'deny',
          zdr: true,
          max_price: { prompt: 0, completion: 0, request: 0, image: 0 }
        }
      }),
      signal,
      redirect: 'error'
    });
  } catch (error) {
    if (!callerSignal?.aborted) recordOpenRouterRejection('completion_transport');
    throw error;
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const status = response.status;
    recordOpenRouterRejection(status === 429 ? 'completion_http_429' : 'completion_http_other');
    const message = status === 404 ? 'OpenRouter has no eligible endpoint for this request' : `OpenRouter returned HTTP ${status}`;
    throw new AIError(message, status >= 500 ? 503 : status);
  }
  return response;
}

/**
 * Unified OpenAI-compatible Cloud OSS ProviderPort adapter.
 * Supports Groq, Cerebras, Hugging Face Inference (via HF_TOKEN),
 * and custom OpenAI-compatible /chat/completions endpoints with fast-failover budgets.
 */
export class OpenAICompatiblePort {
  constructor(providerName = 'cloud_oss') {
    this.providerName = providerName;
  }

  getRuntimeConfig() {
    if (this.providerName === OPENROUTER_CHAT_MODEL) return resolveOpenRouterConfig();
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
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${runtimeConfig.apiKey}`
    };
  }

  #requireConfigured() {
    const runtimeConfig = this.getRuntimeConfig();
    if (!runtimeConfig.configured) {
      if (runtimeConfig.preset === 'openrouter') {
        const message = this.providerName === OPENROUTER_CHAT_MODEL
          ? 'The selected OpenRouter model is not configured'
          : 'OpenRouter requires an explicit free model selection';
        throw new AIError(message, 503);
      }
      throw new AIError('Cloud OSS provider is not configured (set CLOUD_OSS_PRESET + API key or HF_TOKEN)', 503);
    }
    return runtimeConfig;
  }

  #mapError(error, { signal, apiKey = '' } = {}) {
    if (this.providerName === OPENROUTER_CHAT_MODEL) {
      if (signal?.aborted) return new AIError('OpenRouter request cancelled', 499);
      if (error instanceof AIError) return new AIError(error.message, error.status, null, { exposeMessage: true });
      const timedOut = error?.name === 'TimeoutError';
      return new AIError(timedOut ? 'OpenRouter request timed out' : 'OpenRouter request failed', timedOut ? 504 : 503, null, { exposeMessage: true });
    }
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

  async #post(runtime, payload, signal, timeout) {
    if (this.providerName === OPENROUTER_CHAT_MODEL) return postOpenRouter(runtime, payload, signal, timeout);
    const res = await fetchWithTimeout(buildChatCompletionsUrl(runtime.baseUrl), {
      method: 'POST',
      headers: this.#buildHeaders(runtime),
      redirect: 'error',
      body: JSON.stringify(payload),
      signal,
      timeout
    }, timeout);
    if (!res.ok) this.#throwHttpError(res.status, await res.text().catch(() => ''), runtime.apiKey);
    return res;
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
        provider: this.providerName,
        openingUserTurn: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '[Scene Start]'),
        fallbackContinuationPrompt: safeOptions.fallbackContinuationPrompt ?? true
      }
    });

    const systemPrompt = buildSystemInstruction(character, {
      ...safeOptions,
      userMsg,
      memory,
      provider: this.providerName,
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
    let completionOpened = false;
    let completionRejection = 'completion_invalid';
    try {
      if (options?.signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const messages = this.buildMessages(character, userMsg, memory, options);
      const timeout = defaultTimeoutFor(this.providerName, options);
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

      const res = await this.#post(runtimeConfig, requestPayload, options?.signal, timeout);

      completionOpened = this.providerName === OPENROUTER_CHAT_MODEL;
      const data = await res.json();
      if (this.providerName === OPENROUTER_CHAT_MODEL &&
          (data?.error || data?.choices?.[0]?.finish_reason !== 'stop')) {
        completionRejection = 'completion_incomplete';
        throw new AIError('OpenRouter response did not complete', 503);
      }
      const rawResponse = data?.choices?.[0]?.message?.content || '';
      if (!rawResponse.trim()) {
        completionRejection = 'completion_empty';
        throw new AIError('Empty response from Cloud OSS', 503);
      }

      return rawResponse.trim();
    } catch (error) {
      if (completionOpened && !options?.signal?.aborted) recordOpenRouterRejection(completionRejection);
      throw this.#mapError(error, { signal: options?.signal, apiKey });
    }
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    let reader = null;
    let firstTokenTimer = null;
    let removeCallerListener = null;
    let apiKey = '';
    let hasYielded = false;
    let sawStop = false;
    let streamOpened = false;
    let streamFailure = 'failure';

    try {
      if (options?.signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const messages = this.buildMessages(character, userMsg, memory, options);
      const firstTokenTimeout = defaultTimeoutFor(this.providerName, options);
      const isOpenRouter = this.providerName === OPENROUTER_CHAT_MODEL;
      const model = options?.modelOverride || runtimeConfig.proseModel;

      const streamController = new AbortController();
      if (!isOpenRouter) {
        firstTokenTimer = setTimeout(() => {
          streamController.abort(new DOMException('Cloud OSS first-token timed out', 'TimeoutError'));
        }, firstTokenTimeout);
      }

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

      const res = await this.#post(runtimeConfig, requestPayload, combinedSignal, firstTokenTimeout);
      streamOpened = isOpenRouter;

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
          if (!dataStr && isOpenRouter) continue;
          if (!dataStr || dataStr === '[DONE]') {
            if (isOpenRouter && !sawStop) {
              streamFailure = 'missing_stop';
              throw new AIError('OpenRouter stream ended without a stop finish reason', 503);
            }
            if (!hasYielded) {
              throw new AIError('Empty stream response from Cloud OSS', 503);
            }
            return;
          }

          let parsed;
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            if (isOpenRouter) throw new AIError('Invalid OpenRouter stream event', 503);
            continue;
          }
          const choice = parsed?.choices?.[0];
          if (isOpenRouter && (parsed?.error || choice?.finish_reason && choice.finish_reason !== 'stop')) {
            throw new AIError('OpenRouter stream did not complete', 503);
          }
          if (choice?.finish_reason === 'stop') sawStop = true;
          const token = choice?.delta?.content;
          if (token) {
            if (!hasYielded && firstTokenTimer) {
              clearTimeout(firstTokenTimer);
              firstTokenTimer = null;
            }
            hasYielded = true;
            yield token;
          }
        }
      }

      if (isOpenRouter) {
        streamFailure = sawStop ? 'missing_done' : 'missing_stop';
        throw new AIError('OpenRouter stream ended before completion', 503);
      }
      if (!hasYielded) {
        throw new AIError('Empty stream response from Cloud OSS', 503);
      }
    } catch (error) {
      if (streamOpened && !options?.signal?.aborted) {
        recordOpenRouterRejection(`stream_${hasYielded ? 'post' : 'pre'}_output_${streamFailure}`);
      }
      throw this.#mapError(error, { signal: options?.signal, apiKey });
    } finally {
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer);
      }
      if (removeCallerListener) {
        removeCallerListener();
      }
      if (reader) {
        if (this.providerName === OPENROUTER_CHAT_MODEL) void reader.cancel().catch(() => {});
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
    let completionOpened = false;
    let completionRejection = 'completion_invalid';
    try {
      if (signal?.aborted) {
        throw new AIError('Cloud OSS request cancelled by client', 499);
      }

      const runtimeConfig = this.#requireConfigured();
      apiKey = runtimeConfig.apiKey;
      const timeoutMs = defaultTimeoutFor(this.providerName, {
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

      const res = await this.#post(runtimeConfig, requestPayload, signal, timeoutMs);

      completionOpened = this.providerName === OPENROUTER_CHAT_MODEL;
      const data = await res.json();
      const choice = data?.choices?.[0];
      if (this.providerName === OPENROUTER_CHAT_MODEL && (data?.error || choice?.finish_reason !== 'stop')) {
        completionRejection = 'completion_incomplete';
        throw new AIError('OpenRouter response did not complete', 503);
      }
      if (requireComplete && choice?.finish_reason && choice.finish_reason !== 'stop') {
        throw new AIError('Cloud OSS response did not complete', 503);
      }

      const text = (choice?.message?.content || '').trim();
      if (!text) {
        completionRejection = 'completion_empty';
        throw new AIError('Empty response from Cloud OSS', 503);
      }

      return text;
    } catch (error) {
      if (completionOpened && !signal?.aborted) recordOpenRouterRejection(completionRejection);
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
