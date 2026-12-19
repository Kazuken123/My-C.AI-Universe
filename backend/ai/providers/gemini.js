import { createGeminiClient } from './gemini-client.js';
import { AIError } from '../errors.js';
import { config } from '../../config/index.js';
import { recordLlmMetadataOnActiveSpan } from '../../core/tracing.js';
import { responseAlternativesSchema } from '../prompt/responseAlternatives.js';
import {
  PERMISSIVE_SAFETY_SETTINGS,
  sanitizePromptForGemini,
  isGemini35Model,
  buildNormalizedTurns,
  buildSystemInstruction
} from '../ai-gateway.js';
import {
  clampSamplingParams,
  resolveSamplingProfile
} from '../sampling-profiles.js';

export { PERMISSIVE_SAFETY_SETTINGS, sanitizePromptForGemini, isGemini35Model };

/**
 * Determine model-family capabilities for Gemini sampling & thinkingConfig translation.
 * - Gemini 3.x (e.g., gemini-3.5-flash-lite, gemini-3.1-flash-lite): thinkingConfig.thinkingLevel
 * - Gemini 2.5 (e.g., gemini-2.5-flash): thinkingConfig.thinkingBudget
 * - Legacy / unknown models: omit thinkingConfig
 * Penalty support is independent of thinking mode. Keep it opt-in because
 * a rejected penalty field breaks generation across the entire fallback chain.
 */
export function getGeminiModelCapabilities(model) {
  const name = typeof model === 'string' ? model.trim().toLowerCase() : '';
  if (/^gemini-3(?:\.\d+)?(-|$)/.test(name)) {
    return {
      family: 'gemini-3',
      thinkingMode: 'level',
      supportsPenalties: false
    };
  }
  if (/^gemini-2\.5(-|$)/.test(name)) {
    return {
      family: 'gemini-2.5',
      thinkingMode: 'budget',
      supportsPenalties: false
    };
  }
  return {
    family: 'legacy',
    thinkingMode: 'none',
    supportsPenalties: false
  };
}

/**
 * Translate resolved sampling and thinking parameters into a @google/genai config object
 * for the active Gemini model family, omitting unsupported fields to prevent HTTP 400s.
 */
export function buildGeminiConfig(
  model,
  sampling = {},
  {
    systemInstruction,
    signal,
    timeout,
    schema,
    safetySettings = PERMISSIVE_SAFETY_SETTINGS
  } = {}
) {
  const capabilities = getGeminiModelCapabilities(model);
  const normalized = clampSamplingParams(sampling || {});
  const hasSchema = Boolean(schema);

  const cfg = {
    ...(systemInstruction ? { systemInstruction } : {}),
    ...(signal ? { abortSignal: signal } : {}),
    ...(typeof normalized.temperature === 'number' ? { temperature: normalized.temperature } : {}),
    ...(typeof normalized.topP === 'number' ? { topP: normalized.topP } : {}),
    ...(typeof normalized.topK === 'number' ? { topK: normalized.topK } : {}),
    ...(typeof normalized.maxOutputTokens === 'number' ? { maxOutputTokens: normalized.maxOutputTokens } : {}),
    ...(timeout ? { httpOptions: { timeout } } : {}),
    ...(hasSchema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
    safetySettings: safetySettings || PERMISSIVE_SAFETY_SETTINGS
  };

  if (capabilities.supportsPenalties && !hasSchema) {
    if (typeof normalized.presencePenalty === 'number' && normalized.presencePenalty !== 0) {
      cfg.presencePenalty = normalized.presencePenalty;
    }
    if (typeof normalized.frequencyPenalty === 'number' && normalized.frequencyPenalty !== 0) {
      cfg.frequencyPenalty = normalized.frequencyPenalty;
    }
  }

  if (capabilities.thinkingMode === 'level' && normalized.thinkingLevel !== undefined) {
    cfg.thinkingConfig = { thinkingLevel: normalized.thinkingLevel };
  } else if (capabilities.thinkingMode === 'budget' && typeof normalized.thinkingBudget === 'number') {
    cfg.thinkingConfig = { thinkingBudget: normalized.thinkingBudget };
  }

  return cfg;
}

function resolveGeminiChatSampling(character, options = {}) {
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
 * Slim Gemini ProviderPort adapter.
 * Enforces PERMISSIVE_SAFETY_SETTINGS (BLOCK_NONE) on all Gemini calls.
 */
export class GeminiPort {
  constructor({ clientFactory } = {}) {
    this.providerName = 'gemini';
    this._clientFactory = typeof clientFactory === 'function' ? clientFactory : null;
  }

  #getClient() {
    if (this._clientFactory) {
      return this._clientFactory(process.env);
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new AIError('GEMINI_API_KEY not configured', 500);
    }
    return createGeminiClient(process.env);
  }

  get modelName() {
    return process.env.GEMINI_MODEL || config.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  }

  get fallbackModelName() {
    return process.env.GEMINI_FALLBACK_MODEL || config.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite';
  }

  #getModelsToTry() {
    return [...new Set([this.modelName, this.fallbackModelName, 'gemini-2.5-flash'].filter(Boolean))];
  }

  #toGeminiContents(turns) {
    return turns.map(t => ({
      role: t.role,
      parts: [{ text: t.text }]
    }));
  }

  async generateRaw({
    model,
    prompt,
    contents,
    systemInstruction,
    schema,
    sampling,
    profile,
    samplingProfile,
    temperature,
    topP,
    topK,
    presencePenalty,
    frequencyPenalty,
    maxOutputTokens,
    reasoningLevel,
    thinkingLevel,
    thinkingBudget,
    thinkingConfig,
    isRegenerate = false,
    timeout,
    signal,
    requireComplete = false,
    safetySettings = PERMISSIVE_SAFETY_SETTINGS
  } = {}) {
    const ai = this.#getClient();
    const targetModel = model || this.modelName;
    const resolvedContents = contents || sanitizePromptForGemini(String(prompt || ''));
    const resolvedSystem = systemInstruction
      ? (typeof systemInstruction === 'string'
        ? { parts: [{ text: sanitizePromptForGemini(systemInstruction) }] }
        : systemInstruction)
      : undefined;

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
              maxOutputTokens,
              thinkingLevel,
              thinkingBudget,
              thinkingConfig
            }
          })
        : clampSamplingParams({
            temperature: temperature ?? 0.2,
            topP,
            topK,
            presencePenalty,
            frequencyPenalty,
            maxOutputTokens,
            thinkingLevel,
            thinkingBudget,
            thinkingConfig
          });

    const response = await ai.models.generateContent({
      model: targetModel,
      contents: resolvedContents,
      config: buildGeminiConfig(targetModel, resolvedSampling, {
        systemInstruction: resolvedSystem,
        signal,
        timeout,
        schema,
        safetySettings: safetySettings || PERMISSIVE_SAFETY_SETTINGS
      })
    });

    if (response.promptFeedback?.blockReason) {
      throw new AIError(`Gemini safety filter triggered: ${response.promptFeedback.blockReason}`, 400);
    }

    const candidate = response.candidates?.[0];
    recordLlmMetadataOnActiveSpan({
      provider: 'gemini',
      model: targetModel,
      promptTokens: response.usageMetadata?.promptTokenCount,
      completionTokens: response.usageMetadata?.candidatesTokenCount,
      totalTokens: response.usageMetadata?.totalTokenCount,
      finishReason: candidate?.finishReason
    });
    if (requireComplete && candidate?.finishReason !== 'STOP') {
      throw new AIError('Gemini response did not complete', 503);
    }
    if (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
      if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(candidate.finishReason)) {
        throw new AIError(`Gemini safety filter blocked response: ${candidate.finishReason}`, 400);
      }
    }

    const text = (response.text || candidate?.content?.parts?.[0]?.text || '').trim();
    if (!text) {
      throw new AIError('Empty response from Gemini', 503);
    }
    return text;
  }

  #resolveDeadlineAt(options = {}) {
    if (Number.isFinite(Number(options?.deadlineAt))) {
      return Number(options.deadlineAt);
    }
    if (Number.isFinite(Number(options?.deadlineMs)) && Number(options.deadlineMs) > 0) {
      return Date.now() + Math.floor(Number(options.deadlineMs));
    }
    return null;
  }

  #computeAttemptTimeout(baseTimeout, deadlineAt) {
    if (deadlineAt === null) return baseTimeout;
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) return 0;
    return Math.min(baseTimeout, remaining);
  }

  #abortableSleep(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    if (signal?.aborted) {
      return Promise.reject(signal.reason || new AIError('Gemini request deadline exceeded', 504));
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason || new AIError('Gemini request deadline exceeded', 504));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async generateChat(character, userMsg, memory = null, options = {}) {
    const ai = this.#getClient();
    const modelsToTry = options.modelOverride ? [options.modelOverride] : this.#getModelsToTry();
    const contents = this.#toGeminiContents(
      buildNormalizedTurns({ character, userMsg, memory, options: { ...options, provider: 'gemini' } })
    );
    const resolvedSampling = resolveGeminiChatSampling(character, options);
    const deadlineAt = this.#resolveDeadlineAt(options);
    const baseTimeout = options.timeout || config.AI_TIMEOUT || 30000;
    const labSchema = options.labAlternatives ? responseAlternativesSchema(options) : null;
    let lastError = null;

    modelLoop: for (let i = 0; i < modelsToTry.length; i++) {
      if (options.signal?.aborted) {
        throw options.signal.reason || new AIError('Gemini request deadline exceeded', 504);
      }
      if (deadlineAt !== null && deadlineAt - Date.now() <= (i === 0 ? 0 : 300)) {
        break;
      }
      const currentModel = modelsToTry[i];
      const systemPrompt = buildSystemInstruction(character, {
        ...options,
        userMsg,
        memory,
        provider: 'gemini',
        model: currentModel
      });
      const requestConfig = buildGeminiConfig(currentModel, resolvedSampling, {
        systemInstruction: systemPrompt,
        signal: options.signal,
        timeout: baseTimeout,
        schema: labSchema,
        safetySettings: PERMISSIVE_SAFETY_SETTINGS
      });
      let attempt = 0;
      const maxRetries = 1;

      while (attempt <= maxRetries) {
        if (options.signal?.aborted) {
          throw options.signal.reason || new AIError('Gemini request deadline exceeded', 504);
        }
        const attemptTimeout = this.#computeAttemptTimeout(baseTimeout, deadlineAt);
        if (deadlineAt !== null && attemptTimeout <= 0) {
          throw options.signal?.reason || new AIError('Gemini request deadline exceeded', 504);
        }

        try {
          const response = await ai.models.generateContent({
            model: currentModel,
            contents,
            config: {
              ...requestConfig,
              httpOptions: { ...(requestConfig.httpOptions || {}), timeout: attemptTimeout }
            }
          });

          if (response.promptFeedback?.blockReason) {
            throw new AIError(`Gemini safety filter triggered: ${response.promptFeedback.blockReason}`, 400);
          }

          const candidate = response.candidates?.[0];
          recordLlmMetadataOnActiveSpan({
            provider: 'gemini',
            model: currentModel,
            promptTokens: response.usageMetadata?.promptTokenCount,
            completionTokens: response.usageMetadata?.candidatesTokenCount,
            totalTokens: response.usageMetadata?.totalTokenCount,
            finishReason: candidate?.finishReason
          });
          if (options.requireComplete && candidate?.finishReason !== 'STOP') {
            throw new AIError('Character response did not complete', 503);
          }
          if (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
            if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(candidate.finishReason)) {
              throw new AIError(`Gemini safety filter blocked response: ${candidate.finishReason}`, 400);
            }
          }

          const text = response.text?.trim();
          if (!text) {
            throw new AIError('Empty response from Gemini', 503);
          }

          return text;
        } catch (error) {
          if (options.signal?.aborted) throw options.signal.reason || error;
          lastError = error;

          const isFatalError =
            error.message?.includes('MALFORMED_RESPONSE') ||
            error.message?.includes('DEADLINE_EXCEEDED') ||
            error.message?.includes('504') ||
            error.message?.toLowerCase().includes('timeout');

          if (isFatalError) break;

          const isTransientError =
            error.status === 429 ||
            error.status === 503 ||
            error.message?.includes('RESOURCE_EXHAUSTED');

          if (isTransientError && attempt < maxRetries) {
            const rem = deadlineAt !== null ? deadlineAt - Date.now() : Infinity;
            const backoffMs = deadlineAt !== null ? Math.min(800, Math.max(0, rem - 350)) : 800;
            if (rem > 400 && backoffMs > 0) {
              attempt++;
              await this.#abortableSleep(backoffMs, options.signal);
              continue;
            }
          }

          const isAuthError =
            error.message?.includes('API_KEY_INVALID') ||
            error.message?.includes('API key not valid') ||
            error.status === 401 ||
            error.status === 403;
          const isSafetyError = error.status === 400 && error.message?.includes('safety filter');

          if (isAuthError || isSafetyError) {
            break modelLoop;
          }

          if (i < modelsToTry.length - 1 && (deadlineAt === null || deadlineAt - Date.now() > 300)) {
            console.warn(`[GEMINI PORT] Model '${currentModel}' failed (${error.status || 'ERR'}). Falling back to '${modelsToTry[i + 1]}'...`);
          }
          break;
        }
      }
    }

    if (deadlineAt !== null && deadlineAt - Date.now() <= 0 && !lastError) {
      throw new AIError('Gemini request deadline exceeded', 504);
    }
    if (lastError instanceof AIError) {
      throw lastError;
    }
    if (lastError?.message?.includes('quota') || lastError?.message?.includes('rate limit') || lastError?.message?.includes('RESOURCE_EXHAUSTED') || lastError?.status === 429) {
      throw new AIError('Gemini quota exceeded', 429, lastError);
    }
    if (lastError?.message?.includes('API_KEY') || lastError?.message?.includes('API key not valid') || lastError?.status === 401) {
      throw new AIError('Invalid Gemini API key', 401, lastError);
    }
    if (lastError?.status === 403) {
      throw new AIError('Gemini access forbidden', 403, lastError);
    }

    throw new AIError(lastError?.message || 'Gemini service temporarily unavailable', 503, lastError);
  }

  async *generateChatStream(character, userMsg, memory = null, options = {}) {
    const ai = this.#getClient();
    const contents = this.#toGeminiContents(
      buildNormalizedTurns({ character, userMsg, memory, options: { ...options, provider: 'gemini' } })
    );
    const modelsToTry = options.modelOverride ? [options.modelOverride] : this.#getModelsToTry();
    const resolvedSampling = resolveGeminiChatSampling(character, options);
    const isStory = Boolean(options.storyMode || options.mode === 'story');
    const streamTimeout = options.timeout || (isStory ? (config.AI_TIMEOUT || 30000) : (config.GEMINI_STREAM_TIMEOUT || 18000));
    const deadlineAt = this.#resolveDeadlineAt(options);
    let lastError = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      if (options.signal?.aborted) {
        throw options.signal.reason || new AIError('Gemini stream deadline exceeded', 504);
      }
      if (deadlineAt !== null && deadlineAt - Date.now() <= (i === 0 ? 0 : 300)) {
        break;
      }

      const currentModel = modelsToTry[i];
      const systemPrompt = buildSystemInstruction(character, {
        ...options,
        userMsg,
        memory,
        provider: 'gemini',
        model: currentModel
      });
      const requestConfig = buildGeminiConfig(currentModel, resolvedSampling, {
        systemInstruction: systemPrompt,
        signal: options.signal,
        timeout: streamTimeout,
        safetySettings: PERMISSIVE_SAFETY_SETTINGS
      });
      let attempt = 0;
      const maxRetries = 1;
      let hasYielded = false;
      let stopModelFallback = false;

      while (attempt <= maxRetries) {
        if (options.signal?.aborted) {
          throw options.signal.reason || new AIError('Gemini stream deadline exceeded', 504);
        }
        const attemptTimeout = this.#computeAttemptTimeout(streamTimeout, deadlineAt);
        if (deadlineAt !== null && attemptTimeout <= 0) {
          throw options.signal?.reason || new AIError('Gemini stream deadline exceeded', 504);
        }

        const startedAt = Date.now();
        try {
          const stream = await ai.models.generateContentStream({
            model: currentModel,
            contents,
            config: {
              ...requestConfig,
              httpOptions: { ...(requestConfig.httpOptions || {}), timeout: attemptTimeout }
            }
          });

          let finished = false;
          let lastFinishReason = null;
          let lastUsage = null;
          for await (const chunk of stream) {
            if (options.signal?.aborted) {
              throw options.signal.reason || new AIError('Gemini stream deadline exceeded', 504);
            }
            if (chunk.usageMetadata) {
              lastUsage = chunk.usageMetadata;
            }
            const reason = chunk.candidates?.[0]?.finishReason;
            if (reason) {
              lastFinishReason = reason;
              if (options.requireComplete && reason !== 'STOP') throw new AIError('Character response did not complete', 503);
              finished = reason === 'STOP';
            }
            const text = chunk.text;
            if (text) {
              hasYielded = true;
              yield text;
            }
          }
          recordLlmMetadataOnActiveSpan({
            provider: 'gemini',
            model: currentModel,
            promptTokens: lastUsage?.promptTokenCount,
            completionTokens: lastUsage?.candidatesTokenCount,
            totalTokens: lastUsage?.totalTokenCount,
            finishReason: lastFinishReason
          });
          if (!hasYielded && lastFinishReason && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(lastFinishReason)) {
            throw new AIError(`Gemini safety filter blocked response: ${lastFinishReason}`, 400);
          }
          if (options.requireComplete && !finished) throw new AIError('Stream ended without a completion marker', 503);
          return;
        } catch (err) {
          if (options.signal?.aborted) throw options.signal.reason || err;
          lastError = err;

          if (hasYielded) {
            throw new AIError(err.message || 'Stream interrupted mid-generation', 503, err);
          }

          const isFatalStreamError =
            err.message?.includes('MALFORMED_RESPONSE') ||
            err.message?.includes('DEADLINE_EXCEEDED') ||
            err.message?.includes('504') ||
            err.message?.toLowerCase().includes('timeout') ||
            err.message?.includes('Stream ended without a completion marker') ||
            err.message?.includes('did not complete');

          if (isFatalStreamError) break;

          const isTransientError =
            err.status === 429 ||
            err.status === 503 ||
            err.message?.includes('RESOURCE_EXHAUSTED');

          const isAuthOrSafetyError =
            err.status === 401 ||
            err.status === 403 ||
            (err.status === 400 && err.message?.includes('safety filter'));

          if (isAuthOrSafetyError) {
            stopModelFallback = true;
            break;
          }

          if (isTransientError && attempt < maxRetries && Date.now() - startedAt < 5000) {
            const rem = deadlineAt !== null ? deadlineAt - Date.now() : Infinity;
            const backoffMs = deadlineAt !== null ? Math.min(800, Math.max(0, rem - 350)) : 800;
            if (rem > 400 && backoffMs > 0) {
              attempt++;
              await this.#abortableSleep(backoffMs, options.signal);
              continue;
            }
          }
          break;
        }
      }
      if (stopModelFallback) break;
    }

    if (deadlineAt !== null && deadlineAt - Date.now() <= 0 && !lastError) {
      throw new AIError('Gemini stream deadline exceeded', 504);
    }
    if (lastError) {
      if (lastError instanceof AIError) throw lastError;
      if (lastError?.message?.includes('quota') || lastError?.message?.includes('rate limit') || lastError?.message?.includes('RESOURCE_EXHAUSTED') || lastError?.status === 429) {
        throw new AIError('Gemini quota exceeded', 429, lastError);
      }
      if (lastError?.message?.includes('API_KEY') || lastError?.status === 401) {
        throw new AIError('Invalid Gemini API key', 401, lastError);
      }
      if (lastError?.status === 403) {
        throw new AIError('Gemini access forbidden', 403, lastError);
      }
      throw new AIError(lastError.message || 'Gemini streaming failed', 503, lastError);
    }
  }

  async generateReply(character, userMsg, memory = null, options = {}) {
    return this.generateChat(character, userMsg, memory, options);
  }

  async *generateReplyStream(character, userMsg, memory = null, options = {}) {
    yield* this.generateChatStream(character, userMsg, memory, options);
  }

  async generateCharacterProfile(concept) {
    const ai = this.#getClient();
    const prompt = `You are an expert anime, gaming, and fiction character architect.
Create a rich, immersive roleplay character profile based on the following concept:
"${concept}"

CRITICAL LINGUISTIC & COGNITIVE ANALYSIS:
1. Judge and determine their cognitive & psychological profile (Jungian cognitive functions, e.g. Te-Fi tsundere, Ne-Ti playful jester, Se-Ti kinetic brawler, Ni-Te quiet schemer, Fe-Ni charismatic guide).
2. Formulate their exact Speaking Style & Pacing Rules:
   - Cognitive speech style and cadence (staccato vs drawl vs blunt vs formal)
   - Punctuation pacing rules: define when to use '...' (hesitation/silence), '—' (cut-offs/flustered), '?!' (outrage/indignation), and '~' (playful drawl)
   - Signature laugh and vocal tics (e.g., 'Ehehe~...', 'Fufu~', 'Tch', 'Heh.', 'Hahaha!')
   - Conflict defense: how they react when accused vs how they react when praised/loved
3. Craft an Action-Grounded Greeting: opening scene with *italic action* anchored to a physical prop, chore, or situational excuse rather than standing in a void, followed by Character Name: "Dialogue".
4. Provide 2-3 Authentic Example Dialogues in Light-Novel format (*Action* on line 1, Character: "Dialogue" on line 2) demonstrating calibrated punctuation pacing ('...', '—', '?!', '~').

Return STRICT JSON with the following keys:
{
  "name": "Character's full name",
  "tagline": "Short catchy subtitle (under 70 characters)",
  "greeting": "Opening roleplay scene with prop/excuse grounding in light-novel format",
  "personality": "Detailed personality traits, temperament, flaws, motivations, and cognitive archetype",
  "appearance": "Detailed physical appearance, clothing, and signature visual traits",
  "abilities": "Skills, powers, talents, or expertise",
  "background": "Compelling backstory and origin",
  "speaking_style": "Detailed speaking guide with cognitive profile, punctuation pacing ('...', '—', '?!', '~'), signature laugh, and conflict defense",
  "example_dialogues": "2-3 sample exchanges in light-novel format demonstrating calibrated pacing",
  "initial_memory": "3-5 core facts or memories this character always remembers",
  "categories": ["Roleplay", "Original"]
}`;

    const modelsToTry = this.#getModelsToTry();
    let lastError = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      const currentModel = modelsToTry[i];
      try {
        const response = await ai.models.generateContent({
          model: currentModel,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            safetySettings: PERMISSIVE_SAFETY_SETTINGS
          }
        });

        const rawText = (response.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        return JSON.parse(rawText);
      } catch (error) {
        lastError = error;
        const isRateLimitOrQuota =
          error.message?.includes('quota') ||
          error.message?.includes('rate limit') ||
          error.message?.includes('RESOURCE_EXHAUSTED') ||
          error.status === 429;

        if (isRateLimitOrQuota && i < modelsToTry.length - 1) {
          continue;
        }
        throw error;
      }
    }

    throw lastError;
  }
}

export const GeminiProvider = GeminiPort;
export const geminiProvider = new GeminiPort();

export async function generateCharacterFromConcept(concept) {
  return geminiProvider.generateCharacterProfile(concept);
}
