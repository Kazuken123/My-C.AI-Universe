import { config } from '../config/index.js';
import { AIError, ServiceUnavailableError } from '../core/errors.js';
import {
  ALLOWED_PROVIDERS,
  enforceProviderAccess,
  normalizeProvider,
  resolveStoredProvider,
  isKanaArima,
  hasValidModalEndpoint,
  resolveProviderForCharacter
} from '../core/provider-policy.js';
import {
  generateCharacterPrompt,
  generateConversationHistory,
  buildRecencyStageNote,
  buildVariationNote
} from './prompt/characterPrompt.js';
import { compileStorySystemPrompt, buildStoryDepth0Anchor } from './prompt/ensemble-prompt.js';
import { findBalancedJsonEnd, stripStateTags } from '../services/relationship.service.js';
import { buildResponseAlternativesNote } from './prompt/responseAlternatives.js';
import {
  withSpan,
  withAsyncGeneratorSpan,
  captureActiveContext,
  runWithCapturedContext,
  OpenInferenceSpanKind,
  SemanticConventions
} from '../core/tracing.js';

export {
  ALLOWED_PROVIDERS,
  enforceProviderAccess,
  normalizeProvider,
  resolveStoredProvider,
  isKanaArima,
  hasValidModalEndpoint,
  resolveProviderForCharacter
};

export const PERMISSIVE_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' }
];

export function sanitizePromptForGemini(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(/\bchild\s+prodigy\b/gi, 'young prodigy')
    .replace(/\bchild\s+actress\b/gi, 'young actress')
    .replace(/\bchild\s+actor\b/gi, 'young actor')
    .replace(/\bchild\s+star\b/gi, 'young star');
}

export function isGemini35Model(model) {
  return typeof model === 'string' && /^gemini-3\.5(-|$)/.test(model);
}

export function stripThoughtAndRelTags(content) {
  if (typeof content !== 'string') return '';
  return stripStateTags(content);
}

export const stripThoughtAndStateTags = stripThoughtAndRelTags;

export function resolveModel({ provider = 'gemini', task = 'chat', modelOverride } = {}) {
  if (modelOverride && typeof modelOverride === 'string') {
    return modelOverride;
  }
  if (provider === 'colab_glm') {
    return process.env.GLM_MODEL || config.GLM_MODEL || 'glm-5.3-flash-uncensored-3.05bpw';
  }
  if (provider === 'modal_gemma') {
    return process.env.MODAL_MODEL || 'gemma-4-thinking';
  }
  if (provider === 'ollama') {
    return config.OLLAMA_MODEL || 'qwen2.5:1.5b';
  }
  if (task === 'appraisal') {
    return config.GEMINI_APPRAISAL_MODEL || 'gemini-3.1-flash-lite';
  }
  if (task === 'translation') {
    return config.GEMINI_TRANSLATION_MODEL || 'gemini-3.1-flash-lite';
  }
  return process.env.GEMINI_MODEL || config.GEMINI_MODEL || 'gemini-3.5-flash-lite';
}

export function defaultTimeoutFor(provider, opts = {}) {
  if (typeof opts?.timeout === 'number' && opts.timeout > 0) {
    return opts.timeout;
  }
  if (provider === 'colab_glm') {
    return config.GLM_TIMEOUT || 120000;
  }
  if (provider === 'modal_gemma') {
    return config.MODAL_TIMEOUT || 120000;
  }
  return config.AI_TIMEOUT || 30000;
}

function isStoryModeRequest(character, options = {}) {
  return Boolean(
    options?.storyMode ||
    options?.story ||
    options?.mode === 'story' ||
    character?.mode === 'story'
  );
}

/**
 * Single canonical turn-normalization pipeline for multi-turn chat providers (Gemini & ModalGemma).
 * Strips historical <thought>/<subtext>/[[REL_STATE:...]]/[[STORY_STATE:...]], merges consecutive same-role turns,
 * ensures an opening 'user' turn, and attaches recency/variation/response-alternatives notes (or Story Depth-0 anchor).
 */
export function buildNormalizedTurns({ character = {}, userMsg = '', memory = null, options = {} } = {}) {
  const safeOptions = options || {};
  const isStory = isStoryModeRequest(character, safeOptions);
  const sanitize = safeOptions.provider === 'gemini' ? sanitizePromptForGemini : (t) => t;
  const rawTurns = [];

  if (Array.isArray(memory) && memory.length > 0) {
    for (const msg of memory) {
      if (!msg || !msg.content || !msg.content.trim()) continue;
      const role = msg.role === 'user' ? 'user' : 'model';
      const rawContent = role === 'model' ? stripThoughtAndRelTags(msg.content) : msg.content.trim();
      const cleanText = sanitize(rawContent.trim());
      if (cleanText) {
        rawTurns.push({ role, text: cleanText });
      }
    }
  }

  const trimmedUserMsg = userMsg ? String(userMsg).trim() : '';
  if (trimmedUserMsg) {
    rawTurns.push({ role: 'user', text: sanitize(trimmedUserMsg) });
  } else if (isStory && (safeOptions.autoPlay || safeOptions.storyAutoPlay || safeOptions.fallbackContinuationPrompt) && (rawTurns.length === 0 || rawTurns[rawTurns.length - 1].role !== 'user')) {
    rawTurns.push({ role: 'user', text: '*[Auto-Play: Advance the scene naturally based on active cast agendas and director beat.]*' });
  } else if (!isStory && safeOptions.fallbackContinuationPrompt && (rawTurns.length === 0 || rawTurns[rawTurns.length - 1].role !== 'user')) {
    rawTurns.push({ role: 'user', text: `*Continues the scene naturally as ${character?.name || 'character'}*` });
  }

  const mergedTurns = [];
  for (const turn of rawTurns) {
    const prev = mergedTurns[mergedTurns.length - 1];
    if (prev && prev.role === turn.role) {
      prev.text = `${prev.text}\n\n${turn.text}`;
    } else {
      mergedTurns.push({ role: turn.role, text: turn.text });
    }
  }

  if (mergedTurns.length > 0 && mergedTurns[0].role === 'model') {
    mergedTurns.unshift({
      role: 'user',
      text: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '[Scene Start]')
    });
  }

  if (mergedTurns.length > 0) {
    let stageNote;
    if (isStory) {
      const storyObj = safeOptions.story || character;
      const storyStateObj = safeOptions.storyState || safeOptions.session?.narrativeState?.story || {};
      const sessionObj = safeOptions.session || { storyConfig: safeOptions.storyConfig || {} };
      const storyAnchor = safeOptions.storyDepth0Anchor || buildStoryDepth0Anchor(
        storyObj,
        storyStateObj,
        safeOptions.directorBeat || null,
        safeOptions.slashCommand || null,
        sessionObj
      );
      stageNote = [storyAnchor, safeOptions.labAlternatives ? buildResponseAlternativesNote(safeOptions) : '']
        .filter(Boolean)
        .join('\n');
    } else {
      const targetName = safeOptions.persona?.name || 'User';
      stageNote = [
        safeOptions.relationship && safeOptions.labPromptVersion !== 'character-v1'
          ? buildRecencyStageNote(safeOptions.relationship, character, targetName, safeOptions.appraisalManaged)
          : '',
        buildVariationNote(memory, character?.name),
        buildResponseAlternativesNote(safeOptions)
      ].filter(Boolean).join('\n');
    }

    if (stageNote) {
      const noteText = sanitize(stageNote);
      const lastTurn = mergedTurns[mergedTurns.length - 1];
      if (lastTurn.role === 'user') {
        lastTurn.text = `${lastTurn.text}\n\n${noteText}`;
      } else {
        mergedTurns.push({ role: 'user', text: noteText });
      }
    }
  }

  return mergedTurns;
}

/**
 * Compile system instruction with model- and provider-specific invariants:
 * - omitThoughtTag: true for gemini-3.5-* models
 * - skipExemplars: true for modal_gemma
 */
export function buildSystemInstruction(character, options = {}) {
  const safeOptions = options || {};
  const provider = safeOptions.provider || 'gemini';
  const model = safeOptions.model;
  const isStory = isStoryModeRequest(character, safeOptions);

  let compiled;
  if (isStory) {
    const storyObj = safeOptions.story || character || {};
    const sessionObj = safeOptions.session || {
      storyConfig: safeOptions.storyConfig || {},
      narrativeState: { story: safeOptions.storyState || {} }
    };
    compiled = compileStorySystemPrompt(storyObj, sessionObj, {
      ...safeOptions,
      omitThoughtTag: safeOptions.omitThoughtTag ?? isGemini35Model(model)
    });
  } else {
    compiled = generateCharacterPrompt(character, {
      ...safeOptions,
      omitThoughtTag: safeOptions.omitThoughtTag ?? isGemini35Model(model),
      skipExemplars: safeOptions.skipExemplars ?? (provider === 'modal_gemma')
    });
  }

  return provider === 'gemini' ? sanitizePromptForGemini(compiled) : compiled;
}

export function buildFullPrompt(character, userMsg, memory = null, options = {}) {
  const safeOptions = options || {};
  const isStory = isStoryModeRequest(character, safeOptions);
  const charName = character?.name || 'Character';
  const userName = safeOptions.persona?.name || 'User';
  const systemPrompt = buildSystemInstruction(character, { ...safeOptions, userMsg, memory });

  if (isStory) {
    const storyHistory = (Array.isArray(memory) ? memory : [])
      .map(msg => {
        if (!msg || !msg.content) return '';
        if (msg.role === 'user') return `${userName}: ${msg.content}`;
        return stripThoughtAndRelTags(msg.content);
      })
      .filter(Boolean)
      .join('\n');

    const storyObj = safeOptions.story || character;
    const storyStateObj = safeOptions.storyState || safeOptions.session?.narrativeState?.story || {};
    const sessionObj = safeOptions.session || { storyConfig: safeOptions.storyConfig || {} };
    const storyAnchor = safeOptions.storyDepth0Anchor || buildStoryDepth0Anchor(
      storyObj,
      storyStateObj,
      safeOptions.directorBeat || null,
      safeOptions.slashCommand || null,
      sessionObj
    );
    const trimmedUserMsg = userMsg ? String(userMsg).trim() : '';

    return [
      systemPrompt,
      storyHistory,
      trimmedUserMsg ? `${userName}: ${trimmedUserMsg}` : '',
      storyAnchor,
      'Narrator / Cast:'
    ].filter(Boolean).join('\n\n');
  }

  const conversationHistory = generateConversationHistory(memory, charName, userName);
  const variationNote = buildVariationNote(memory, charName);
  const approachNote = buildResponseAlternativesNote(safeOptions);

  return `${systemPrompt}\n\n${conversationHistory}${userName}: ${userMsg}\n\n${variationNote ? variationNote + '\n\n' : ''}${approachNote ? approachNote + '\n\n' : ''}${charName}:`;
}

export const normalizeProviderName = normalizeProvider;
export const resolveStoredProviderName = resolveStoredProvider;

export async function withRequestDeadline(operation, timeoutMs) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('AI request timed out');
          error.code = 'AI_TIMEOUT';
          controller.abort(error);
          reject(error);
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function labFailure(error, stage) {
  const timeout = error?.code === 'AI_TIMEOUT' || error?.status === 504 || error?.cause?.status === 504 ||
    /timed?\s*out|timeout|deadline|abort/i.test(`${error?.message || ''} ${error?.cause?.message || ''}`);
  const invalid = /invalid|incomplete|missing|empty|paragraph|narration|json|reply too long/i.test(String(error?.message || ''));
  return { stage, code: timeout ? 'timeout' : invalid ? 'invalid_response' : 'unavailable', at: new Date().toISOString() };
}

export async function fetchWithTimeout(url, fetchOptions = {}, timeoutMs = config.AI_TIMEOUT || 30000) {
  const opts = fetchOptions || {};
  const controller = new AbortController();
  const timeout = opts.timeout || timeoutMs;
  const timeoutId = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeout);

  let combinedSignal = controller.signal;
  let removeCallerListener = null;

  if (opts.signal) {
    if (opts.signal.aborted) {
      controller.abort(opts.signal.reason);
    } else if (typeof AbortSignal.any === 'function') {
      combinedSignal = AbortSignal.any([controller.signal, opts.signal]);
    } else {
      const onCallerAbort = () => controller.abort(opts.signal.reason);
      opts.signal.addEventListener('abort', onCallerAbort, { once: true });
      removeCallerListener = () => opts.signal.removeEventListener('abort', onCallerAbort);
    }
  }

  try {
    const { signal: _s, timeout: _t, ...restOpts } = opts;
    return await fetch(url, {
      ...restOpts,
      signal: combinedSignal
    });
  } finally {
    clearTimeout(timeoutId);
    if (removeCallerListener) removeCallerListener();
  }
}

function createDeadlineError(message = 'AI request deadline exceeded') {
  const err = new AIError(message, 504);
  err.code = 'AI_TIMEOUT';
  return err;
}

function linkAbortSignal(callerSignal = null, deadlineMs = 0, timeoutMessage = 'AI request deadline exceeded') {
  const controller = new AbortController();
  const hasDeadline = Number.isFinite(Number(deadlineMs)) && Number(deadlineMs) > 0;
  const deadlineAt = hasDeadline ? Date.now() + Math.floor(Number(deadlineMs)) : null;

  let onCallerAbort = null;
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason || createDeadlineError(timeoutMessage));
    } else {
      onCallerAbort = () => {
        if (!controller.signal.aborted) {
          controller.abort(callerSignal.reason || createDeadlineError(timeoutMessage));
        }
      };
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  let timer = null;
  if (hasDeadline && !controller.signal.aborted) {
    timer = setTimeout(() => {
      if (!controller.signal.aborted) {
        controller.abort(createDeadlineError(timeoutMessage));
      }
    }, Math.floor(Number(deadlineMs)));
    timer.unref?.();
  }

  const cleanup = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (callerSignal && onCallerAbort) {
      callerSignal.removeEventListener('abort', onCallerAbort);
      onCallerAbort = null;
    }
  };

  return { controller, signal: controller.signal, deadlineAt, cleanup };
}

function nextWithAbort(iterator, signal) {
  if (!signal) return iterator.next();
  if (signal.aborted) {
    return Promise.reject(signal.reason || createDeadlineError('AI stream deadline exceeded'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason || createDeadlineError('AI stream deadline exceeded'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(iterator.next()).then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function invokeChat(port, character, userMsg, memory, options) {
  if (typeof port.generateChat === 'function') {
    return port.generateChat(character, userMsg, memory, options);
  }
  if (typeof port.generateReply === 'function') {
    return port.generateReply(character, userMsg, memory, options);
  }
  throw new AIError('Provider port does not implement generateChat', 500);
}

function invokeChatStream(port, character, userMsg, memory, options) {
  if (typeof port.generateChatStream === 'function') {
    return port.generateChatStream(character, userMsg, memory, options);
  }
  if (typeof port.generateReplyStream === 'function') {
    return port.generateReplyStream(character, userMsg, memory, options);
  }
  return null;
}

/**
 * Unified AI Gateway for provider routing, prompt/turn normalization,
 * failover-safe streaming, and structured/text generation.
 */
export class AIGateway {
  constructor({ ports = {}, maxConcurrency, maxQueueSize, defaultDeadlineMs } = {}) {
    this.providers = new Map(Object.entries(ports));
    this.requestQueue = [];
    this.isProcessing = false;
    this.activeCount = 0;

    const envConcurrency = Number(process.env.AI_MAX_CONCURRENCY);
    const rawConcurrency = maxConcurrency ?? (Number.isFinite(envConcurrency) ? envConcurrency : 16);
    this.maxConcurrency = Math.max(1, Math.floor(Number(rawConcurrency) || 16));

    const envQueueSize = Number(process.env.AI_MAX_QUEUE_SIZE);
    const rawQueueSize = maxQueueSize ?? (Number.isFinite(envQueueSize) ? envQueueSize : 200);
    this.maxQueueSize = Math.max(0, Math.floor(Number(rawQueueSize)));

    const envDeadline = Number(process.env.AI_REQUEST_DEADLINE_MS);
    const rawDeadline = defaultDeadlineMs ?? (Number.isFinite(envDeadline) ? envDeadline : 45000);
    this.defaultDeadlineMs = Math.max(0, Math.floor(Number(rawDeadline)));
  }

  registerProvider(name, providerInstance) {
    this.providers.set(String(name).toLowerCase(), providerInstance);
  }

  #fallbackProviderFor(preferredName) {
    if (preferredName === 'modal_gemma' || preferredName === 'colab_glm') return 'gemini';
    return preferredName === 'ollama' ? 'gemini' : 'ollama';
  }

  async chat(character, userMsg, memory = null, options = {}) {
    const allowed = this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS;
    const resolvedProvider = resolveProviderForCharacter(character, options?.provider, allowed);
    const normalizedProvider = normalizeProvider(resolvedProvider, allowed);
    const safeOptions = { ...options, provider: normalizedProvider };
    const resolvedModel = resolveModel({
      provider: normalizedProvider,
      task: 'chat',
      modelOverride: safeOptions.modelOverride
    });

    if (safeOptions.signal?.aborted) {
      throw safeOptions.signal.reason || createDeadlineError('AI request deadline exceeded');
    }

    if (this.activeCount >= this.maxConcurrency && this.requestQueue.length >= this.maxQueueSize) {
      throw new ServiceUnavailableError('AI gateway overloaded; please retry shortly');
    }

    const rawDeadline = options?.deadlineMs ?? this.defaultDeadlineMs;
    const deadlineMs = Number.isFinite(Number(rawDeadline)) ? Math.max(0, Number(rawDeadline)) : this.defaultDeadlineMs;
    const effectiveDeadlineAt = Number.isFinite(Number(options?.deadlineAt))
      ? Number(options.deadlineAt)
      : (deadlineMs > 0 ? Date.now() + deadlineMs : null);
    const effectiveBudgetMs = effectiveDeadlineAt ? Math.max(1, effectiveDeadlineAt - Date.now()) : deadlineMs;

    return await withSpan(
      'llm.chat',
      {
        kind: OpenInferenceSpanKind.LLM,
        attributes: {
          [SemanticConventions.LLM_PROVIDER]: normalizedProvider,
          [SemanticConventions.LLM_MODEL_NAME]: resolvedModel,
          'llm.streaming': false,
          'turn.mode': isStoryModeRequest(character, safeOptions) ? 'story' : 'chat'
        }
      },
      async (llmSpan) => {
        const otelContext = captureActiveContext();
        const reply = await new Promise((resolve, reject) => {
          const linked = linkAbortSignal(safeOptions.signal || null, effectiveBudgetMs, 'AI request deadline exceeded');
          const boundedTimeout = effectiveBudgetMs > 0
            ? Math.min(safeOptions.timeout || effectiveBudgetMs, effectiveBudgetMs)
            : safeOptions.timeout;

          const job = {
            character,
            userMsg,
            memory,
            options: {
              ...safeOptions,
              signal: linked.signal,
              ...(effectiveDeadlineAt ? { deadlineAt: effectiveDeadlineAt, deadlineMs: effectiveBudgetMs } : {}),
              ...(boundedTimeout ? { timeout: boundedTimeout } : {})
            },
            otelContext,
            llmSpan,
            settled: false,
            resolve: (value) => {
              if (job.settled) return;
              job.settled = true;
              linked.cleanup();
              resolve(value);
            },
            reject: (err) => {
              if (job.settled) return;
              job.settled = true;
              linked.cleanup();
              reject(err);
            }
          };

          const onAbort = () => {
            if (job.settled) return;
            const idx = this.requestQueue.indexOf(job);
            if (idx !== -1) this.requestQueue.splice(idx, 1);
            this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
            const reason = linked.signal.reason;
            job.reject(reason instanceof Error ? reason : createDeadlineError('AI request deadline exceeded'));
          };

          if (linked.signal.aborted) {
            onAbort();
            return;
          }
          linked.signal.addEventListener('abort', onAbort, { once: true });

          this.requestQueue.push(job);
          this.#pumpQueue();
        });
        llmSpan.setAttribute('llm.output_chars', typeof reply === 'string' ? reply.length : 0);
        return reply;
      }
    );
  }

  async *chatStream(character, userMsg, memory = null, options = {}) {
    const allowed = this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS;
    const preferredName = resolveProviderForCharacter(character, options?.provider, allowed);
    const safeOptions = { ...options, provider: preferredName };

    const rawDeadline = options?.deadlineMs;
    const hasExplicitDeadline = Number.isFinite(Number(rawDeadline)) && Number(rawDeadline) > 0;
    const effectiveDeadlineAt = Number.isFinite(Number(options?.deadlineAt))
      ? Number(options.deadlineAt)
      : (hasExplicitDeadline ? Date.now() + Math.floor(Number(rawDeadline)) : null);
    const remainingBudgetMs = effectiveDeadlineAt ? Math.max(0, effectiveDeadlineAt - Date.now()) : 0;

    if (safeOptions.signal?.aborted || (effectiveDeadlineAt !== null && remainingBudgetMs <= 0)) {
      throw safeOptions.signal?.reason || createDeadlineError('AI stream deadline exceeded');
    }

    const linked = (safeOptions.signal || effectiveDeadlineAt !== null)
      ? linkAbortSignal(safeOptions.signal || null, remainingBudgetMs, 'AI stream deadline exceeded')
      : null;
    const activeSignal = linked?.signal || null;

    const buildAttemptOptions = () => {
      const rem = effectiveDeadlineAt ? Math.max(1, effectiveDeadlineAt - Date.now()) : undefined;
      return {
        ...safeOptions,
        ...(activeSignal ? { signal: activeSignal } : {}),
        ...(effectiveDeadlineAt ? { deadlineAt: effectiveDeadlineAt, deadlineMs: rem } : {}),
        ...(rem ? { timeout: Math.min(safeOptions.timeout || rem, rem) } : {})
      };
    };

    const primaryProvider = this.providers.get(preferredName);
    const fallbackName = this.#fallbackProviderFor(preferredName);
    const fallbackProvider = this.providers.get(fallbackName);
    const resolvedModel = resolveModel({
      provider: preferredName,
      task: 'chat',
      modelOverride: safeOptions.modelOverride
    });
    const self = this;

    try {
      yield* withAsyncGeneratorSpan(
        'llm.chat_stream',
        {
          kind: OpenInferenceSpanKind.LLM,
          attributes: {
            [SemanticConventions.LLM_PROVIDER]: preferredName,
            [SemanticConventions.LLM_MODEL_NAME]: resolvedModel,
            'llm.streaming': true,
            'turn.mode': isStoryModeRequest(character, safeOptions) ? 'story' : 'chat'
          }
        },
        async function* (llmSpan) {
          const streamOptions = buildAttemptOptions();
          const primaryStream = primaryProvider ? invokeChatStream(primaryProvider, character, userMsg, memory, streamOptions) : null;
          if (primaryStream) {
            let hasYielded = false;
            const primaryIter = primaryStream[Symbol.asyncIterator]();
            try {
              while (true) {
                const { value, done } = await nextWithAbort(primaryIter, activeSignal);
                if (done) break;
                hasYielded = true;
                yield value;
              }
              return;
            } catch (streamErr) {
              primaryIter.return?.().catch(() => {});
              if (activeSignal?.aborted) {
                throw activeSignal.reason || createDeadlineError('AI stream deadline exceeded');
              }
              if (hasYielded) {
                throw streamErr instanceof AIError
                  ? streamErr
                  : new AIError(streamErr?.message || 'Stream interrupted mid-generation', 503, streamErr);
              }
              const remAfterPrimary = effectiveDeadlineAt ? effectiveDeadlineAt - Date.now() : Infinity;
              if (!fallbackProvider || remAfterPrimary <= 250) {
                throw streamErr;
              }
              console.warn(`[AI GATEWAY] Primary streaming provider ${preferredName} failed before first token, falling back to ${fallbackName}:`, streamErr?.message);
              llmSpan.setAttributes({
                'llm.fallback_used': true,
                [SemanticConventions.LLM_PROVIDER]: fallbackName,
                [SemanticConventions.LLM_MODEL_NAME]: resolveModel({
                  provider: fallbackName,
                  task: 'chat',
                  modelOverride: safeOptions.modelOverride
                })
              });
              try {
                const fallbackOptions = buildAttemptOptions();
                const fallbackStream = invokeChatStream(fallbackProvider, character, userMsg, memory, fallbackOptions);
                if (fallbackStream) {
                  const fallbackIter = fallbackStream[Symbol.asyncIterator]();
                  try {
                    while (true) {
                      const { value, done } = await nextWithAbort(fallbackIter, activeSignal);
                      if (done) break;
                      yield value;
                    }
                  } finally {
                    fallbackIter.return?.().catch(() => {});
                  }
                } else {
                  yield await invokeChat(fallbackProvider, character, userMsg, memory, fallbackOptions);
                }
              } catch (fallbackErr) {
                if (activeSignal?.aborted) {
                  throw activeSignal.reason || createDeadlineError('AI stream deadline exceeded');
                }
                throw (streamErr instanceof AIError ? streamErr : fallbackErr);
              }
            }
          } else {
            const fullReply = await self.chat(character, userMsg, memory, streamOptions);
            yield fullReply;
          }
        }
      );
    } finally {
      linked?.cleanup();
    }
  }

  async generateText({
    provider = 'gemini',
    task = 'chat',
    model,
    modelOverride,
    prompt,
    contents,
    systemInstruction,
    schema,
    temperature = 0.3,
    maxOutputTokens,
    timeout,
    signal,
    requireComplete = false
  } = {}) {
    const targetProvider = normalizeProvider(provider, this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS);
    const port = this.providers.get(targetProvider);
    if (!port || typeof port.generateRaw !== 'function') {
      throw new AIError(`Provider '${targetProvider}' does not support raw generation`, 500);
    }
    const targetModel = model || resolveModel({ provider: targetProvider, task, modelOverride });
    const timeoutMs = timeout || defaultTimeoutFor(targetProvider);
    return await withSpan(
      'llm.generate_text',
      {
        kind: OpenInferenceSpanKind.LLM,
        attributes: {
          [SemanticConventions.LLM_PROVIDER]: targetProvider,
          [SemanticConventions.LLM_MODEL_NAME]: targetModel,
          'llm.task': task,
          [SemanticConventions.LLM_INVOCATION_PARAMETERS]: JSON.stringify({ temperature, maxOutputTokens })
        }
      },
      async (llmSpan) => {
        const raw = await port.generateRaw({
          model: targetModel,
          prompt,
          contents,
          systemInstruction,
          schema,
          temperature,
          maxOutputTokens,
          timeout: timeoutMs,
          signal,
          requireComplete,
          safetySettings: PERMISSIVE_SAFETY_SETTINGS
        });
        const trimmed = typeof raw === 'string' ? raw.trim() : '';
        llmSpan.setAttribute('llm.output_chars', trimmed.length);
        return trimmed;
      }
    );
  }

  async generateStructured({
    provider = 'gemini',
    task = 'chat',
    model,
    modelOverride,
    prompt,
    contents,
    systemInstruction,
    schema,
    temperature = 0.1,
    maxOutputTokens,
    timeout,
    signal
  } = {}) {
    const targetProvider = normalizeProvider(provider, this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS);
    const port = this.providers.get(targetProvider);
    if (!port || typeof port.generateRaw !== 'function') {
      throw new AIError(`Provider '${targetProvider}' does not support structured generation`, 500);
    }
    const targetModel = model || resolveModel({ provider: targetProvider, task, modelOverride });
    const timeoutMs = timeout || defaultTimeoutFor(targetProvider);
    return await withSpan(
      'llm.generate_structured',
      {
        kind: OpenInferenceSpanKind.LLM,
        attributes: {
          [SemanticConventions.LLM_PROVIDER]: targetProvider,
          [SemanticConventions.LLM_MODEL_NAME]: targetModel,
          'llm.task': task,
          [SemanticConventions.LLM_INVOCATION_PARAMETERS]: JSON.stringify({ temperature, maxOutputTokens, structured: true })
        }
      },
      async (llmSpan) => {
        const raw = await port.generateRaw({
          model: targetModel,
          prompt,
          contents,
          systemInstruction,
          schema,
          temperature,
          maxOutputTokens,
          timeout: timeoutMs,
          signal,
          safetySettings: PERMISSIVE_SAFETY_SETTINGS
        });
        const rawStr = String(raw || '').trim();
        llmSpan.setAttribute('llm.output_chars', rawStr.length);
        const fenced = rawStr.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const cleaned = (fenced ? fenced[1] : rawStr)
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '');
        try {
          return JSON.parse(cleaned);
        } catch (parseErr) {
          const braceIdx = cleaned.indexOf('{');
          if (braceIdx !== -1) {
            const endIdx = findBalancedJsonEnd(cleaned, braceIdx);
            if (endIdx !== -1) {
              return JSON.parse(cleaned.slice(braceIdx, endIdx + 1));
            }
          }
          throw parseErr;
        }
      }
    );
  }

  #pumpQueue() {
    while (this.activeCount < this.maxConcurrency && this.requestQueue.length > 0) {
      const job = this.requestQueue.shift();
      if (!job || job.settled) continue;

      this.activeCount += 1;
      this.isProcessing = true;
      runWithCapturedContext(job.otelContext, () => this.#executeJob(job))
        .catch(err => job.reject(err))
        .finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1);
          this.#pumpQueue();
          this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
        });
    }
    this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
  }

  async #executeJob(job) {
    const { character, userMsg, memory, options, llmSpan, resolve, reject } = job;
    try {
      const allowed = this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS;
      const preferredName = resolveProviderForCharacter(character, options?.provider, allowed);
      const primaryProvider = this.providers.get(preferredName);
      const fallbackName = this.#fallbackProviderFor(preferredName);
      const fallbackProvider = this.providers.get(fallbackName);
      let response;
      try {
        response = await invokeChat(primaryProvider, character, userMsg, memory, options);
      } catch (primaryErr) {
        if (job.settled || options.signal?.aborted) {
          if (!job.settled) {
            throw options.signal?.reason || primaryErr;
          }
          return;
        }
        const remainingMs = Number.isFinite(Number(options.deadlineAt))
          ? Number(options.deadlineAt) - Date.now()
          : Infinity;
        if (remainingMs <= 250) {
          throw primaryErr;
        }
        console.warn(`[AI GATEWAY] Primary provider ${preferredName} failed, trying fallback (${fallbackName}):`, primaryErr?.message);
        llmSpan?.setAttributes({
          'llm.fallback_used': true,
          [SemanticConventions.LLM_PROVIDER]: fallbackName,
          [SemanticConventions.LLM_MODEL_NAME]: resolveModel({
            provider: fallbackName,
            task: 'chat',
            modelOverride: options?.modelOverride
          })
        });
        try {
          if (!fallbackProvider) throw primaryErr;
          const fallbackOptions = Number.isFinite(remainingMs)
            ? { ...options, deadlineMs: remainingMs, timeout: Math.min(options.timeout || remainingMs, remainingMs) }
            : options;
          response = await invokeChat(fallbackProvider, character, userMsg, memory, fallbackOptions);
        } catch (fallbackError) {
          if (job.settled) return;
          if (options.signal?.aborted) {
            throw options.signal.reason || fallbackError;
          }
          if (options.requireComplete || options.failOnProviderError) {
            throw (primaryErr instanceof AIError ? primaryErr : fallbackError);
          }
          llmSpan?.setAttribute('llm.in_character_fallback', true);
          response = this.#buildInCharacterFallback(character, userMsg, options);
        }
      }
      resolve(response);
    } catch (error) {
      reject(error);
    }
  }

  #buildInCharacterFallback(character, userMsg, options = {}) {
    const isStory = isStoryModeRequest(character, options);
    const activeCastName = isStory
      ? (options.storyState?.presentCastNames?.find(Boolean) || options.story?.cast?.find(c => c?.name)?.name || '')
      : '';
    const name = isStory ? (activeCastName || 'The scene') : (character.name || 'Character');
    const userName = options.persona?.name || 'friend';
    const rawText = String(userMsg || '').trim();

    const isDirective =
      !rawText ||
      Boolean(options.isContinuation) ||
      rawText.includes('Directive') ||
      rawText.includes('Continue the scene') ||
      rawText.includes('[Scene Continuation') ||
      rawText.startsWith('[');

    if (isStory && !activeCastName) {
      return `*The room falls quiet for a beat as the cast exchanges glances, waiting on ${userName}'s next move.*`;
    }

    const continuationBeats = [
      `*${name} stays close in the quiet moment, letting the air settle before looking over at ${userName}.*`,
      `*${name} glances toward ${userName}, waiting patiently to see where the moment leads.*`,
      `*${name} shifts slightly in the calm atmosphere, keeping a steady presence beside ${userName}.*`
    ];

    if (isDirective) {
      const excluded = Array.isArray(options.excludeVariants) ? options.excludeVariants : [];
      const availableBeats = continuationBeats.filter(b => !excluded.includes(b));
      const pool = availableBeats.length > 0 ? availableBeats : continuationBeats;
      return pool[Math.floor(Math.random() * pool.length)];
    }

    const replyBeats = [
      `*${name} pauses for a beat, looking at ${userName} with a thoughtful glance.*`,
      `*${name} blinks, caught slightly off guard, before steadying their focus on ${userName}.*`,
      `*${name} lets out a quiet breath, meeting ${userName}'s eyes as the room settles.*`,
      `*${name} shifts slightly, watching ${userName} with curiosity to see what they will do next.*`
    ];

    const excluded = Array.isArray(options.excludeVariants) ? options.excludeVariants : [];
    const availableBeats = replyBeats.filter(b => !excluded.includes(b));
    const pool = availableBeats.length > 0 ? availableBeats : replyBeats;

    return pool[Math.floor(Math.random() * pool.length)];
  }
}

export const aiGateway = new AIGateway();
