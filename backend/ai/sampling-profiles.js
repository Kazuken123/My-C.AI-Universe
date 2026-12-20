import { getSamplingProfileEnvOverrides } from '../config/index.js';
import {
  STORY_OUTPUT_LENGTH_BY_ID,
  STORY_THINKING_DEPTH_BY_ID,
  normalizeStoryOutputLength,
  resolveEffectiveStoryThinkingDepth
} from '../../shared/domain/story-style.js';

export const STAGE_PROFILE_NAMES = Object.freeze([
  'chat_prose',
  'story_prose',
  'director_json',
  'appraisal_json'
]);

export const REASONING_LEVELS = Object.freeze(['off', 'low', 'medium', 'high']);

export const THINKING_LEVELS = Object.freeze(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);

/**
 * Centralized per-stage sampling and thinking defaults.
 * Prose and appraisal stages default to minimal/disabled thinking to protect the 5s latency budget;
 * director_json uses low bounded thinking and a tight token cap.
 */
export const STAGE_SAMPLING_PROFILES = Object.freeze({
  chat_prose: Object.freeze({
    temperature: 0.9,
    topP: 0.95,
    topK: 48,
    presencePenalty: 0.35,
    frequencyPenalty: 0.25,
    maxOutputTokens: 1024,
    thinkingLevel: 'MINIMAL',
    thinkingBudget: 0
  }),
  story_prose: Object.freeze({
    temperature: 0.92,
    topP: 0.95,
    topK: 52,
    presencePenalty: 0.4,
    frequencyPenalty: 0.28,
    maxOutputTokens: 1400,
    thinkingLevel: 'MINIMAL',
    thinkingBudget: 0
  }),
  director_json: Object.freeze({
    temperature: 0.25,
    topP: 0.9,
    topK: 32,
    presencePenalty: 0,
    frequencyPenalty: 0,
    maxOutputTokens: 600,
    thinkingLevel: 'LOW',
    thinkingBudget: 256
  }),
  appraisal_json: Object.freeze({
    temperature: 0.1,
    topP: 0.85,
    topK: 24,
    presencePenalty: 0,
    frequencyPenalty: 0,
    maxOutputTokens: 450,
    thinkingLevel: 'MINIMAL',
    thinkingBudget: 0
  })
});

export const REGENERATE_DELTAS = Object.freeze({
  temperature: 0.12,
  topP: 0.03,
  topK: 16,
  presencePenalty: 0.15,
  frequencyPenalty: 0.1
});

export const REASONING_TO_THINKING = Object.freeze({
  off: Object.freeze({ thinkingLevel: 'MINIMAL', thinkingBudget: 0 }),
  low: Object.freeze({ thinkingLevel: 'LOW', thinkingBudget: 256 }),
  medium: Object.freeze({ thinkingLevel: 'MEDIUM', thinkingBudget: 512 }),
  high: Object.freeze({ thinkingLevel: 'HIGH', thinkingBudget: 1024 })
});

export const THINKING_LEVEL_TO_BUDGET = Object.freeze({
  MINIMAL: 0,
  LOW: 256,
  MEDIUM: 512,
  HIGH: 1024
});

export const SAMPLING_BOUNDS = Object.freeze({
  temperature: Object.freeze({ min: 0, max: 2 }),
  topP: Object.freeze({ min: 0.05, max: 1 }),
  topK: Object.freeze({ min: 1, max: 100 }),
  presencePenalty: Object.freeze({ min: -1.99, max: 1.99 }),
  frequencyPenalty: Object.freeze({ min: -1.99, max: 1.99 }),
  maxOutputTokens: Object.freeze({ min: 1, max: 8192 }),
  thinkingBudget: Object.freeze({ min: 0, max: 24576 })
});

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function clampFloat(value, min, max) {
  const num = toFiniteNumber(value);
  if (num === undefined) return undefined;
  const clamped = Math.min(max, Math.max(min, num));
  return Math.round(clamped * 1000) / 1000;
}

function clampInt(value, min, max) {
  const num = toFiniteNumber(value);
  if (num === undefined) return undefined;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

export function normalizeThinkingLevel(level) {
  if (typeof level !== 'string') return undefined;
  const clean = level.trim().toUpperCase();
  if (clean === 'OFF' || clean === 'NONE') return 'MINIMAL';
  return THINKING_LEVELS.includes(clean) ? clean : undefined;
}

export function normalizeStageReasoningLevel(level) {
  if (typeof level !== 'string') return undefined;
  const clean = level.trim().toLowerCase();
  if (clean === 'minimal' || clean === 'none') return 'off';
  return REASONING_LEVELS.includes(clean) ? clean : undefined;
}

export function thinkingLevelFromBudget(budget) {
  const num = toFiniteNumber(budget);
  if (num === undefined) return undefined;
  if (num <= 0) return 'MINIMAL';
  if (num <= 256) return 'LOW';
  if (num <= 512) return 'MEDIUM';
  return 'HIGH';
}

export function inferProfileName({ profile, samplingProfile, isStory = false, task } = {}) {
  const explicit = profile || samplingProfile;
  if (typeof explicit === 'string' && Object.prototype.hasOwnProperty.call(STAGE_SAMPLING_PROFILES, explicit.trim())) {
    return explicit.trim();
  }
  if (task === 'director') return 'director_json';
  if (task === 'appraisal') return 'appraisal_json';
  if (isStory) return 'story_prose';
  return 'chat_prose';
}

/**
 * Clamp and normalize a partial or full sampling parameter object into safe bounds.
 */
export function clampSamplingParams(params = {}) {
  const out = {};

  const temperature = clampFloat(params.temperature, SAMPLING_BOUNDS.temperature.min, SAMPLING_BOUNDS.temperature.max);
  if (temperature !== undefined) out.temperature = temperature;

  const topP = clampFloat(params.topP ?? params.top_p, SAMPLING_BOUNDS.topP.min, SAMPLING_BOUNDS.topP.max);
  if (topP !== undefined) out.topP = topP;

  const topK = clampInt(params.topK ?? params.top_k, SAMPLING_BOUNDS.topK.min, SAMPLING_BOUNDS.topK.max);
  if (topK !== undefined) out.topK = topK;

  const presencePenalty = clampFloat(
    params.presencePenalty ?? params.presence_penalty,
    SAMPLING_BOUNDS.presencePenalty.min,
    SAMPLING_BOUNDS.presencePenalty.max
  );
  if (presencePenalty !== undefined) out.presencePenalty = presencePenalty;

  const frequencyPenalty = clampFloat(
    params.frequencyPenalty ?? params.frequency_penalty,
    SAMPLING_BOUNDS.frequencyPenalty.min,
    SAMPLING_BOUNDS.frequencyPenalty.max
  );
  if (frequencyPenalty !== undefined) out.frequencyPenalty = frequencyPenalty;

  const maxOutputTokens = clampInt(
    params.maxOutputTokens ?? params.max_tokens ?? params.num_predict,
    SAMPLING_BOUNDS.maxOutputTokens.min,
    SAMPLING_BOUNDS.maxOutputTokens.max
  );
  if (maxOutputTokens !== undefined) out.maxOutputTokens = maxOutputTokens;

  const rawThinkingLevel = params.thinkingLevel ?? params.thinkingConfig?.thinkingLevel;
  const rawThinkingBudget = params.thinkingBudget ?? params.thinkingConfig?.thinkingBudget;

  let thinkingLevel = normalizeThinkingLevel(rawThinkingLevel);
  let thinkingBudget = clampInt(
    rawThinkingBudget,
    SAMPLING_BOUNDS.thinkingBudget.min,
    SAMPLING_BOUNDS.thinkingBudget.max
  );

  if (thinkingLevel !== undefined && thinkingBudget === undefined) {
    thinkingBudget = THINKING_LEVEL_TO_BUDGET[thinkingLevel];
  } else if (thinkingBudget !== undefined && thinkingLevel === undefined) {
    thinkingLevel = thinkingLevelFromBudget(thinkingBudget);
  }

  if (thinkingLevel !== undefined) out.thinkingLevel = thinkingLevel;
  if (thinkingBudget !== undefined) out.thinkingBudget = thinkingBudget;

  return out;
}

/**
 * Resolve a named stage sampling profile with:
 * 1. Base profile defaults
 * 2. Environment overrides (backend/config/index.js)
 * 3. Regenerate diversity boosts (isRegenerate)
 * 4. Caller reasoningLevel ('off' | 'low' | 'medium' | 'high')
 * 5. Explicit caller overrides
 * 6. Safe numeric bounds clamping
 */
export function resolveSamplingProfile({
  profile,
  samplingProfile,
  isStory = false,
  task,
  isRegenerate = false,
  reasoningLevel,
  overrides = {},
  env = process.env
} = {}) {
  const profileName = inferProfileName({ profile, samplingProfile, isStory, task });
  const base = STAGE_SAMPLING_PROFILES[profileName];
  const envOverrides = getSamplingProfileEnvOverrides(profileName, env);

  const merged = {
    ...base,
    ...clampSamplingParams(envOverrides)
  };

  if (isRegenerate) {
    merged.temperature += REGENERATE_DELTAS.temperature;
    merged.topP += REGENERATE_DELTAS.topP;
    merged.topK += REGENERATE_DELTAS.topK;
    merged.presencePenalty += REGENERATE_DELTAS.presencePenalty;
    merged.frequencyPenalty += REGENERATE_DELTAS.frequencyPenalty;
  }

  const normalizedReasoning = normalizeStageReasoningLevel(reasoningLevel);
  if (normalizedReasoning) {
    const mapped = REASONING_TO_THINKING[normalizedReasoning];
    merged.thinkingLevel = mapped.thinkingLevel;
    merged.thinkingBudget = mapped.thinkingBudget;
  }

  const safeOverrides = overrides || {};
  const explicitOverrides = clampSamplingParams(safeOverrides);
  const finalParams = clampSamplingParams({
    ...merged,
    ...explicitOverrides
  });

  return {
    profile: profileName,
    temperature: finalParams.temperature,
    topP: finalParams.topP,
    topK: finalParams.topK,
    presencePenalty: finalParams.presencePenalty,
    frequencyPenalty: finalParams.frequencyPenalty,
    maxOutputTokens: finalParams.maxOutputTokens,
    thinkingLevel: finalParams.thinkingLevel,
    thinkingBudget: finalParams.thinkingBudget,
    thinkingConfig: {
      thinkingLevel: finalParams.thinkingLevel,
      thinkingBudget: finalParams.thinkingBudget
    }
  };
}

/**
 * Compute additive token-budget and thinking-depth overrides for a Story Mode turn.
 * Keeps thinking off for 'default' output length and reserves thinking headroom
 * so internal reasoning never truncates visible story prose or [[STORY_STATE:...]].
 */
export function resolveStorySamplingOverrides({
  outputLength = 'default',
  thinkingDepth = 'off',
  env = process.env
} = {}) {
  const lenId = normalizeStoryOutputLength(outputLength, { defaultValue: 'default' });
  const lenSpec = STORY_OUTPUT_LENGTH_BY_ID[lenId] || STORY_OUTPUT_LENGTH_BY_ID.default;
  const effectiveDepth = resolveEffectiveStoryThinkingDepth(lenId, thinkingDepth);
  const depthSpec = STORY_THINKING_DEPTH_BY_ID[effectiveDepth] || STORY_THINKING_DEPTH_BY_ID.off;

  const envOverrides = getSamplingProfileEnvOverrides('story_prose', env);
  const envMax = clampInt(
    envOverrides?.maxOutputTokens,
    SAMPLING_BOUNDS.maxOutputTokens.min,
    SAMPLING_BOUNDS.maxOutputTokens.max
  );
  const baseMaxTokens = envMax !== undefined ? Math.max(lenSpec.maxOutputTokens, envMax) : lenSpec.maxOutputTokens;
  const maxOutputTokens = Math.min(
    SAMPLING_BOUNDS.maxOutputTokens.max,
    baseMaxTokens + depthSpec.thinkingBudget
  );

  return {
    outputLength: lenId,
    thinkingDepth: effectiveDepth,
    reasoningLevel: depthSpec.reasoningLevel,
    thinkingLevel: depthSpec.thinkingLevel,
    thinkingBudget: depthSpec.thinkingBudget,
    maxOutputTokens
  };
}
