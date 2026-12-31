import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { CLOUD_OSS_PRESETS } from '../backend/config/index.js';
import {
  AIGateway,
  aiGateway,
  ALLOWED_PROVIDERS,
  STAGE_NAMES,
  resolveCloudOssConfig,
  isCloudOssConfigured,
  resolveStageRoute,
  resolveProviderForCharacter,
  resolveModel,
  defaultTimeoutFor
} from '../backend/ai/index.js';
import { OpenAICompatiblePort, cloudOssProvider } from '../backend/ai/providers/index.js';
import { StoryDirectorService } from '../backend/services/story-director.service.js';
import { AppraisalService } from '../backend/services/appraisal.service.js';

function clearCloudOssEnv() {
  for (const key of [
    'AI_PROVIDER',
    'CLOUD_OSS_PRESET',
    'CLOUD_OSS_BASE_URL',
    'CLOUD_OSS_API_KEY',
    'CLOUD_OSS_MODEL',
    'CLOUD_OSS_JSON_MODEL',
    'CLOUD_OSS_RESPONSE_FORMAT',
    'CLOUD_OSS_PROSE_TIMEOUT',
    'CLOUD_OSS_JSON_TIMEOUT',
    'GROQ_API_KEY',
    'CEREBRAS_API_KEY',
    'OPENROUTER_API_KEY',
    'HF_TOKEN',
    'MODAL_GEMMA_ENDPOINT',
    'MODAL_ENDPOINT_URL',
    'MODAL_GEMMA_URL',
    'AI_STAGE_CHAT_PROSE_PROVIDER',
    'AI_STAGE_CHAT_PROSE_MODEL',
    'AI_STAGE_STORY_PROSE_PROVIDER',
    'AI_STAGE_STORY_PROSE_MODEL',
    'AI_STAGE_DIRECTOR_JSON_PROVIDER',
    'AI_STAGE_DIRECTOR_JSON_MODEL',
    'AI_STAGE_APPRAISAL_JSON_PROVIDER',
    'AI_STAGE_APPRAISAL_JSON_MODEL'
  ]) {
    delete process.env[key];
  }
}

async function startMockServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

describe('Cloud OSS Port — Registration, Presets & Default Baseline', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearCloudOssEnv();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('registers cloud_oss in ALLOWED_PROVIDERS and aiGateway alongside existing ports', () => {
    assert.ok(ALLOWED_PROVIDERS.includes('cloud_oss'));
    assert.equal(ALLOWED_PROVIDERS[0], 'gemini');
    assert.ok(aiGateway.providers.has('cloud_oss'));
    assert.strictEqual(aiGateway.providers.get('cloud_oss'), cloudOssProvider);
    assert.ok(cloudOssProvider instanceof OpenAICompatiblePort);
  });

  it('exposes documented fast free-tier presets for Groq, Cerebras, OpenRouter :free, and Hugging Face', () => {
    assert.equal(CLOUD_OSS_PRESETS.groq.proseModel, 'llama-3.3-70b-versatile');
    assert.equal(CLOUD_OSS_PRESETS.groq.jsonModel, 'llama-3.1-8b-instant');
    assert.ok(CLOUD_OSS_PRESETS.groq.proseModels.includes('qwen/qwen3-32b'));

    assert.equal(CLOUD_OSS_PRESETS.cerebras.proseModel, 'llama-3.3-70b');
    assert.ok(CLOUD_OSS_PRESETS.cerebras.proseModels.includes('qwen-3-32b'));
    assert.equal(CLOUD_OSS_PRESETS.cerebras.responseFormat, 'json_schema');

    assert.equal(CLOUD_OSS_PRESETS.openrouter.proseModel, 'meta-llama/llama-3.3-70b-instruct:free');
    assert.ok(CLOUD_OSS_PRESETS.openrouter.proseModels.includes('google/gemma-3-27b-it:free'));
    assert.ok(CLOUD_OSS_PRESETS.openrouter.proseModels.includes('mistralai/mistral-small-3.1-24b-instruct:free'));

    assert.equal(CLOUD_OSS_PRESETS.huggingface.proseModel, 'meta-llama/Llama-3.3-70B-Instruct');
    assert.ok(CLOUD_OSS_PRESETS.huggingface.proseModels.includes('google/gemma-3-27b-it'));
  });

  it('keeps gemini-3.5-flash-lite and gemini-3.1-flash-lite as default baseline when cloud_oss is unconfigured', () => {
    assert.equal(isCloudOssConfigured(), false);
    assert.equal(resolveStageRoute('chat_prose').provider, 'gemini');
    assert.equal(resolveStageRoute('chat_prose').model, 'gemini-3.5-flash-lite');
    assert.equal(resolveStageRoute('story_prose').provider, 'gemini');
    assert.equal(resolveStageRoute('story_prose').model, 'gemini-3.5-flash-lite');
    assert.equal(resolveStageRoute('director_json').provider, 'gemini');
    assert.equal(resolveStageRoute('director_json').model, 'gemini-3.1-flash-lite');
    assert.equal(resolveStageRoute('appraisal_json').provider, 'gemini');
    assert.equal(resolveStageRoute('appraisal_json').model, 'gemini-3.1-flash-lite');
  });

  it('reuses HF_TOKEN as credential fallback for Hugging Face Inference Providers', () => {
    process.env.HF_TOKEN = 'hf_test_token_123456';
    const cfg = resolveCloudOssConfig();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.preset, 'huggingface');
    assert.equal(cfg.baseUrl, 'https://router.huggingface.co/v1');
    assert.equal(cfg.apiKey, 'hf_test_token_123456');
    assert.equal(cfg.proseModel, 'meta-llama/Llama-3.3-70B-Instruct');

    // Placeholder HF_TOKEN does not count as configured
    process.env.HF_TOKEN = 'your_huggingface_write_token_here';
    assert.equal(isCloudOssConfigured(), false);
  });

  it('enforces fast-failover default timeouts for cloud_oss prose (2500ms) and JSON (2000ms)', () => {
    assert.equal(defaultTimeoutFor('cloud_oss'), 2500);
    assert.equal(defaultTimeoutFor('cloud_oss', { task: 'appraisal' }), 2000);
    assert.equal(defaultTimeoutFor('cloud_oss', { task: 'director' }), 2000);
    assert.equal(defaultTimeoutFor('cloud_oss', { schema: { type: 'object' } }), 2000);
    assert.equal(resolveModel({ provider: 'cloud_oss', task: 'chat' }), 'llama-3.3-70b-versatile');
    assert.equal(resolveModel({ provider: 'cloud_oss', task: 'appraisal' }), 'llama-3.1-8b-instant');
  });

  it('honors explicit cloud_oss and gemini requests for Kana Arima even when Modal endpoint is set', () => {
    process.env.MODAL_GEMMA_ENDPOINT = 'https://cai-universe--gemma4-fastapi.modal.run';
    const kana = { id: '1766394139616', name: 'Kana Arima' };
    assert.equal(resolveProviderForCharacter(kana), 'modal_gemma');
    assert.equal(resolveProviderForCharacter(kana, 'cloud_oss'), 'cloud_oss');
    assert.equal(resolveProviderForCharacter(kana, 'gemini'), 'gemini');
    assert.equal(resolveStageRoute('chat_prose', { character: kana, requestedProvider: 'cloud_oss' }).provider, 'cloud_oss');
    assert.equal(resolveStageRoute('chat_prose', { character: kana, requestedProvider: 'gemini' }).provider, 'gemini');
  });
});

describe('Cloud OSS Port — HTTP Chat, SSE Streaming, Structured JSON & Secret Redaction', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearCloudOssEnv();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('streams SSE prose and completes generateChat and generateRaw with json_object and json_schema', async () => {
    const receivedBodies = [];
    const receivedAuth = [];

    const mock = await startMockServer(async (req, res) => {
      receivedAuth.push(req.headers.authorization);
      let bodyStr = '';
      for await (const chunk of req) bodyStr += chunk;
      const body = JSON.parse(bodyStr);
      receivedBodies.push(body);

      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"*Smiles softly.* "}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"Gojo: \\"Nice timing.\\""}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (body.response_format) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ beatType: 'none', ok: true }) } }]
        }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '*Tilts head.* "Ready when you are."' } }]
      }));
    });

    try {
      process.env.CLOUD_OSS_PRESET = 'groq';
      process.env.CLOUD_OSS_BASE_URL = mock.baseUrl;
      process.env.CLOUD_OSS_API_KEY = 'gsk_super_secret_test_key';

      const port = new OpenAICompatiblePort();
      const character = { name: 'Satoru Gojo', personality: 'Playful sorcerer' };

      // 1. generateChat
      const reply = await port.generateChat(character, 'Hello!', [], {});
      assert.equal(reply, '*Tilts head.* "Ready when you are."');

      // 2. generateChatStream (SSE)
      const tokens = [];
      for await (const tok of port.generateChatStream(character, 'Hello!', [], {})) {
        tokens.push(tok);
      }
      assert.equal(tokens.join(''), '*Smiles softly.* Gojo: "Nice timing."');

      // 3. generateRaw with json_object (Groq default)
      const rawGroq = await port.generateRaw({
        prompt: 'Return director beat.',
        schema: { type: 'object', properties: { beatType: { type: 'string' } } }
      });
      assert.deepEqual(JSON.parse(rawGroq), { beatType: 'none', ok: true });
      assert.deepEqual(receivedBodies[2].response_format, { type: 'json_object' });

      // 4. generateRaw with json_schema (Cerebras preset)
      process.env.CLOUD_OSS_PRESET = 'cerebras';
      const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
      const rawCerebras = await port.generateRaw({
        prompt: 'Evaluate scene.',
        schema
      });
      assert.deepEqual(JSON.parse(rawCerebras), { beatType: 'none', ok: true });
      assert.equal(receivedBodies[3].response_format.type, 'json_schema');
      assert.deepEqual(receivedBodies[3].response_format.json_schema.schema, schema);

      assert.ok(receivedAuth.every(a => a === 'Bearer gsk_super_secret_test_key'));
    } finally {
      await mock.close();
    }
  });

  it('rejects cross-origin redirects on all Cloud OSS requests and accepts direct responses', async () => {
    let unexpectedRequests = 0;
    const destination = await startMockServer((req, res) => {
      unexpectedRequests++;
      req.resume();
      res.end(JSON.stringify({ choices: [{ message: { content: 'Fixture reply' } }] }));
    });
    let redirect = true;
    const direct = await startMockServer((req, res) => {
      req.resume();
      if (redirect) {
        res.writeHead(307, { Location: `${destination.baseUrl}/chat/completions` });
        res.end();
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { content: 'Fixture reply' } }] }));
    });
    try {
      process.env.CLOUD_OSS_PRESET = 'groq';
      process.env.CLOUD_OSS_BASE_URL = direct.baseUrl;
      process.env.CLOUD_OSS_API_KEY = 'fixture-key';
      const port = new OpenAICompatiblePort();
      const character = { name: 'Fixture' };
      const results = await Promise.allSettled([
        port.generateChat(character, 'Fixture prompt'),
        port.generateRaw({ prompt: 'Fixture prompt', schema: { type: 'object' } }),
        (async () => {
          for await (const token of port.generateChatStream(character, 'Fixture prompt')) {
            assert.fail(`Unexpected stream token: ${token}`);
          }
        })()
      ]);
      assert.equal(unexpectedRequests, 0);
      for (const result of results) {
        assert.equal(result.status, 'rejected');
        assert.equal(result.reason.status, 503);
      }
      redirect = false;
      assert.equal(await port.generateChat(character, 'Fixture prompt'), 'Fixture reply');
      assert.equal(unexpectedRequests, 0);
    } finally {
      await direct.close();
      await destination.close();
    }
  });

  it('redacts API keys and HF_TOKEN from upstream error messages', async () => {
    const secret = 'hf_live_secret_do_not_log_999';
    const mock = await startMockServer((req, res) => {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end(`Invalid request using Bearer ${secret} and token=${secret}`);
    });

    try {
      process.env.CLOUD_OSS_PRESET = 'huggingface';
      process.env.CLOUD_OSS_BASE_URL = mock.baseUrl;
      process.env.HF_TOKEN = secret;

      const port = new OpenAICompatiblePort();
      await assert.rejects(
        () => port.generateChat({ name: 'Kana' }, 'Hi', [], {}),
        (err) => {
          assert.ok(!err.message.includes(secret), 'Error message must never leak HF_TOKEN');
          assert.ok(err.message.includes('[REDACTED]'));
          return true;
        }
      );
    } finally {
      await mock.close();
    }
  });
});

describe('Cloud OSS Port — Fast Failover, Budget & Per-Stage Service Integration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    clearCloudOssEnv();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('fails over immediately from cloud_oss to gemini on HTTP 429, HTTP 503, and first-token timeout within 5s budget', async () => {
    let mode = '429';
    const mock = await startMockServer(async (req, res) => {
      if (mode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end('{"error":"rate limit"}');
        return;
      }
      if (mode === '503') {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('upstream unavailable');
        return;
      }
      if (mode === 'stall') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n');
        // Intentionally stall past the first-token timeout
        setTimeout(() => { try { res.end(); } catch {} }, 1500);
        return;
      }
    });

    try {
      process.env.CLOUD_OSS_PRESET = 'groq';
      process.env.CLOUD_OSS_BASE_URL = mock.baseUrl;
      process.env.CLOUD_OSS_API_KEY = 'gsk_test_key';
      process.env.CLOUD_OSS_PROSE_TIMEOUT = '120';

      const geminiOptionsSeen = [];
      const gw = new AIGateway({
        ports: {
          cloud_oss: new OpenAICompatiblePort(),
          gemini: {
            async *generateChatStream(_char, _msg, _mem, opts) {
              geminiOptionsSeen.push(opts);
              yield 'Gemini fallback stream.';
            },
            async generateChat(_char, _msg, _mem, opts) {
              geminiOptionsSeen.push(opts);
              return 'Gemini fallback chat.';
            }
          }
        }
      });

      for (const testMode of ['429', '503', 'stall']) {
        mode = testMode;
        const started = Date.now();
        const tokens = [];
        for await (const tok of gw.chatStream(
          { name: 'Kana Arima' },
          'Hello',
          [],
          { provider: 'cloud_oss', modelOverride: 'llama-3.3-70b-versatile' }
        )) {
          tokens.push(tok);
        }
        const elapsed = Date.now() - started;
        assert.equal(tokens.join(''), 'Gemini fallback stream.', `Mode ${testMode} must fall back to gemini`);
        assert.ok(elapsed < 5000, `Failover in mode ${testMode} exceeded 5s budget (${elapsed}ms)`);
      }

      // Ensure primary cloud_oss modelOverride was cleared before invoking Gemini fallback
      assert.equal(geminiOptionsSeen.length, 3);
      for (const opts of geminiOptionsSeen) {
        assert.equal(opts.provider, 'gemini');
        assert.equal(opts.modelOverride, undefined);
      }
    } finally {
      await mock.close();
    }
  });

  it('never fails over mid-stream after first token has yielded (hasYielded guard)', async () => {
    let geminiCalled = false;
    const gw = new AIGateway({
      ports: {
        cloud_oss: {
          async *generateChatStream() {
            yield 'First token ';
            throw new Error('Upstream reset mid-stream');
          }
        },
        gemini: {
          async *generateChatStream() {
            geminiCalled = true;
            yield 'Should not run';
          }
        }
      }
    });

    const tokens = [];
    await assert.rejects(async () => {
      for await (const tok of gw.chatStream({ name: 'Gojo' }, 'Hi', [], { provider: 'cloud_oss' })) {
        tokens.push(tok);
      }
    });
    assert.deepEqual(tokens, ['First token ']);
    assert.equal(geminiCalled, false);
  });

  it('falls back from gemini to cloud_oss when cloud_oss is configured instead of localhost ollama', async () => {
    process.env.CLOUD_OSS_PRESET = 'groq';
    process.env.CLOUD_OSS_API_KEY = 'gsk_configured_key';

    let ollamaCalled = false;
    let cloudOssCalled = false;
    const gw = new AIGateway({
      ports: {
        gemini: {
          async *generateChatStream() {
            yield* [];
            throw new Error('Gemini 503');
          },
          async generateRaw() {
            throw new Error('Gemini structured 503');
          }
        },
        cloud_oss: {
          async *generateChatStream() {
            cloudOssCalled = true;
            yield 'Cloud OSS fallback prose';
          },
          async generateRaw() {
            cloudOssCalled = true;
            return '{"ok":true}';
          }
        },
        ollama: {
          async generateChat() {
            ollamaCalled = true;
            return 'Ollama should not be called';
          },
          async generateRaw() {
            ollamaCalled = true;
            return '{"ok":false}';
          }
        }
      }
    });

    const tokens = [];
    for await (const tok of gw.chatStream({ name: 'Gojo' }, 'Hi', [], { provider: 'gemini' })) {
      tokens.push(tok);
    }
    assert.equal(tokens.join(''), 'Cloud OSS fallback prose');
    assert.equal(cloudOssCalled, true);
    assert.equal(ollamaCalled, false);

    const structured = await gw.generateStructured({
      provider: 'gemini',
      task: 'appraisal',
      prompt: 'Evaluate'
    });
    assert.deepEqual(structured, { ok: true });
    assert.equal(ollamaCalled, false);
  });

  it('generateStructured falls back from cloud_oss to gemini on malformed JSON or 429', async () => {
    let primaryBehavior = 'bad_json';
    const gw = new AIGateway({
      ports: {
        cloud_oss: {
          async generateRaw() {
            if (primaryBehavior === 'bad_json') return 'not valid json {{{';
            const err = new Error('HTTP 429');
            err.status = 429;
            throw err;
          }
        },
        gemini: {
          async generateRaw({ model }) {
            return JSON.stringify({ fallbackModel: model, valid: true });
          }
        }
      }
    });

    const res1 = await gw.generateStructured({
      provider: 'cloud_oss',
      task: 'director',
      prompt: 'Plan beat'
    });
    assert.deepEqual(res1, { fallbackModel: 'gemini-3.1-flash-lite', valid: true });

    primaryBehavior = '429';
    const res2 = await gw.generateStructured({
      provider: 'cloud_oss',
      task: 'appraisal',
      prompt: 'Appraise'
    });
    assert.deepEqual(res2, { fallbackModel: 'gemini-3.1-flash-lite', valid: true });
  });

  it('resolves per-stage routes and drives StoryDirectorService and AppraisalService without hardcoded provider branches', async () => {
    assert.deepEqual([...STAGE_NAMES], ['chat_prose', 'story_prose', 'director_json', 'appraisal_json']);

    process.env.CLOUD_OSS_PRESET = 'groq';
    process.env.CLOUD_OSS_API_KEY = 'gsk_stage_test';
    process.env.AI_STAGE_CHAT_PROSE_PROVIDER = 'cloud_oss';
    process.env.AI_STAGE_CHAT_PROSE_MODEL = 'qwen/qwen3-32b';
    process.env.AI_STAGE_STORY_PROSE_PROVIDER = 'cloud_oss';
    process.env.AI_STAGE_DIRECTOR_JSON_PROVIDER = 'cloud_oss';
    process.env.AI_STAGE_DIRECTOR_JSON_MODEL = 'llama-3.1-8b-instant';
    process.env.AI_STAGE_APPRAISAL_JSON_PROVIDER = 'gemini';
    process.env.AI_STAGE_APPRAISAL_JSON_MODEL = 'gemini-3.1-flash-lite';

    assert.equal(resolveStageRoute('chat_prose').provider, 'cloud_oss');
    assert.equal(resolveStageRoute('chat_prose').model, 'qwen/qwen3-32b');
    assert.equal(resolveStageRoute('story_prose').provider, 'cloud_oss');
    assert.equal(resolveStageRoute('director_json').provider, 'cloud_oss');
    assert.equal(resolveStageRoute('director_json').model, 'llama-3.1-8b-instant');
    assert.equal(resolveStageRoute('director_json').timeout, 2000);
    assert.equal(resolveStageRoute('appraisal_json').provider, 'gemini');
    assert.equal(resolveStageRoute('appraisal_json').model, 'gemini-3.1-flash-lite');

    // Verify StoryDirectorService routes through resolveStageRoute('director_json')
    const directorCalls = [];
    const director = new StoryDirectorService({
      ai: {
        async generateStructured(params) {
          directorCalls.push(params);
          return {
            beatType: 'world_event',
            label: 'Signal Flicker',
            activatedCastIds: [],
            eventHook: null,
            directorDirective: 'The neon sign flickers overhead.',
            triggeredMilestone: null,
            divergenceDelta: 0,
            tensionDelta: 5
          };
        }
      }
    });

    const story = {
      id: 'story_1',
      title: 'Neon Ward',
      worldPremise: 'Rainy cyberpunk ward',
      cast: [{ id: 'c1', name: 'Kana', role: 'actor' }],
      arcs: [{ id: 'arc_1', title: 'Opening', canonMilestones: [] }]
    };
    const state = director.initStoryState(story, { startingArcId: 'arc_1' });
    state.turnsSinceLastBeat = 5;

    await director.evaluateStoryBeat({
      story,
      session: { storyConfig: {} },
      storyState: state,
      userText: 'I step into the alley and call out.',
      recentHistory: [],
      provider: 'gemini'
    });

    assert.equal(directorCalls.length, 1);
    assert.equal(directorCalls[0].provider, 'cloud_oss');
    assert.equal(directorCalls[0].model, 'llama-3.1-8b-instant');
    assert.equal(directorCalls[0].timeout, 2000);

    // Verify AppraisalService routes through resolveStageRoute('appraisal_json')
    process.env.AI_STAGE_APPRAISAL_JSON_PROVIDER = 'cloud_oss';
    process.env.AI_STAGE_APPRAISAL_JSON_MODEL = 'llama-3.1-8b-instant';
    const origCloudPort = aiGateway.providers.get('cloud_oss');
    const appraisalCalls = [];
    aiGateway.registerProvider('cloud_oss', {
      async generateRaw(params) {
        appraisalCalls.push(params);
        return JSON.stringify({
          intent: 'affection_or_support',
          userEffort: 'meaningful',
          contextStakes: 'shared_moment',
          evidence: 'I brought you warm tea.',
          reason: 'Brought warm tea.',
          mood: 'Warm',
          intensity: 0.4,
          affinityDelta: 2,
          trustDelta: 1,
          strainDelta: -2
        });
      }
    });

    try {
      const appraiser = new AppraisalService();
      const result = await appraiser.appraise({
        character: { name: 'Kana Arima' },
        session: { provider: 'cloud_oss', affinity: 10, trust: 10, strain: 5, relationshipStage: 'Friend', relationshipMood: 'Calm' },
        userText: 'I brought you warm tea.',
        history: [],
        memories: []
      });
      assert.ok(result, 'AppraisalService should return validated appraisal from cloud_oss');
      assert.equal(result.mood, 'Warm');
      assert.equal(appraisalCalls.length, 1);
      assert.equal(appraisalCalls[0].model, 'llama-3.1-8b-instant');
      assert.equal(appraisalCalls[0].timeout, 2000);
    } finally {
      aiGateway.registerProvider('cloud_oss', origCloudPort);
    }
  });
});
