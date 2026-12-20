import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  AIGateway,
  PERMISSIVE_SAFETY_SETTINGS,
  STAGE_PROFILE_NAMES,
  STAGE_SAMPLING_PROFILES,
  resolveSamplingProfile,
  clampSamplingParams
} from '../backend/ai/ai-gateway.js';
import {
  GeminiPort,
  getGeminiModelCapabilities,
  buildGeminiConfig
} from '../backend/ai/providers/gemini.js';
import {
  OllamaPort,
  buildOllamaOptions
} from '../backend/ai/providers/ollama.js';
import { StoryDirectorService } from '../backend/services/story-director.service.js';
import { AppraisalService } from '../backend/services/appraisal.service.js';

describe('Stage Sampling Profiles — Registry, Resolution, Regenerate & Env Overrides', () => {
  it('defines all four required stage profiles with complete sampling and thinking fields', () => {
    assert.deepEqual(STAGE_PROFILE_NAMES, ['chat_prose', 'story_prose', 'director_json', 'appraisal_json']);

    for (const name of STAGE_PROFILE_NAMES) {
      const profile = resolveSamplingProfile({ profile: name, env: {} });
      assert.equal(profile.profile, name);
      assert.equal(typeof profile.temperature, 'number');
      assert.equal(typeof profile.topP, 'number');
      assert.equal(typeof profile.topK, 'number');
      assert.equal(typeof profile.presencePenalty, 'number');
      assert.equal(typeof profile.frequencyPenalty, 'number');
      assert.equal(typeof profile.maxOutputTokens, 'number');
      assert.ok(profile.maxOutputTokens > 0);
      assert.ok(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'].includes(profile.thinkingLevel));
      assert.equal(typeof profile.thinkingBudget, 'number');
      assert.ok(profile.thinkingBudget >= 0);
    }

    // Latency budget guardrails: prose & appraisal default to minimal/disabled thinking; director is bounded
    assert.equal(STAGE_SAMPLING_PROFILES.chat_prose.thinkingLevel, 'MINIMAL');
    assert.equal(STAGE_SAMPLING_PROFILES.chat_prose.thinkingBudget, 0);
    assert.equal(STAGE_SAMPLING_PROFILES.story_prose.thinkingLevel, 'MINIMAL');
    assert.equal(STAGE_SAMPLING_PROFILES.story_prose.thinkingBudget, 0);
    assert.equal(STAGE_SAMPLING_PROFILES.appraisal_json.thinkingLevel, 'MINIMAL');
    assert.equal(STAGE_SAMPLING_PROFILES.appraisal_json.thinkingBudget, 0);
    assert.equal(STAGE_SAMPLING_PROFILES.director_json.thinkingLevel, 'LOW');
    assert.ok(STAGE_SAMPLING_PROFILES.director_json.thinkingBudget > 0 && STAGE_SAMPLING_PROFILES.director_json.thinkingBudget <= 512);
  });

  it('applies regenerate diversity boosts cleanly and clamps out-of-range values', () => {
    const normal = resolveSamplingProfile({ profile: 'chat_prose', isRegenerate: false, env: {} });
    const regen = resolveSamplingProfile({ profile: 'chat_prose', isRegenerate: true, env: {} });

    assert.ok(regen.temperature > normal.temperature, 'regenerate must raise temperature');
    assert.ok(regen.topP > normal.topP, 'regenerate must raise topP');
    assert.ok(regen.topK > normal.topK, 'regenerate must raise topK');
    assert.ok(regen.presencePenalty > normal.presencePenalty, 'regenerate must raise presencePenalty');
    assert.ok(regen.frequencyPenalty > normal.frequencyPenalty, 'regenerate must raise frequencyPenalty');

    const clamped = clampSamplingParams({
      temperature: 99,
      topP: 5,
      topK: 9999,
      presencePenalty: 5,
      frequencyPenalty: -5,
      maxOutputTokens: -10,
      thinkingBudget: -42
    });
    assert.equal(clamped.temperature, 2);
    assert.equal(clamped.topP, 1);
    assert.equal(clamped.topK, 100);
    assert.equal(clamped.presencePenalty, 1.99);
    assert.equal(clamped.frequencyPenalty, -1.99);
    assert.equal(clamped.maxOutputTokens, 1);
    assert.equal(clamped.thinkingBudget, 0);
  });

  it('maps caller reasoningLevel (off/low/medium/high) to thinkingLevel and thinkingBudget', () => {
    const off = resolveSamplingProfile({ profile: 'director_json', reasoningLevel: 'off', env: {} });
    const low = resolveSamplingProfile({ profile: 'chat_prose', reasoningLevel: 'low', env: {} });
    const med = resolveSamplingProfile({ profile: 'director_json', reasoningLevel: 'medium', env: {} });
    const high = resolveSamplingProfile({ profile: 'story_prose', reasoningLevel: 'high', env: {} });

    assert.equal(off.thinkingLevel, 'MINIMAL');
    assert.equal(off.thinkingBudget, 0);
    assert.equal(low.thinkingLevel, 'LOW');
    assert.equal(low.thinkingBudget, 256);
    assert.equal(med.thinkingLevel, 'MEDIUM');
    assert.equal(med.thinkingBudget, 512);
    assert.equal(high.thinkingLevel, 'HIGH');
    assert.equal(high.thinkingBudget, 1024);
  });

  it('supports optional environment overrides via per-field env vars and AI_SAMPLING_PROFILES_JSON', () => {
    const resolved = resolveSamplingProfile({
      profile: 'story_prose',
      env: {
        AI_SAMPLING_PROFILES_JSON: JSON.stringify({
          story_prose: { temperature: 0.77, maxOutputTokens: 1200 }
        }),
        AI_PROFILE_STORY_PROSE_TOP_K: '60',
        AI_PROFILE_STORY_PROSE_THINKING_LEVEL: 'LOW'
      }
    });

    assert.equal(resolved.temperature, 0.77);
    assert.equal(resolved.maxOutputTokens, 1200);
    assert.equal(resolved.topK, 60);
    assert.equal(resolved.thinkingLevel, 'LOW');
    assert.equal(resolved.thinkingBudget, 256);
  });
});

describe('AIGateway — Profile Resolution & Forwarding across Chat, Stream, Text, Structured', () => {
  it('forwards chat_prose and story_prose sampling & thinking options in chat and chatStream', async () => {
    const capturedChat = [];
    const capturedStream = [];
    const gw = new AIGateway({
      ports: {
        gemini: {
          async generateChat(_char, _msg, _mem, opts) {
            capturedChat.push(opts);
            return 'ok';
          },
          async *generateChatStream(_char, _msg, _mem, opts) {
            capturedStream.push(opts);
            yield 'ok';
          }
        }
      }
    });

    await gw.chat({ name: 'Gojo' }, 'Hey', [], { provider: 'gemini' });
    await gw.chat({ name: 'Oshi no Ko', mode: 'story' }, 'Continue', [], {
      provider: 'gemini',
      storyMode: true,
      isRegenerate: true
    });

    for await (const _ of gw.chatStream({ name: 'Gojo' }, 'Stream me', [], {
      provider: 'gemini',
      reasoningLevel: 'low'
    })) {
      // consume stream
    }

    assert.equal(capturedChat[0].samplingProfile, 'chat_prose');
    assert.equal(capturedChat[0].temperature, STAGE_SAMPLING_PROFILES.chat_prose.temperature);
    assert.equal(capturedChat[0].topP, STAGE_SAMPLING_PROFILES.chat_prose.topP);
    assert.equal(capturedChat[0].topK, STAGE_SAMPLING_PROFILES.chat_prose.topK);
    assert.equal(capturedChat[0].presencePenalty, STAGE_SAMPLING_PROFILES.chat_prose.presencePenalty);
    assert.equal(capturedChat[0].frequencyPenalty, STAGE_SAMPLING_PROFILES.chat_prose.frequencyPenalty);
    assert.equal(capturedChat[0].maxOutputTokens, STAGE_SAMPLING_PROFILES.chat_prose.maxOutputTokens);
    assert.deepEqual(capturedChat[0].thinkingConfig, { thinkingLevel: 'MINIMAL', thinkingBudget: 0 });

    assert.equal(capturedChat[1].samplingProfile, 'story_prose');
    assert.ok(capturedChat[1].temperature > STAGE_SAMPLING_PROFILES.story_prose.temperature);

    assert.equal(capturedStream[0].samplingProfile, 'chat_prose');
    assert.deepEqual(capturedStream[0].thinkingConfig, { thinkingLevel: 'LOW', thinkingBudget: 256 });
  });

  it('forwards director_json and appraisal_json profiles in generateStructured and preserves generateText defaults', async () => {
    const rawCalls = [];
    const gw = new AIGateway({
      ports: {
        gemini: {
          async generateRaw(params) {
            rawCalls.push(params);
            return params.schema ? '{"ok":true}' : 'plain text';
          }
        }
      }
    });

    const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
    await gw.generateStructured({
      provider: 'gemini',
      profile: 'director_json',
      prompt: 'Plan beat',
      schema
    });
    await gw.generateStructured({
      provider: 'gemini',
      profile: 'appraisal_json',
      prompt: 'Appraise turn',
      schema
    });
    await gw.generateText({
      provider: 'gemini',
      task: 'translation',
      prompt: 'Translate'
    });

    assert.equal(rawCalls[0].samplingProfile, 'director_json');
    assert.equal(rawCalls[0].temperature, STAGE_SAMPLING_PROFILES.director_json.temperature);
    assert.equal(rawCalls[0].maxOutputTokens, STAGE_SAMPLING_PROFILES.director_json.maxOutputTokens);
    assert.deepEqual(rawCalls[0].thinkingConfig, { thinkingLevel: 'LOW', thinkingBudget: 256 });

    assert.equal(rawCalls[1].samplingProfile, 'appraisal_json');
    assert.equal(rawCalls[1].temperature, STAGE_SAMPLING_PROFILES.appraisal_json.temperature);
    assert.equal(rawCalls[1].maxOutputTokens, STAGE_SAMPLING_PROFILES.appraisal_json.maxOutputTokens);
    assert.deepEqual(rawCalls[1].thinkingConfig, { thinkingLevel: 'MINIMAL', thinkingBudget: 0 });

    assert.equal(rawCalls[2].samplingProfile, null);
    assert.equal(rawCalls[2].temperature, 0.3);
  });
});

describe('GeminiPort — Model-Family Capability Translation & Fallback', () => {
  it('streams a story turn when the model rejects penalty fields', async () => {
    const calls = [];
    const port = new GeminiPort({ clientFactory: () => ({
      models: {
        async generateContentStream({ model, config }) {
          calls.push(model);
          if ('presencePenalty' in config || 'frequencyPenalty' in config) {
            throw Object.assign(new Error('Penalty is not enabled for this model'), { status: 400 });
          }
          return (async function* () { yield { text: 'The door opens.' }; })();
        }
      }
    }) });
    const gateway = new AIGateway({ ports: { gemini: port } });
    const stream = gateway.chatStream({ name: 'Ensemble', mode: 'story' }, '*knock on the door*', [], {
      provider: 'gemini', storyMode: true
    });
    assert.equal((await Array.fromAsync(stream)).join(''), 'The door opens.');
    assert.deepEqual(calls, [port.modelName]);
  });

  it('omits penalties from Gemini prose requests even with regenerate boosts or explicit overrides', () => {
    const profiles = ['chat_prose', 'story_prose'];
    const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    for (const profile of profiles) {
      for (const isRegenerate of [true, false]) {
        const sampling = resolveSamplingProfile({
          profile, isRegenerate, env: {}, overrides: { presencePenalty: 0.4, frequencyPenalty: 0.3 }
        });
        for (const model of models) {
          const cfg = buildGeminiConfig(model, sampling);
          assert.equal('presencePenalty' in cfg, false, model);
          assert.equal('frequencyPenalty' in cfg, false, model);
          assert.equal(cfg.temperature, sampling.temperature);
          assert.equal(cfg.topP, sampling.topP);
          assert.equal(cfg.topK, sampling.topK);
        }
      }
    }
  });

  it('translates thinkingConfig to thinkingLevel on Gemini 3.x, thinkingBudget on Gemini 2.5, and omits on legacy', () => {
    assert.equal(getGeminiModelCapabilities('gemini-3.5-flash-lite').thinkingMode, 'level');
    assert.equal(getGeminiModelCapabilities('gemini-3.1-flash-lite').thinkingMode, 'level');
    assert.equal(getGeminiModelCapabilities('gemini-2.5-flash').thinkingMode, 'budget');
    assert.equal(getGeminiModelCapabilities('gemini-2.0-flash').thinkingMode, 'none');

    const sampling = resolveSamplingProfile({ profile: 'chat_prose', env: {} });

    const cfg35 = buildGeminiConfig('gemini-3.5-flash-lite', sampling);
    assert.deepEqual(cfg35.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal('thinkingBudget' in cfg35.thinkingConfig, false);
    assert.equal(cfg35.maxOutputTokens, sampling.maxOutputTokens);
    assert.deepEqual(cfg35.safetySettings, PERMISSIVE_SAFETY_SETTINGS);

    const cfg25 = buildGeminiConfig('gemini-2.5-flash', sampling);
    assert.deepEqual(cfg25.thinkingConfig, { thinkingBudget: 0 });
    assert.equal('thinkingLevel' in cfg25.thinkingConfig, false);

    const cfgLegacy = buildGeminiConfig('gemini-2.0-flash', sampling);
    assert.equal(cfgLegacy.thinkingConfig, undefined);
    assert.equal(cfgLegacy.presencePenalty, undefined);
    assert.equal(cfgLegacy.frequencyPenalty, undefined);
  });

  it('omits presencePenalty and frequencyPenalty in JSON schema mode', () => {
    const sampling = resolveSamplingProfile({
      profile: 'chat_prose',
      overrides: { presencePenalty: 0.5, frequencyPenalty: 0.4 },
      env: {}
    });
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
    const cfg = buildGeminiConfig('gemini-3.5-flash-lite', sampling, { schema });

    assert.equal(cfg.responseMimeType, 'application/json');
    assert.equal(cfg.responseJsonSchema, schema);
    assert.equal(cfg.presencePenalty, undefined);
    assert.equal(cfg.frequencyPenalty, undefined);
  });

  it('re-translates thinkingConfig cleanly when falling back from gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemini-2.5-flash', async () => {
    const attempts = [];
    const mockClient = {
      models: {
        async generateContent(req) {
          attempts.push({ model: req.model, config: req.config });
          if (req.model !== 'gemini-2.5-flash') {
            const err = new Error('Temporary model error');
            err.status = 500;
            throw err;
          }
          return {
            text: '*Grins effortlessly.* "Made it on the fallback."',
            candidates: [{ finishReason: 'STOP' }]
          };
        }
      }
    };

    const port = new GeminiPort({ clientFactory: () => mockClient });
    const gw = new AIGateway({ ports: { gemini: port } });
    const reply = await gw.chat({ name: 'Gojo' }, 'Hello', [], {
      provider: 'gemini',
      reasoningLevel: 'low'
    });

    assert.ok(reply.includes('Made it on the fallback.'));
    assert.equal(attempts.length, 3);
    assert.equal(attempts[0].model, 'gemini-3.5-flash-lite');
    assert.deepEqual(attempts[0].config.thinkingConfig, { thinkingLevel: 'LOW' });

    assert.equal(attempts[1].model, 'gemini-3.1-flash-lite');
    assert.deepEqual(attempts[1].config.thinkingConfig, { thinkingLevel: 'LOW' });

    assert.equal(attempts[2].model, 'gemini-2.5-flash');
    assert.deepEqual(attempts[2].config.thinkingConfig, { thinkingBudget: 256 });
    assert.deepEqual(attempts[2].config.safetySettings, PERMISSIVE_SAFETY_SETTINGS);
  });

  it('forwards resolved sampling and thinkingConfig in generateChatStream and generateRaw', async () => {
    const streamCalls = [];
    const rawCalls = [];
    const mockClient = {
      models: {
        async generateContentStream(req) {
          streamCalls.push(req);
          return (async function* () {
            yield { text: 'Streamed prose.', candidates: [{ finishReason: 'STOP' }] };
          })();
        },
        async generateContent(req) {
          rawCalls.push(req);
          return { text: '{"ok":true}', candidates: [{ finishReason: 'STOP' }] };
        }
      }
    };

    const port = new GeminiPort({ clientFactory: () => mockClient });
    const gw = new AIGateway({ ports: { gemini: port } });

    const chunks = [];
    for await (const chunk of gw.chatStream({ name: 'Kana' }, 'Hi', [], {
      provider: 'gemini',
      isRegenerate: true
    })) {
      chunks.push(chunk);
    }
    assert.equal(chunks.join(''), 'Streamed prose.');
    assert.equal(streamCalls.length, 1);
    assert.ok(streamCalls[0].config.temperature > STAGE_SAMPLING_PROFILES.chat_prose.temperature);
    assert.equal(streamCalls[0].config.maxOutputTokens, STAGE_SAMPLING_PROFILES.chat_prose.maxOutputTokens);
    assert.deepEqual(streamCalls[0].config.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.deepEqual(streamCalls[0].config.safetySettings, PERMISSIVE_SAFETY_SETTINGS);

    const parsed = await gw.generateStructured({
      provider: 'gemini',
      profile: 'director_json',
      prompt: 'Director prompt',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } }
    });
    assert.deepEqual(parsed, { ok: true });
    assert.equal(rawCalls.length, 1);
    assert.equal(rawCalls[0].config.temperature, STAGE_SAMPLING_PROFILES.director_json.temperature);
    assert.equal(rawCalls[0].config.maxOutputTokens, STAGE_SAMPLING_PROFILES.director_json.maxOutputTokens);
    assert.deepEqual(rawCalls[0].config.thinkingConfig, { thinkingLevel: 'LOW' });
    assert.equal(rawCalls[0].config.presencePenalty, undefined);
  });
});

describe('OllamaPort — Options Serialization in generateChat and generateRaw', () => {
  it('serializes temperature, top_p, top_k, repeat_penalty, and num_predict in buildOllamaOptions', () => {
    const prose = resolveSamplingProfile({ profile: 'chat_prose', env: {} });
    const opts = buildOllamaOptions(prose);
    assert.equal(opts.temperature, prose.temperature);
    assert.equal(opts.top_p, prose.topP);
    assert.equal(opts.top_k, prose.topK);
    assert.ok(opts.repeat_penalty > 1.0 && opts.repeat_penalty <= 1.5);
    assert.equal(opts.num_predict, prose.maxOutputTokens);
  });

  it('sends populated options block in both OllamaPort.generateChat and OllamaPort.generateRaw', async () => {
    const payloads = [];
    const port = new OllamaPort();
    port.fetchWithTimeout = async (_url, fetchOpts) => {
      payloads.push(JSON.parse(fetchOpts.body));
      return {
        ok: true,
        async json() {
          return { done: true, response: '{"ok":true}' };
        }
      };
    };

    const gw = new AIGateway({ ports: { ollama: port } });
    await gw.chat({ name: 'Kana' }, 'Hello', [], { provider: 'ollama', isRegenerate: true });
    await gw.generateStructured({
      provider: 'ollama',
      profile: 'appraisal_json',
      prompt: 'Appraise',
      schema: { type: 'object' }
    });

    assert.equal(payloads.length, 2);

    const chatOpts = payloads[0].options;
    assert.ok(chatOpts, 'generateChat must include options block');
    assert.equal(typeof chatOpts.temperature, 'number');
    assert.equal(typeof chatOpts.top_p, 'number');
    assert.equal(typeof chatOpts.top_k, 'number');
    assert.equal(typeof chatOpts.repeat_penalty, 'number');
    assert.equal(typeof chatOpts.num_predict, 'number');
    assert.ok(chatOpts.temperature > STAGE_SAMPLING_PROFILES.chat_prose.temperature);

    const rawOpts = payloads[1].options;
    assert.ok(rawOpts, 'generateRaw must include options block');
    assert.equal(rawOpts.temperature, STAGE_SAMPLING_PROFILES.appraisal_json.temperature);
    assert.equal(rawOpts.top_p, STAGE_SAMPLING_PROFILES.appraisal_json.topP);
    assert.equal(rawOpts.top_k, STAGE_SAMPLING_PROFILES.appraisal_json.topK);
    assert.equal(rawOpts.repeat_penalty, 1);
    assert.equal(rawOpts.num_predict, STAGE_SAMPLING_PROFILES.appraisal_json.maxOutputTokens);
  });
});

describe('Service Call Sites — StoryDirectorService & AppraisalService Stage Profiles', () => {
  it('StoryDirectorService invokes generateStructured with director_json, maxOutputTokens, and bounded reasoningLevel', async () => {
    const calls = [];
    const director = new StoryDirectorService({
      ai: {
        async generateStructured(params) {
          calls.push(params);
          return {
            selectedBeatType: 'character_reaction',
            spotlightCastIds: ['c-kana'],
            activatedCastIds: [],
            eventHook: 'Kana notices the lunchbox.',
            directorDirective: 'Keep the backstage banter brisk.',
            mutatePlot: false
          };
        }
      }
    });

    const story = {
      id: 'oshi-no-ko',
      title: 'Oshi no Ko',
      arcs: [{ id: 'arc-1', title: 'Backstage', summary: 'Before showtime.', canonMilestones: [] }],
      cast: [{ id: 'c-kana', name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued' }]
    };
    const storyState = {
      arcId: 'arc-1',
      arcTitle: 'Backstage',
      location: 'Backstage',
      timeLabel: 'Scene 1',
      presentCastIds: ['c-kana'],
      presentCastNames: ['Kana Arima'],
      npcRelations: {},
      activeEvents: [],
      canonDivergence: 10,
      tensionLevel: 20,
      turnIndex: 4,
      turnsSinceLastBeat: 3
    };

    await director.evaluateStoryBeat({
      story,
      session: { storyConfig: { canonStrictness: 'butterfly' }, narrativeState: { story: storyState } },
      storyState,
      userText: 'I pull out a surprise script rewrite and hand it to Kana.',
      recentHistory: [],
      provider: 'gemini'
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].profile, 'director_json');
    assert.equal(calls[0].maxOutputTokens, 600);
    assert.equal(calls[0].reasoningLevel, 'low');
  });

  it('AppraisalService invokes aiGateway.generateStructured with appraisal_json, strict maxOutputTokens, and off reasoningLevel', async () => {
    const { aiGateway } = await import('../backend/ai/index.js');
    const origGenerateStructured = aiGateway.generateStructured;
    const origKey = process.env.GEMINI_API_KEY;
    const calls = [];
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    aiGateway.generateStructured = async (params) => {
      calls.push(params);
      return {
        intent: 'neutral',
        userEffort: 'low',
        contextStakes: 'mundane',
        affinityDelta: 0,
        trustDelta: 0,
        strainDelta: 0,
        mood: 'Calm',
        intensity: 0.1,
        evidence: 'Hello there',
        reason: 'Casual greeting.',
        memories: []
      };
    };

    try {
      const svc = new AppraisalService();
      await svc.appraise({
        character: { name: 'Kana Arima', personality: 'Sharp-tongued' },
        session: { provider: 'gemini', affinity: 10, trust: 10, strain: 0 },
        userText: 'Hello there',
        history: []
      });
    } finally {
      aiGateway.generateStructured = origGenerateStructured;
      if (origKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = origKey;
      }
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].profile, 'appraisal_json');
    assert.equal(calls[0].maxOutputTokens, 450);
    assert.equal(calls[0].reasoningLevel, 'off');
  });
});
