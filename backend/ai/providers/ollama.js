import { AIError } from '../errors.js';
import { config } from '../../config/index.js';
import { responseAlternativesSchema } from '../prompt/responseAlternatives.js';
import { buildFullPrompt, fetchWithTimeout, defaultTimeoutFor } from '../ai-gateway.js';
import { clampSamplingParams, resolveSamplingProfile } from '../sampling-profiles.js';

/**
 * Translate normalized stage sampling parameters into Ollama's `options` object.
 * Maps presence/frequency penalties onto Ollama's `repeat_penalty` in [1.0, 1.5].
 */
export function buildOllamaOptions(sampling = {}) {
  const safe = sampling || {};
  const normalized = clampSamplingParams(safe);
  const options = {};

  if (typeof normalized.temperature === 'number') {
    options.temperature = normalized.temperature;
  }
  if (typeof normalized.topP === 'number') {
    options.top_p = normalized.topP;
  }
  if (typeof normalized.topK === 'number') {
    options.top_k = normalized.topK;
  }

  const explicitRepeat = Number(safe.repeat_penalty ?? safe.repeatPenalty);
  if (Number.isFinite(explicitRepeat) && explicitRepeat > 0) {
    options.repeat_penalty = Math.round(Math.min(2.0, Math.max(0.5, explicitRepeat)) * 100) / 100;
  } else if (typeof normalized.presencePenalty === 'number' || typeof normalized.frequencyPenalty === 'number') {
    const p = Math.max(0, normalized.presencePenalty || 0);
    const f = Math.max(0, normalized.frequencyPenalty || 0);
    const derived = Math.min(1.5, Math.max(1.0, 1.0 + p * 0.25 + f * 0.25));
    options.repeat_penalty = Math.round(derived * 100) / 100;
  }

  if (typeof normalized.maxOutputTokens === 'number') {
    options.num_predict = normalized.maxOutputTokens;
  }

  return options;
}

function resolveOllamaChatSampling(character, options = {}) {
  const safeOptions = options || {};
  if (safeOptions._samplingResolved && safeOptions.sampling) {
    return safeOptions.sampling;
  }
  const isStory = Boolean(
    safeOptions.storyMode ||
    safeOptions.story ||
    safeOptions.mode === 'story' ||
    character?.mode === 'story'
  );
  return resolveSamplingProfile({
    profile: safeOptions.profile || safeOptions.samplingProfile,
    isStory,
    isRegenerate: Boolean(safeOptions.isRegenerate),
    reasoningLevel: safeOptions.reasoningLevel,
    overrides: safeOptions
  });
}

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
    sampling,
    profile,
    samplingProfile,
    temperature,
    topP,
    topK,
    presencePenalty,
    frequencyPenalty,
    repeatPenalty,
    maxOutputTokens,
    reasoningLevel,
    isRegenerate = false,
    timeout,
    signal
  } = {}) {
    try {
      const timeoutMs = timeout || defaultTimeoutFor('ollama');
      const explicitProfile = profile || samplingProfile;
      const resolvedSampling = sampling && typeof sampling === 'object'
        ? sampling
        : explicitProfile
          ? resolveSamplingProfile({
              profile: explicitProfile,
              isRegenerate: Boolean(isRegenerate),
              reasoningLevel,
              overrides: {
                temperature,
                topP,
                topK,
                presencePenalty,
                frequencyPenalty,
                maxOutputTokens
              }
            })
          : {
              temperature: temperature ?? 0.1,
              topP,
              topK,
              presencePenalty,
              frequencyPenalty,
              repeatPenalty,
              maxOutputTokens
            };
      const ollamaOptions = buildOllamaOptions(
        repeatPenalty !== undefined ? { ...resolvedSampling, repeatPenalty } : resolvedSampling
      );

      const res = await this.fetchWithTimeout(`${config.OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || config.OLLAMA_MODEL || 'qwen2.5:1.5b',
          prompt,
          ...(schema ? { format: schema } : {}),
          stream: false,
          options: ollamaOptions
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
      const resolvedSampling = resolveOllamaChatSampling(character, options);
      const ollamaOptions = buildOllamaOptions(
        options?.repeat_penalty !== undefined || options?.repeatPenalty !== undefined
          ? { ...resolvedSampling, repeat_penalty: options.repeat_penalty, repeatPenalty: options.repeatPenalty }
          : resolvedSampling
      );

      const res = await this.fetchWithTimeout(`${config.OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: options?.modelOverride || config.OLLAMA_MODEL || 'qwen2.5:1.5b',
          prompt,
          stream: false,
          options: ollamaOptions,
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
