import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import { resolveBackendGoogleClientId } from '../../shared/domain/oauth-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
export const DB_DIR = path.join(PROJECT_ROOT, 'backend', 'db');

/**
 * Documented fast free-tier OpenAI-compatible Cloud OSS host presets.
 * Each preset exposes a baseUrl, recommended proseModel and jsonModel,
 * alternative documented free-tier models, and structured response_format capability.
 */
export const CLOUD_OSS_PRESETS = Object.freeze({
  groq: Object.freeze({
    id: 'groq',
    label: 'Groq Free Tier',
    baseUrl: 'https://api.groq.com/openai/v1',
    proseModel: 'llama-3.3-70b-versatile',
    proseModels: Object.freeze(['llama-3.3-70b-versatile', 'qwen/qwen3-32b']),
    jsonModel: 'llama-3.1-8b-instant',
    jsonModels: Object.freeze(['llama-3.1-8b-instant', 'llama-3.3-70b-versatile']),
    responseFormat: 'json_object',
    apiKeyEnv: 'GROQ_API_KEY'
  }),
  cerebras: Object.freeze({
    id: 'cerebras',
    label: 'Cerebras Free Tier',
    baseUrl: 'https://api.cerebras.ai/v1',
    proseModel: 'llama-3.3-70b',
    proseModels: Object.freeze(['llama-3.3-70b', 'qwen-3-32b']),
    jsonModel: 'llama-3.3-70b',
    jsonModels: Object.freeze(['llama-3.3-70b', 'qwen-3-32b']),
    responseFormat: 'json_schema',
    apiKeyEnv: 'CEREBRAS_API_KEY'
  }),
  openrouter: Object.freeze({
    id: 'openrouter',
    label: 'OpenRouter :free Tier',
    baseUrl: 'https://openrouter.ai/api/v1',
    proseModel: 'meta-llama/llama-3.3-70b-instruct:free',
    proseModels: Object.freeze([
      'meta-llama/llama-3.3-70b-instruct:free',
      'google/gemma-3-27b-it:free',
      'qwen/qwen3-32b:free',
      'mistralai/mistral-small-3.1-24b-instruct:free'
    ]),
    jsonModel: 'meta-llama/llama-3.3-70b-instruct:free',
    jsonModels: Object.freeze([
      'meta-llama/llama-3.3-70b-instruct:free',
      'qwen/qwen3-32b:free'
    ]),
    responseFormat: 'json_object',
    apiKeyEnv: 'OPENROUTER_API_KEY'
  }),
  huggingface: Object.freeze({
    id: 'huggingface',
    label: 'Hugging Face Inference Providers',
    baseUrl: 'https://router.huggingface.co/v1',
    proseModel: 'meta-llama/Llama-3.3-70B-Instruct',
    proseModels: Object.freeze([
      'meta-llama/Llama-3.3-70B-Instruct',
      'google/gemma-3-27b-it'
    ]),
    jsonModel: 'meta-llama/Llama-3.3-70B-Instruct',
    jsonModels: Object.freeze([
      'meta-llama/Llama-3.3-70B-Instruct',
      'google/gemma-3-27b-it'
    ]),
    responseFormat: 'json_object',
    apiKeyEnv: 'HF_TOKEN'
  })
});

/**
 * Centralized application configuration
 */
export const config = {
  // Server
  PORT: process.env.PORT === '0' ? 0 : (Number(process.env.PORT) || 3000),
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
  IS_TEST: process.env.NODE_ENV === 'test',
  ROOT_DIR: PROJECT_ROOT,

  // AI Providers
  AI_PROVIDER: process.env.AI_PROVIDER || 'gemini',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  GEMINI_FALLBACK_MODEL: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite',
  GEMINI_APPRAISAL_MODEL: process.env.GEMINI_APPRAISAL_MODEL || 'gemini-3.1-flash-lite',
  GEMINI_STREAM_TIMEOUT: Number(process.env.GEMINI_STREAM_TIMEOUT) || 18000,
  GEMINI_TRANSLATION_MODEL: process.env.GEMINI_TRANSLATION_MODEL || 'gemini-3.1-flash-lite',
  CLOUD_OSS_PRESET: process.env.CLOUD_OSS_PRESET || '',
  CLOUD_OSS_BASE_URL: process.env.CLOUD_OSS_BASE_URL || '',
  CLOUD_OSS_API_KEY: process.env.CLOUD_OSS_API_KEY || '',
  CLOUD_OSS_MODEL: process.env.CLOUD_OSS_MODEL || '',
  CLOUD_OSS_JSON_MODEL: process.env.CLOUD_OSS_JSON_MODEL || '',
  CLOUD_OSS_RESPONSE_FORMAT: process.env.CLOUD_OSS_RESPONSE_FORMAT || '',
  CLOUD_OSS_PROSE_TIMEOUT: Number(process.env.CLOUD_OSS_PROSE_TIMEOUT) || 2500,
  CLOUD_OSS_JSON_TIMEOUT: Number(process.env.CLOUD_OSS_JSON_TIMEOUT) || 2000,
  AI_STAGE_CHAT_PROSE_PROVIDER: process.env.AI_STAGE_CHAT_PROSE_PROVIDER || '',
  AI_STAGE_CHAT_PROSE_MODEL: process.env.AI_STAGE_CHAT_PROSE_MODEL || '',
  AI_STAGE_STORY_PROSE_PROVIDER: process.env.AI_STAGE_STORY_PROSE_PROVIDER || '',
  AI_STAGE_STORY_PROSE_MODEL: process.env.AI_STAGE_STORY_PROSE_MODEL || '',
  AI_STAGE_DIRECTOR_JSON_PROVIDER: process.env.AI_STAGE_DIRECTOR_JSON_PROVIDER || '',
  AI_STAGE_DIRECTOR_JSON_MODEL: process.env.AI_STAGE_DIRECTOR_JSON_MODEL || '',
  AI_STAGE_APPRAISAL_JSON_PROVIDER: process.env.AI_STAGE_APPRAISAL_JSON_PROVIDER || '',
  AI_STAGE_APPRAISAL_JSON_MODEL: process.env.AI_STAGE_APPRAISAL_JSON_MODEL || '',
  FISH_AUDIO_API_KEY: process.env.FISH_AUDIO_API_KEY || '',
  FISH_AUDIO_BASE_URL: process.env.FISH_AUDIO_BASE_URL || 'https://api.fish.audio',
  FISH_AUDIO_MODEL: process.env.FISH_AUDIO_MODEL || 's2.1-pro-free',
  OLLAMA_URL: process.env.OLLAMA_URL || 'http://localhost:11434',
  OLLAMA_MODEL: process.env.OLLAMA_MODEL || 'qwen2.5:1.5b',
  MEMORY_SERVICE_URL: process.env.MEMORY_SERVICE_URL || 'http://localhost:5001',
  GOOGLE_CLIENT_ID: resolveBackendGoogleClientId(process.env),
  FACEBOOK_APP_ID: process.env.FACEBOOK_APP_ID || '',
  FACEBOOK_APP_SECRET: process.env.FACEBOOK_APP_SECRET || '',
  HF_TOKEN: process.env.HF_TOKEN || '',
  MODAL_GEMMA_ENDPOINT: process.env.MODAL_GEMMA_ENDPOINT || '',
  MODAL_API_KEY: (process.env.MODAL_API_KEY || '').trim(),
  MODAL_MODEL: process.env.MODAL_MODEL || 'gemma-4-thinking',
  MODAL_TIMEOUT: Number(process.env.MODAL_TIMEOUT) || 120000,
  GLM_ENDPOINT_URL: process.env.GLM_ENDPOINT_URL || '',
  GLM_API_KEY: process.env.GLM_API_KEY || '',
  GLM_WEBHOOK_SECRET: process.env.GLM_WEBHOOK_SECRET || '',
  GLM_MODEL: process.env.GLM_MODEL || 'glm-5.3-flash-uncensored-3.05bpw',
  GLM_TIMEOUT: Number(process.env.GLM_TIMEOUT) || 120000,
  GLM_ALLOWED_HOSTS: process.env.GLM_ALLOWED_HOSTS || '.trycloudflare.com',

  // Database & Persistence
  TURSO_DATABASE_URL: process.env.TURSO_DATABASE_URL || '',
  TURSO_AUTH_TOKEN: process.env.TURSO_AUTH_TOKEN || '',
  DB_PATH: './backend/db/characters.json',
  CHARACTERS_DB_PATH: path.join(DB_DIR, 'characters.json'),
  CHATS_DB_PATH: path.join(DB_DIR, 'chats.json'),
  PERSONAS_DB_PATH: path.join(DB_DIR, 'personas.json'),
  MEMORIES_DB_PATH: path.join(DB_DIR, 'memories.json'),

  // Cloudflare R2 Object Storage (S3-compatible, zero egress costs)
  R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID || '',
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID || '',
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY || '',
  R2_BUCKET_NAME: process.env.R2_BUCKET_NAME || 'cai-universe-avatars',
  R2_PUBLIC_URL: process.env.R2_PUBLIC_URL || '',

  // Arize AX OpenTelemetry / OpenInference Tracing (optional; safely no-ops when credentials are unset)
  ARIZE_SPACE_ID: process.env.ARIZE_SPACE_ID || '',
  ARIZE_API_KEY: process.env.ARIZE_API_KEY || '',
  ARIZE_PROJECT_NAME: process.env.ARIZE_PROJECT_NAME || 'my-cai-universe',
  ARIZE_OTLP_ENDPOINT: process.env.ARIZE_OTLP_ENDPOINT || 'https://otlp.arize.com/v1/traces',

  // Security: Allowed wiki domains for scraping
  ALLOWED_DOMAINS: [
    'wikipedia.org',
    'fandom.com',
    'wikibooks.org',
    'wikia.com',
    'wiki.gg',
    'miraheze.org'
  ],

  // Story Mode & Bounded Wiki Universe Crawler Limits
  WIKI_MAX_CAST_DISCOVER: 24,
  WIKI_MAX_CAST_COMPILE: 15,
  WIKI_MAX_ARCS: 10,
  WIKI_MAX_LORE_DISCOVER: 12,
  WIKI_CRAWL_CONCURRENCY: 3,

  // Limits
  MAX_MESSAGE_LENGTH: 4000,
  MAX_MEMORY_MESSAGES: 60,
  CONTEXT_HISTORY_TOKEN_BUDGET: Number(process.env.CONTEXT_HISTORY_TOKEN_BUDGET) || 3200,
  CONTEXT_SUMMARY_TOKEN_BUDGET: Number(process.env.CONTEXT_SUMMARY_TOKEN_BUDGET) || 600,
  CONTEXT_PIN_TOKEN_BUDGET: Number(process.env.CONTEXT_PIN_TOKEN_BUDGET) || 500,
  CONTEXT_MAX_PINNED_MESSAGES: Number(process.env.CONTEXT_MAX_PINNED_MESSAGES) || 6,
  CONTEXT_MAX_PIN_CHARS: Number(process.env.CONTEXT_MAX_PIN_CHARS) || 320,
  CONTEXT_UNSUMMARIZED_TAIL_MESSAGES: Number(process.env.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES) || 10,
  SUMMARY_MIN_MESSAGES: Number(process.env.SUMMARY_MIN_MESSAGES) || 24,
  SUMMARY_STEP_MESSAGES: Number(process.env.SUMMARY_STEP_MESSAGES) || 12,
  SUMMARY_MAX_DELTA_CHARS: Number(process.env.SUMMARY_MAX_DELTA_CHARS) || 15000,
  SUMMARY_MAX_MSG_CHARS: Number(process.env.SUMMARY_MAX_MSG_CHARS) || 350,
  WIKI_TIMEOUT: 15000, // 15 seconds
  AI_TIMEOUT: 30000,   // 30 seconds

  // Optional AI Stage Sampling Profile Overrides (env-configurable)
  AI_SAMPLING_PROFILES_JSON: process.env.AI_SAMPLING_PROFILES_JSON || '',

  // Administrator Configuration (configured strictly via environment variables)
  ADMIN_USERNAMES: (process.env.ADMIN_USERNAMES || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean),
  ADMIN_EMAILS: (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean),

  // Authentication & Security (Fail-closed: dev key allowed ONLY if explicitly development or test)
  JWT_SECRET: process.env.JWT_SECRET || (
    (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')
      ? 'cai-universe-local-dev-jwt-key-never-use-in-production'
      : (() => { throw new Error('FATAL: JWT_SECRET environment variable is required unless NODE_ENV is explicitly set to development or test.'); })()
  ),

  // CORS
  CORS_ORIGINS: [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3001'
  ]
};

/**
 * Immutable canonical reserved usernames across universe authentication and characters
 */
export const RESERVED_USERNAMES = Object.freeze(new Set([
  'community', 'system', 'admin', 'administrator', 'moderator',
  'root', 'support', 'kazuken', 'guest', 'you', 'universe'
]));

export function isAdminIdentity(username = '', email = '') {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  return (
    (cleanUser && config.ADMIN_USERNAMES.includes(cleanUser)) ||
    (cleanEmail && config.ADMIN_EMAILS.includes(cleanEmail))
  );
}

/**
 * Validate required environment variables
 */
export function validateEnvironment() {
  const required = ['GEMINI_API_KEY'];
  const warnings = [];

  required.forEach(key => {
    if (!process.env[key]) {
      warnings.push(`Missing environment variable: ${key} (required for Gemini AI)`);
    }
  });

  if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
    warnings.push('JWT_SECRET environment variable is not defined in production! Set a custom JWT_SECRET to protect user session integrity.');
  }

  if (warnings.length > 0) {
    console.warn('[CONFIG WARNINGS]');
    warnings.forEach(warning => console.warn(`  - ${warning}`));
  }

  return warnings.length === 0;
}

const SAMPLING_ENV_FIELDS = Object.freeze([
  ['TEMPERATURE', 'temperature'],
  ['TOP_P', 'topP'],
  ['TOP_K', 'topK'],
  ['PRESENCE_PENALTY', 'presencePenalty'],
  ['FREQUENCY_PENALTY', 'frequencyPenalty'],
  ['MAX_OUTPUT_TOKENS', 'maxOutputTokens'],
  ['THINKING_LEVEL', 'thinkingLevel'],
  ['THINKING_BUDGET', 'thinkingBudget']
]);

/**
 * Read optional environment overrides for a named stage sampling profile.
 * Supports both AI_SAMPLING_PROFILES_JSON and per-field env vars such as:
 *   AI_PROFILE_CHAT_PROSE_TEMPERATURE=0.95
 *   AI_PROFILE_DIRECTOR_JSON_MAX_OUTPUT_TOKENS=700
 */
export function getSamplingProfileEnvOverrides(profileName, env = process.env) {
  if (!profileName || typeof profileName !== 'string' || !env) return {};
  const overrides = {};

  const rawJson = typeof env.AI_SAMPLING_PROFILES_JSON === 'string'
    ? env.AI_SAMPLING_PROFILES_JSON.trim()
    : '';
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === 'object' && parsed[profileName] && typeof parsed[profileName] === 'object') {
        Object.assign(overrides, parsed[profileName]);
      }
    } catch {
      // Ignore malformed JSON env override so generation stays resilient
    }
  }

  const prefix = `AI_PROFILE_${profileName.toUpperCase()}_`;
  for (const [suffix, field] of SAMPLING_ENV_FIELDS) {
    const raw = env[`${prefix}${suffix}`];
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      overrides[field] = String(raw).trim();
    }
  }

  return overrides;
}

