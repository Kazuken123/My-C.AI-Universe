import { config } from '../config/index.js';
import { AIError, ServiceUnavailableError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { recordProviderFallback, startProviderCall, trackProviderCall } from '../core/ops-telemetry.js';
import {
  ALLOWED_PROVIDERS,
  STAGE_NAMES,
  resolveCloudOssConfig,
  isCloudOssConfigured,
  resolveStageRoute,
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
import {
  compileStorySystemPrompt,
  buildStoryDepth0Anchor,
  buildStoryRecencyDirectives
} from './prompt/ensemble-prompt.js';
import { findBalancedJsonEnd, stripStateTags } from '../core/llm-state-tags.js';
import { buildResponseAlternativesNote } from './prompt/responseAlternatives.js';
import {
  STAGE_PROFILE_NAMES,
  STAGE_SAMPLING_PROFILES,
  REGENERATE_DELTAS,
  REASONING_TO_THINKING,
  SAMPLING_BOUNDS,
  clampSamplingParams,
  normalizeStageReasoningLevel,
  resolveSamplingProfile
} from './sampling-profiles.js';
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
  STAGE_NAMES,
  resolveCloudOssConfig,
  isCloudOssConfigured,
  resolveStageRoute,
  enforceProviderAccess,
  normalizeProvider,
  resolveStoredProvider,
  isKanaArima,
  hasValidModalEndpoint,
  resolveProviderForCharacter,
  STAGE_PROFILE_NAMES,
  STAGE_SAMPLING_PROFILES,
  REGENERATE_DELTAS,
  REASONING_TO_THINKING,
  SAMPLING_BOUNDS,
  clampSamplingParams,
  resolveSamplingProfile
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
  if (provider === 'cloud_oss') {
    const cloud = resolveCloudOssConfig();
    const isJsonTask = task === 'appraisal' || task === 'director' || task === 'json';
    return isJsonTask ? cloud.jsonModel : cloud.proseModel;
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
  if (task === 'appraisal' || task === 'director') {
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
  if (provider === 'cloud_oss') {
    const cloud = resolveCloudOssConfig();
    const isJson = opts?.task === 'appraisal' || opts?.task === 'director' || opts?.task === 'json' || Boolean(opts?.schema);
    return isJson ? cloud.jsonTimeout : cloud.proseTimeout;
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

function attachResolvedSampling(character, options = {}) {
  const safeOptions = options || {};
  if (safeOptions._samplingResolved && safeOptions.sampling) {
    return safeOptions;
  }
  const isStory = isStoryModeRequest(character, safeOptions);
  const resolved = resolveSamplingProfile({
    profile: safeOptions.profile || safeOptions.samplingProfile,
    isStory,
    isRegenerate: Boolean(safeOptions.isRegenerate),
    reasoningLevel: safeOptions.reasoningLevel,
    overrides: safeOptions
  });
  return {
    ...safeOptions,
    samplingProfile: resolved.profile,
    sampling: resolved,
    temperature: resolved.temperature,
    topP: resolved.topP,
    topK: resolved.topK,
    presencePenalty: resolved.presencePenalty,
    frequencyPenalty: resolved.frequencyPenalty,
    maxOutputTokens: resolved.maxOutputTokens,
    thinkingLevel: resolved.thinkingLevel,
    thinkingBudget: resolved.thinkingBudget,
    thinkingConfig: resolved.thinkingConfig,
    _samplingResolved: true
  };
}

function resolveRawSamplingOptions({
  profile,
  samplingProfile,
  task,
  isRegenerate = false,
  reasoningLevel,
  temperature,
  topP,
  topK,
  presencePenalty,
  frequencyPenalty,
  maxOutputTokens,
  thinkingLevel,
  thinkingBudget,
  thinkingConfig,
  defaultTemperature
} = {}) {
  const explicitProfile = profile || samplingProfile;
  const shouldUseProfile = Boolean(explicitProfile || task === 'director' || task === 'appraisal');
  if (shouldUseProfile) {
    return resolveSamplingProfile({
      profile: explicitProfile,
      task,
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
    });
  }

  const normalizedReasoning = normalizeStageReasoningLevel(reasoningLevel);
  const reasoningDefaults = normalizedReasoning ? REASONING_TO_THINKING[normalizedReasoning] : {};
  const clamped = clampSamplingParams({
    ...reasoningDefaults,
    temperature: temperature ?? defaultTemperature,
    topP,
    topK,
    presencePenalty,
    frequencyPenalty,
    maxOutputTokens,
    thinkingLevel,
    thinkingBudget,
    thinkingConfig
  });

  const hasThinking = clamped.thinkingLevel !== undefined || clamped.thinkingBudget !== undefined;
  return {
    profile: null,
    ...clamped,
    ...(hasThinking
      ? {
          thinkingConfig: {
            ...(clamped.thinkingLevel !== undefined ? { thinkingLevel: clamped.thinkingLevel } : {}),
            ...(clamped.thinkingBudget !== undefined ? { thinkingBudget: clamped.thinkingBudget } : {})
          }
        }
      : {})
  };
}

export function formatDirectDirectorNote(directorBeat) {
  if (!directorBeat || typeof directorBeat !== 'object') return '';
  if (!directorBeat.beatType || directorBeat.beatType === 'none') return '';
  const directive = String(directorBeat.directorDirective || '').trim().slice(0, 180);
  const agenda = String(directorBeat.characterAgenda || '').trim().slice(0, 120);
  if (!directive && !agenda) return '';
  const parts = [];
  if (directive) parts.push(directive);
  if (agenda) parts.push(`Agenda: ${agenda}`);
  return `[DIRECTOR (${directorBeat.beatType})]: ${parts.join(' | ')} (Never write dialogue, actions, or decisions for the user.)`;
}

function extractStoryCastNames(storyObj = {}, storyStateObj = {}) {
  const names = new Set();
  if (Array.isArray(storyStateObj?.presentCastNames)) {
    for (const n of storyStateObj.presentCastNames) {
      if (typeof n === 'string' && n.trim()) names.add(n.trim());
    }
  }
  if (Array.isArray(storyObj?.cast)) {
    for (const member of storyObj.cast) {
      if (member && typeof member.name === 'string' && member.name.trim()) {
        names.add(member.name.trim());
      }
    }
  }
  return [...names];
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
      const storyVariation = buildVariationNote(memory, extractStoryCastNames(storyObj, storyStateObj), { maxChars: 350 });
      const storyRecency = buildStoryRecencyDirectives({
        storyConfig: sessionObj?.storyConfig || safeOptions.storyConfig || {},
        regenerationInstruction: safeOptions.regenerationInstruction || '',
        isRegenerate: Boolean(safeOptions.isRegenerate)
      });
      stageNote = [
        storyAnchor,
        storyRecency,
        storyVariation,
        safeOptions.labAlternatives ? buildResponseAlternativesNote(safeOptions) : ''
      ]
        .filter(Boolean)
        .join('\n');
    } else {
      const targetName = safeOptions.persona?.name || 'User';
      stageNote = [
        safeOptions.relationship && safeOptions.labPromptVersion !== 'character-v1'
          ? buildRecencyStageNote(
            safeOptions.relationship,
            character,
            targetName,
            safeOptions.appraisalManaged,
            {
              characterAgenda: safeOptions.appraisal?.characterAgenda || safeOptions.narrativeContext?.characterAgenda || null,
              nextBeat: safeOptions.appraisal?.nextBeat || null,
              turningPoint: safeOptions.appraisal?.turningPoint || null
            }
          )
          : '',
        formatDirectDirectorNote(safeOptions.directorBeat),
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
      omitThoughtTag: safeOptions.omitThoughtTag ?? isGemini35Model(model),
      skipExemplars: safeOptions.skipExemplars ?? (provider === 'modal_gemma')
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
    const storyVariation = buildVariationNote(memory, extractStoryCastNames(storyObj, storyStateObj), { maxChars: 350 });
    const storyRecency = buildStoryRecencyDirectives({
      storyConfig: sessionObj?.storyConfig || safeOptions.storyConfig || {},
      regenerationInstruction: safeOptions.regenerationInstruction || '',
      isRegenerate: Boolean(safeOptions.isRegenerate)
    });
    const trimmedUserMsg = userMsg ? String(userMsg).trim() : '';

    return [
      systemPrompt,
      storyHistory,
      trimmedUserMsg ? `${userName}: ${trimmedUserMsg}` : '',
      storyAnchor,
      storyRecency,
      storyVariation,
      'Narrator / Cast:'
    ].filter(Boolean).join('\n\n');
  }

  const conversationHistory = generateConversationHistory(memory, charName, userName);
  const directDirectorNote = formatDirectDirectorNote(safeOptions.directorBeat);
  const variationNote = buildVariationNote(memory, charName);
  const approachNote = buildResponseAlternativesNote(safeOptions);

  return `${systemPrompt}\n\n${conversationHistory}${userName}: ${userMsg}\n\n${directDirectorNote ? directDirectorNote + '\n\n' : ''}${variationNote ? variationNote + '\n\n' : ''}${approachNote ? approachNote + '\n\n' : ''}${charName}:`;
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

export async function readStreamChunkWithTimeout(reader, timeoutMs, signal = null) {
  if (signal?.aborted) {
    try { await reader.cancel(signal.reason); } catch { /* ignore */ }
    throw signal.reason || new DOMException('Request aborted', 'AbortError');
  }

  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : 0;

  if (effectiveTimeout <= 0 && !signal) {
    return reader.read();
  }

  let timer = null;
  let onAbort = null;

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
        onAbort = null;
      }
    };

    const failAndCancel = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      Promise.resolve(reader.cancel(err)).catch(() => {});
      reject(err);
    };

    if (effectiveTimeout > 0) {
      timer = setTimeout(() => {
        failAndCancel(new DOMException('Stream read timed out', 'TimeoutError'));
      }, effectiveTimeout);
    }

    if (signal) {
      onAbort = () => {
        failAndCancel(signal.reason || new DOMException('Request aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    reader.read().then(
      (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

const NON_FAILOVER_STATUSES = new Set([400, 401, 403, 499]);

function callerAbortError(callerSignal) {
  if (callerSignal?.reason instanceof AIError) {
    return callerSignal.reason;
  }
  return new AIError('AI request cancelled by client', 499, callerSignal?.reason);
}

function combineAbortSignals(deadlineSignal, callerSignal) {
  if (!callerSignal) {
    return { signal: deadlineSignal || undefined, cleanup: () => {} };
  }
  if (!deadlineSignal) {
    return { signal: callerSignal, cleanup: () => {} };
  }
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([deadlineSignal, callerSignal]), cleanup: () => {} };
  }

  const combinedController = new AbortController();
  if (deadlineSignal.aborted) {
    combinedController.abort(deadlineSignal.reason);
    return { signal: combinedController.signal, cleanup: () => {} };
  }
  if (callerSignal.aborted) {
    combinedController.abort(callerSignal.reason);
    return { signal: combinedController.signal, cleanup: () => {} };
  }

  const onDeadlineAbort = () => combinedController.abort(deadlineSignal.reason);
  const onCallerAbort = () => combinedController.abort(callerSignal.reason);
  deadlineSignal.addEventListener('abort', onDeadlineAbort, { once: true });
  callerSignal.addEventListener('abort', onCallerAbort, { once: true });

  return {
    signal: combinedController.signal,
    cleanup: () => {
      deadlineSignal.removeEventListener('abort', onDeadlineAbort);
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  };
}

function shouldSkipFailover(error, { callerSignal = null, signal = null, deadlineExceeded = false } = {}) {
  if (deadlineExceeded) return true;
  if (callerSignal?.aborted || signal?.aborted) return true;
  const status = error?.status ?? error?.statusCode;
  if (NON_FAILOVER_STATUSES.has(status)) return true;
  return false;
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
    if (
      preferredName === 'cloud_oss' ||
      preferredName === 'modal_gemma' ||
      preferredName === 'colab_glm' ||
      preferredName === 'ollama'
    ) {
      return 'gemini';
    }
    if (preferredName === 'gemini' && this.providers.has('cloud_oss') && isCloudOssConfigured()) {
      return 'cloud_oss';
    }
    return 'ollama';
  }

  #buildFallbackOptions(options, fallbackName) {
    const { modelOverride: _removedModelOverride, timeout: _removedTimeout, ...rest } = options || {};
    return {
      ...rest,
      provider: fallbackName
    };
  }

  #parseStructuredJson(raw) {
    const rawStr = String(raw || '').trim();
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

  async chat(character, userMsg, memory = null, options = {}) {
    const allowed = this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS;
    const resolvedProvider = resolveProviderForCharacter(character, options?.provider, allowed);
    const normalizedProvider = normalizeProvider(resolvedProvider, allowed);
    const safeOptions = attachResolvedSampling(character, {
      ...options,
      provider: normalizedProvider
    });
    const resolvedModel = resolveModel({
      provider: normalizedProvider,
      task: 'chat',
      modelOverride: safeOptions.modelOverride
    });

    const callerSignal = safeOptions.signal || null;
    if (callerSignal?.aborted) {
      throw callerAbortError(callerSignal);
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
          const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const { signal: combinedSignal, cleanup: cleanupCombinedSignal } = combineAbortSignals(
            abortController?.signal,
            callerSignal
          );
          const boundedTimeout = effectiveBudgetMs > 0
            ? Math.min(safeOptions.timeout || effectiveBudgetMs, effectiveBudgetMs)
            : safeOptions.timeout;

          let onCallerAbortQueued = null;
          const cleanupAll = () => {
            if (callerSignal && onCallerAbortQueued) {
              callerSignal.removeEventListener('abort', onCallerAbortQueued);
              onCallerAbortQueued = null;
            }
            cleanupCombinedSignal();
          };

          const job = {
            character,
            userMsg,
            memory,
            callerSignal,
            deadlineExceeded: false,
            releaseSlot: null,
            cleanupSignal: cleanupAll,
            options: {
              ...safeOptions,
              ...(combinedSignal ? { signal: combinedSignal } : {}),
              ...(effectiveDeadlineAt ? { deadlineAt: effectiveDeadlineAt, deadlineMs: effectiveBudgetMs } : {}),
              ...(boundedTimeout ? { timeout: boundedTimeout } : {})
            },
            otelContext,
            llmSpan,
            settled: false,
            resolve: (value) => {
              if (job.settled) return;
              job.settled = true;
              if (job.timer) clearTimeout(job.timer);
              cleanupAll();
              resolve(value);
            },
            reject: (err) => {
              if (job.settled) return;
              job.settled = true;
              if (job.timer) clearTimeout(job.timer);
              cleanupAll();
              reject(err);
            }
          };

          if (callerSignal) {
            onCallerAbortQueued = () => {
              if (job.settled) return;
              const idx = this.requestQueue.indexOf(job);
              if (idx !== -1) {
                this.requestQueue.splice(idx, 1);
                this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
                job.reject(callerAbortError(callerSignal));
              }
            };
            callerSignal.addEventListener('abort', onCallerAbortQueued, { once: true });
          }

          if (effectiveBudgetMs > 0) {
            job.timer = setTimeout(() => {
              if (job.settled) return;
              job.deadlineExceeded = true;
              const timeoutErr = new AIError('AI request deadline exceeded', 504);
              const idx = this.requestQueue.indexOf(job);
              if (idx !== -1) this.requestQueue.splice(idx, 1);
              try { abortController?.abort(timeoutErr); } catch {}
              job.releaseSlot?.();
              this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
              job.reject(timeoutErr);
            }, effectiveBudgetMs);
            job.timer.unref?.();
          }

          this.requestQueue.push(job);
          this.#pumpQueue();
        });
        llmSpan.setAttribute('llm.output_chars', typeof reply === 'string' ? reply.length : 0);
        return reply;
      }
    );
  }

  #acquireStreamSlot({ deadlineSignal = null, callerSignal = null } = {}) {
    if (callerSignal?.aborted) {
      return Promise.reject(new AIError('AI request cancelled by client', 499, callerSignal.reason));
    }
    if (deadlineSignal?.aborted) {
      return Promise.reject(new AIError('AI request deadline exceeded', 504));
    }
    if (this.activeCount >= this.maxConcurrency && this.requestQueue.length >= this.maxQueueSize) {
      return Promise.reject(new ServiceUnavailableError('AI gateway overloaded; please retry shortly'));
    }

    return new Promise((resolve, reject) => {
      let onDeadlineAbort = null;
      let onCallerAbort = null;

      const cleanupListeners = () => {
        if (deadlineSignal && onDeadlineAbort) {
          deadlineSignal.removeEventListener('abort', onDeadlineAbort);
          onDeadlineAbort = null;
        }
        if (callerSignal && onCallerAbort) {
          callerSignal.removeEventListener('abort', onCallerAbort);
          onCallerAbort = null;
        }
      };

      const waiter = {
        settled: false,
        onAcquire: (releaseSlot) => {
          if (waiter.settled) {
            releaseSlot();
            return;
          }
          waiter.settled = true;
          cleanupListeners();
          resolve(releaseSlot);
        }
      };

      const cancelWaiter = (err) => {
        if (waiter.settled) return;
        waiter.settled = true;
        cleanupListeners();
        const idx = this.requestQueue.indexOf(waiter);
        if (idx !== -1) this.requestQueue.splice(idx, 1);
        this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
        reject(err);
      };

      if (deadlineSignal) {
        onDeadlineAbort = () => cancelWaiter(new AIError('AI request deadline exceeded', 504));
        deadlineSignal.addEventListener('abort', onDeadlineAbort, { once: true });
      }
      if (callerSignal) {
        onCallerAbort = () => cancelWaiter(new AIError('AI request cancelled by client', 499, callerSignal.reason));
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }

      this.requestQueue.push(waiter);
      this.#pumpQueue();
    });
  }

  async *chatStream(character, userMsg, memory = null, options = {}) {
    const allowed = this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS;
    const preferredName = resolveProviderForCharacter(character, options?.provider, allowed);
    const safeOptions = attachResolvedSampling(character, {
      ...options,
      provider: normalizeProvider(preferredName, allowed)
    });
    const primaryProvider = this.providers.get(preferredName);
    const fallbackName = this.#fallbackProviderFor(preferredName);
    const fallbackProvider = this.providers.get(fallbackName);
    const resolvedModel = resolveModel({
      provider: preferredName,
      task: 'chat',
      modelOverride: safeOptions.modelOverride
    });
    const self = this;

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
        const hasPrimaryStream = Boolean(
          primaryProvider && (
            typeof primaryProvider.generateChatStream === 'function' ||
            typeof primaryProvider.generateReplyStream === 'function'
          )
        );

        if (!hasPrimaryStream) {
          const fullReply = await self.chat(character, userMsg, memory, safeOptions);
          yield fullReply;
          return;
        }

        const callerSignal = safeOptions.signal || null;
        if (callerSignal?.aborted) {
          throw callerAbortError(callerSignal);
        }

        const rawDeadline = options?.deadlineMs ?? self.defaultDeadlineMs;
        const deadlineMs = Number.isFinite(Number(rawDeadline)) ? Math.max(0, Number(rawDeadline)) : self.defaultDeadlineMs;
        const effectiveDeadlineAt = Number.isFinite(Number(options?.deadlineAt))
          ? Number(options.deadlineAt)
          : (deadlineMs > 0 ? Date.now() + deadlineMs : null);
        const effectiveBudgetMs = effectiveDeadlineAt ? Math.max(0, effectiveDeadlineAt - Date.now()) : deadlineMs;
        if (effectiveDeadlineAt !== null && effectiveBudgetMs <= 0) {
          throw new AIError('AI request deadline exceeded', 504);
        }

        const deadlineController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const { signal: combinedSignal, cleanup: cleanupCombinedSignal } = combineAbortSignals(
          deadlineController?.signal,
          callerSignal
        );

        let deadlineExceeded = false;
        let deadlineTimer = null;
        let deadlineReject = null;
        const deadlinePromise = new Promise((_, reject) => {
          deadlineReject = reject;
        });
        deadlinePromise.catch(() => {});

        if (effectiveBudgetMs > 0) {
          deadlineTimer = setTimeout(() => {
            deadlineExceeded = true;
            const timeoutErr = new AIError('AI request deadline exceeded', 504);
            try { deadlineController?.abort(timeoutErr); } catch {}
            deadlineReject(timeoutErr);
          }, effectiveBudgetMs);
          deadlineTimer.unref?.();
        }

        let callerAbortPromise = null;
        let removeCallerAbortRace = null;
        if (callerSignal) {
          callerAbortPromise = new Promise((_, reject) => {
            const onAbort = () => reject(callerAbortError(callerSignal));
            if (callerSignal.aborted) {
              onAbort();
            } else {
              callerSignal.addEventListener('abort', onAbort, { once: true });
              removeCallerAbortRace = () => callerSignal.removeEventListener('abort', onAbort);
            }
          });
          callerAbortPromise.catch(() => {});
        }

        const raceWithGuards = (promise) => {
          const racers = [promise, deadlinePromise];
          if (callerAbortPromise) racers.push(callerAbortPromise);
          return Promise.race(racers);
        };

        let releaseSlot = null;
        let activeIterator = null;
        let attempt = null;

        const boundedTimeout = effectiveBudgetMs > 0
          ? Math.min(safeOptions.timeout || effectiveBudgetMs, effectiveBudgetMs)
          : safeOptions.timeout;
        const streamOptions = {
          ...safeOptions,
          ...(combinedSignal ? { signal: combinedSignal } : {}),
          ...(effectiveDeadlineAt ? { deadlineAt: effectiveDeadlineAt, deadlineMs: effectiveBudgetMs } : {}),
          ...(boundedTimeout ? { timeout: boundedTimeout } : {})
        };

        try {
          releaseSlot = await self.#acquireStreamSlot({
            deadlineSignal: deadlineController?.signal || null,
            callerSignal
          });

          attempt = startProviderCall(preferredName, combinedSignal);
          const primaryStream = invokeChatStream(primaryProvider, character, userMsg, memory, streamOptions);
          if (!primaryStream) {
            const fullReply = await raceWithGuards(invokeChat(primaryProvider, character, userMsg, memory, streamOptions));
            attempt.success();
            yield fullReply;
            return;
          }

          let hasYielded = false;
          try {
            activeIterator = primaryStream[Symbol.asyncIterator]();
            while (true) {
              const step = await raceWithGuards(activeIterator.next());
              if (step.done) break;
              hasYielded = true;
              yield step.value;
            }
            activeIterator = null;
            attempt.success();
            return;
          } catch (streamErr) {
            attempt.fail(streamErr);
            if (activeIterator) {
              Promise.resolve(activeIterator.return?.()).catch(() => {});
              activeIterator = null;
            }
            if (callerSignal?.aborted) {
              throw streamErr instanceof AIError ? streamErr : callerAbortError(callerSignal);
            }
            if (hasYielded) {
              throw streamErr instanceof AIError
                ? streamErr
                : new AIError(streamErr?.message || 'Stream interrupted mid-generation', 503, streamErr);
            }
            const remAfterPrimary = effectiveDeadlineAt ? effectiveDeadlineAt - Date.now() : Infinity;
            if (
              shouldSkipFailover(streamErr, { callerSignal, signal: combinedSignal, deadlineExceeded }) ||
              remAfterPrimary <= 250
            ) {
              throw streamErr;
            }
            if (!fallbackProvider) throw streamErr;
            logger.warn('ai.stream.fallback', { provider: preferredName, fallback: fallbackName, error: streamErr?.message });
            const fallbackOptions = self.#buildFallbackOptions(streamOptions, fallbackName);
            if (effectiveDeadlineAt) {
              fallbackOptions.deadlineAt = effectiveDeadlineAt;
              fallbackOptions.deadlineMs = Math.max(1, remAfterPrimary);
              fallbackOptions.timeout = Math.min(safeOptions.timeout || fallbackOptions.deadlineMs, fallbackOptions.deadlineMs);
            }
            llmSpan.setAttributes({
              'llm.fallback_used': true,
              [SemanticConventions.LLM_PROVIDER]: fallbackName,
              [SemanticConventions.LLM_MODEL_NAME]: resolveModel({
                provider: fallbackName,
                task: 'chat',
                modelOverride: fallbackOptions.modelOverride
              })
            });
            try {
              recordProviderFallback(preferredName);
              attempt = startProviderCall(fallbackName, combinedSignal);
              const fallbackStream = invokeChatStream(fallbackProvider, character, userMsg, memory, fallbackOptions);
              if (fallbackStream) {
                activeIterator = fallbackStream[Symbol.asyncIterator]();
                while (true) {
                  const step = await raceWithGuards(activeIterator.next());
                  if (step.done) break;
                  yield step.value;
                }
                activeIterator = null;
                attempt.success();
              } else {
                const fullReply = await raceWithGuards(invokeChat(fallbackProvider, character, userMsg, memory, fallbackOptions));
                attempt.success();
                yield fullReply;
              }
            } catch (fallbackErr) {
              attempt.fail(fallbackErr);
              if (activeIterator) {
                Promise.resolve(activeIterator.return?.()).catch(() => {});
                activeIterator = null;
              }
              if (deadlineExceeded && fallbackErr instanceof AIError && fallbackErr.status === 504) {
                throw fallbackErr;
              }
              throw (streamErr instanceof AIError ? streamErr : fallbackErr);
            }
          }
        } catch (err) {
          attempt?.fail(err);
          throw err;
        } finally {
          // A consumer may close an iterator without exhausting or rejecting it.
          attempt?.fail('Stream closed before completion');
          if (deadlineTimer) {
            clearTimeout(deadlineTimer);
          }
          if (removeCallerAbortRace) {
            removeCallerAbortRace();
          }
          cleanupCombinedSignal();
          if (activeIterator) {
            Promise.resolve(activeIterator.return?.()).catch(() => {});
          }
          if (releaseSlot) {
            releaseSlot();
          }
        }
      }
    );
  }

  async #generateRaw({
    provider = 'gemini',
    task = 'chat',
    profile,
    samplingProfile,
    model,
    modelOverride,
    prompt,
    contents,
    systemInstruction,
    schema,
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
    defaultTemperature,
    timeout,
    signal,
    requireComplete,
    capabilityLabel = 'raw generation',
    spanName = 'llm.generate_raw',
    structured = false,
    parseResponse
  } = {}) {
    const targetProvider = normalizeProvider(provider, this.providers.size > 0 ? [...this.providers.keys()] : ALLOWED_PROVIDERS);
    const port = this.providers.get(targetProvider);
    if (!port || typeof port.generateRaw !== 'function') {
      throw new AIError(`Provider '${targetProvider}' does not support ${capabilityLabel}`, 500);
    }
    const targetModel = model || resolveModel({ provider: targetProvider, task, modelOverride });
    const timeoutMs = timeout || defaultTimeoutFor(targetProvider, { task, schema });
    const resolvedSampling = resolveRawSamplingOptions({
      profile,
      samplingProfile,
      task,
      isRegenerate,
      reasoningLevel,
      temperature,
      topP,
      topK,
      presencePenalty,
      frequencyPenalty,
      maxOutputTokens,
      thinkingLevel,
      thinkingBudget,
      thinkingConfig,
      defaultTemperature
    });
    const invocationParameters = {
      temperature: resolvedSampling.temperature,
      maxOutputTokens: resolvedSampling.maxOutputTokens,
      ...(structured ? { structured: true } : {})
    };
    return await withSpan(
      spanName,
      {
        kind: OpenInferenceSpanKind.LLM,
        attributes: {
          [SemanticConventions.LLM_PROVIDER]: targetProvider,
          [SemanticConventions.LLM_MODEL_NAME]: targetModel,
          'llm.task': task,
          [SemanticConventions.LLM_INVOCATION_PARAMETERS]: JSON.stringify(invocationParameters)
        }
      },
      async (llmSpan) => {
        const rawPayload = {
          model: targetModel,
          prompt,
          contents,
          systemInstruction,
          schema,
          samplingProfile: resolvedSampling.profile,
          sampling: resolvedSampling,
          temperature: resolvedSampling.temperature,
          topP: resolvedSampling.topP,
          topK: resolvedSampling.topK,
          presencePenalty: resolvedSampling.presencePenalty,
          frequencyPenalty: resolvedSampling.frequencyPenalty,
          maxOutputTokens: resolvedSampling.maxOutputTokens,
          thinkingLevel: resolvedSampling.thinkingLevel,
          thinkingBudget: resolvedSampling.thinkingBudget,
          thinkingConfig: resolvedSampling.thinkingConfig,
          timeout: timeoutMs,
          signal,
          ...(requireComplete !== undefined ? { requireComplete } : {}),
          safetySettings: PERMISSIVE_SAFETY_SETTINGS
        };
        const invokeRaw = (name, providerPort, payload) => trackProviderCall(name, signal, async () => {
          const raw = await providerPort.generateRaw(payload);
          return parseResponse(raw, llmSpan);
        });
        try {
          return await invokeRaw(targetProvider, port, rawPayload);
        } catch (primaryErr) {
          if (!structured || shouldSkipFailover(primaryErr, { signal })) {
            throw primaryErr;
          }
          const fallbackName = this.#fallbackProviderFor(targetProvider);
          const fallbackPort = this.providers.get(fallbackName);
          if (!fallbackPort || typeof fallbackPort.generateRaw !== 'function' || fallbackName === targetProvider) {
            throw primaryErr;
          }
          logger.warn('ai.structured.fallback', { provider: targetProvider, fallback: fallbackName, error: primaryErr?.message });
          const fallbackModel = resolveModel({ provider: fallbackName, task });
          const fallbackTimeout = fallbackName === 'gemini'
            ? Math.max(2500, Math.min(timeoutMs || 6000, 6000))
            : defaultTimeoutFor(fallbackName, { task, schema });
          llmSpan.setAttributes({
            'llm.fallback_used': true,
            [SemanticConventions.LLM_PROVIDER]: fallbackName,
            [SemanticConventions.LLM_MODEL_NAME]: fallbackModel
          });
          recordProviderFallback(targetProvider);
          return invokeRaw(fallbackName, fallbackPort, {
            ...rawPayload,
            model: fallbackModel,
            timeout: fallbackTimeout
          });
        }
      }
    );
  }

  async generateText({
    provider = 'gemini',
    task = 'chat',
    profile,
    samplingProfile,
    model,
    modelOverride,
    prompt,
    contents,
    systemInstruction,
    schema,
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
    requireComplete = false
  } = {}) {
    return this.#generateRaw({
      provider,
      task,
      profile,
      samplingProfile,
      model,
      modelOverride,
      prompt,
      contents,
      systemInstruction,
      schema,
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
      isRegenerate,
      defaultTemperature: 0.3,
      timeout,
      signal,
      requireComplete,
      capabilityLabel: 'raw generation',
      spanName: 'llm.generate_text',
      parseResponse: (raw, llmSpan) => {
        const trimmed = typeof raw === 'string' ? raw.trim() : '';
        llmSpan.setAttribute('llm.output_chars', trimmed.length);
        return trimmed;
      }
    });
  }

  async generateStructured({
    provider = 'gemini',
    task = 'chat',
    profile,
    samplingProfile,
    model,
    modelOverride,
    prompt,
    contents,
    systemInstruction,
    schema,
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
    signal
  } = {}) {
    return this.#generateRaw({
      provider,
      task,
      profile,
      samplingProfile,
      model,
      modelOverride,
      prompt,
      contents,
      systemInstruction,
      schema,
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
      isRegenerate,
      defaultTemperature: 0.1,
      timeout,
      signal,
      capabilityLabel: 'structured generation',
      spanName: 'llm.generate_structured',
      structured: true,
      parseResponse: (raw, llmSpan) => {
        llmSpan.setAttribute('llm.output_chars', String(raw || '').trim().length);
        return this.#parseStructuredJson(raw);
      }
    });
  }

  #pumpQueue() {
    while (this.activeCount < this.maxConcurrency && this.requestQueue.length > 0) {
      const job = this.requestQueue.shift();
      if (!job || job.settled) continue;

      this.activeCount += 1;
      this.isProcessing = true;
      let slotReleased = false;
      const releaseSlot = () => {
        if (slotReleased) return;
        slotReleased = true;
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.#pumpQueue();
        this.isProcessing = this.activeCount > 0 || this.requestQueue.length > 0;
      };

      if (typeof job.onAcquire === 'function') {
        job.onAcquire(releaseSlot);
        continue;
      }

      job.releaseSlot = releaseSlot;
      runWithCapturedContext(job.otelContext, () => this.#executeJob(job))
        .catch(err => job.reject(err))
        .finally(() => {
          job.cleanupSignal?.();
          releaseSlot();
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
        response = await trackProviderCall(preferredName, options?.signal,
          () => invokeChat(primaryProvider, character, userMsg, memory, options));
      } catch (primaryErr) {
        if (job.settled) return;
        const remainingMs = Number.isFinite(Number(options?.deadlineAt))
          ? Number(options.deadlineAt) - Date.now()
          : Infinity;
        if (
          shouldSkipFailover(primaryErr, {
            callerSignal: job.callerSignal,
            signal: options?.signal,
            deadlineExceeded: job.deadlineExceeded
          }) ||
          remainingMs <= 250
        ) {
          if (job.callerSignal?.aborted) {
            throw primaryErr instanceof AIError ? primaryErr : callerAbortError(job.callerSignal);
          }
          throw primaryErr;
        }
        logger.warn('ai.chat.fallback', { provider: preferredName, fallback: fallbackName, error: primaryErr?.message });
        const fallbackOptions = this.#buildFallbackOptions(options, fallbackName);
        if (Number.isFinite(remainingMs)) {
          fallbackOptions.deadlineMs = Math.max(1, remainingMs);
          fallbackOptions.timeout = Math.min(options.timeout || fallbackOptions.deadlineMs, fallbackOptions.deadlineMs);
        }
        llmSpan?.setAttributes({
          'llm.fallback_used': true,
          [SemanticConventions.LLM_PROVIDER]: fallbackName,
          [SemanticConventions.LLM_MODEL_NAME]: resolveModel({
            provider: fallbackName,
            task: 'chat',
            modelOverride: fallbackOptions.modelOverride
          })
        });
        try {
          if (!fallbackProvider) throw primaryErr;
          recordProviderFallback(preferredName);
          response = await trackProviderCall(fallbackName, fallbackOptions.signal,
            () => invokeChat(fallbackProvider, character, userMsg, memory, fallbackOptions));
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
