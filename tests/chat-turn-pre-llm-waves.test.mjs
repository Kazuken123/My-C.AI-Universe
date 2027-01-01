import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';
import { ChatSessionModel } from '../shared/client/chat-session-model.js';
import { UniverseClient } from '../shared/client/universe-client.js';

if (
  process.env.NODE_ENV !== 'test' ||
  !process.env.SQLITE_PATH ||
  process.env.TURSO_DATABASE_URL?.trim() ||
  !process.env.DOTENV_CONFIG_PATH ||
  path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR
) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}

writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { aiOrchestrator } = await import('../backend/ai/index.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { appraisalService } = await import('../backend/services/appraisal.service.js');
const { prepareResponseContext } = await import('../backend/services/chat-turn/turn-context.js');
const { ResponsePreferencesService } = await import('../backend/services/response-preferences.service.js');
const { PersonaRepository } = await import('../backend/repositories/PersonaRepository.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { StoryRepository } = await import('../backend/repositories/StoryRepository.js');
const {
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} = await import('../backend/middlewares/security.js');

let onLlmStart = null;
const capturedCalls = [];

const deterministicProvider = {
  providerName: 'pre-llm-waves-test',
  async generateChat(subject, userMsg, memory, options) {
    onLlmStart?.();
    capturedCalls.push({ subject, userMsg, options, isStream: false });
    if (options?.storyMode || subject?.mode === 'story') {
      return options?.isRegenerate
        ? `**Kana**: "Fresh scene angle."\n[[STORY_STATE:{"location":"Hall","time":"Morning","presentCast":["Kana"],"npcDeltas":{},"eventUpdate":"Rehearsal","divergenceDelta":1,"tensionDelta":1}]]`
        : `**Kana**: "Scene continues."\n[[STORY_STATE:{"location":"Hall","time":"Morning","presentCast":["Kana"],"npcDeltas":{},"eventUpdate":"Rehearsal","divergenceDelta":1,"tensionDelta":1}]]`;
    }
    return options?.isRegenerate ? `${subject.name}: Fresh alternative take!` : `${subject.name}: Hello there!`;
  },
  async *generateChatStream(subject, userMsg, memory, options) {
    onLlmStart?.();
    capturedCalls.push({ subject, userMsg, options, isStream: true });
    if (options?.storyMode || subject?.mode === 'story') {
      yield '**Kana**: "Streaming scene."\n';
      yield '[[STORY_STATE:{"location":"Stage","time":"Noon","presentCast":["Kana"],"npcDeltas":{},"eventUpdate":"Act 1","divergenceDelta":1,"tensionDelta":1}]]';
      return;
    }
    yield `${subject.name}: Streamed `;
    yield 'reply.';
  },
  async generateRaw({ schema = null } = {}) {
    if (schema?.properties?.beatType) {
      return JSON.stringify({
        beatType: 'none',
        label: 'Continue',
        activatedCastIds: [],
        eventHook: null,
        directorDirective: '',
        divergenceDelta: 0,
        tensionDelta: 0
      });
    }
    return JSON.stringify({
      mood: 'Warm',
      intensity: 0.6,
      affinityDelta: 2,
      trustDelta: 2,
      strainDelta: 0,
      reason: 'Friendly greeting',
      memories: []
    });
  }
};

aiOrchestrator.registerProvider('gemini', deterministicProvider);
aiOrchestrator.registerProvider('ollama', deterministicProvider);

const serverModule = await import('../server.js');
const { httpServer } = serverModule;
if (!httpServer.listening) {
  await once(httpServer, 'listening');
}
const BASE_URL = `http://127.0.0.1:${httpServer.address().port}`;

const db = getDatabase();
const rawClient = db.client;
const originalExecute = rawClient.execute.bind(rawClient);

let recorder = null;
rawClient.execute = async function instrumentedExecute(payload) {
  if (!recorder || !recorder.active) {
    return await originalExecute(payload);
  }
  const sql = typeof payload === 'string' ? payload : String(payload?.sql || '');
  const startMs = performance.now();
  if (recorder.rttMs > 0) {
    await new Promise(resolve => setTimeout(resolve, recorder.rttMs));
  }
  const res = await originalExecute(payload);
  const endMs = performance.now();
  if (recorder.active) {
    recorder.queries.push({ sql, startMs, endMs });
  }
  return res;
};

after(async () => {
  rawClient.execute = originalExecute;
  await new Promise(resolve => httpServer.close(() => resolve()));
  closeDatabase();
});

function resetLimiters() {
  globalRateLimiter.buckets?.clear?.();
  authRateLimiter.buckets?.clear?.();
  sensitiveEndpointLimiter.buckets?.clear?.();
}

function countSequentialWaves(queries) {
  if (!queries.length) return 0;
  const sorted = [...queries].sort((a, b) => a.startMs - b.startMs);
  let waves = 1;
  let currentWaveEndMs = sorted[0].endMs;
  for (let i = 1; i < sorted.length; i++) {
    const q = sorted[i];
    if (q.startMs >= currentWaveEndMs) {
      waves++;
      currentWaveEndMs = q.endMs;
    } else if (q.endMs > currentWaveEndMs) {
      currentWaveEndMs = q.endMs;
    }
  }
  return waves;
}

async function jsonReq(endpoint, { method = 'GET', token = null, body } = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function registerUser(username) {
  resetLimiters();
  const res = await jsonReq('/api/auth/register', {
    method: 'POST',
    body: { username, password: 'Password123!', displayName: username }
  });
  assert.equal(res.status, 201);
  return { token: res.data.token, user: res.data.user };
}

describe('Pre-LLM SQL wave parallelization and concurrency', () => {
  let owner;
  let otherUser;
  let characterId;
  let otherCharacterId;
  let characterSessionId;
  let storyId;
  let storySessionId;
  let personaId;

  test('setup fixtures: users, persona, characters, story, and sessions', async () => {
    owner = await registerUser('wave_owner');
    otherUser = await registerUser('wave_other');

    const personaRes = await jsonReq('/api/personas', {
      method: 'POST',
      token: owner.token,
      body: { name: 'Tester', description: 'Curious traveler', isDefault: true }
    });
    assert.equal(personaRes.status, 201);
    personaId = personaRes.data.id;

    const charRes = await jsonReq('/api/characters', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Aria',
        tagline: 'Chronicle Keeper',
        description: 'A calm archivist.',
        greeting: '*Aria smiles warmly.* Welcome back.',
        provider: 'gemini'
      }
    });
    assert.equal(charRes.status, 201);
    characterId = charRes.data.id;

    const otherCharRes = await jsonReq('/api/characters', {
      method: 'POST',
      token: owner.token,
      body: {
        name: 'Bram',
        tagline: 'Blacksmith',
        description: 'A gruff smith.',
        greeting: 'What do you need?',
        provider: 'gemini'
      }
    });
    assert.equal(otherCharRes.status, 201);
    otherCharacterId = otherCharRes.data.id;

    const sessionRes = await jsonReq('/api/chats', {
      method: 'POST',
      token: owner.token,
      body: { characterId, personaId, provider: 'gemini', title: 'Wave Test Chat' }
    });
    assert.equal(sessionRes.status, 201);
    characterSessionId = sessionRes.data.id;

    storyId = 'oshi-no-ko';

    const storySessionRes = await jsonReq(`/api/stories/${storyId}/sessions`, {
      method: 'POST',
      token: owner.token,
      body: { personaId, provider: 'gemini' }
    });
    assert.equal(storySessionRes.status, 201);
    storySessionId = storySessionRes.data.session.id;
  });

  for (const mode of ['character', 'story']) {
    test(`first ${mode} send rejected by the application can be resent in the same session`, async () => {
      const account = await registerUser(`first_${mode}`);
      const isStory = mode === 'story';
      const launch = await jsonReq(isStory ? `/api/stories/${storyId}/sessions` : '/api/chats', {
        method: 'POST',
        token: account.token,
        body: isStory ? { provider: 'gemini' } : { characterId, provider: 'gemini' }
      });
      assert.equal(launch.status, 201);
      const session = isStory ? launch.data.session : launch.data;
      const requests = [];
      const client = new UniverseClient({
        baseUrl: BASE_URL,
        getToken: () => account.token,
        bindChatRequestIds: true,
        fetchImpl: async (url, init) => {
          requests.push(new URL(url).pathname);
          return fetch(url, init);
        }
      });
      const model = new ChatSessionModel({ client });
      if (isStory) model.setStory({ id: storyId });
      else model.setCharacter({ id: characterId });
      model.setSession(session);
      const message = 'This is my first message.';
      const providerCallsBefore = capturedCalls.length;
      const [ipKey] = globalRateLimiter.hits.keys();
      const previousBucket = globalRateLimiter.hits.get(ipKey);
      const fullBucket = { count: globalRateLimiter.maxRequests, resetTime: Date.now() + 30_000 };
      globalRateLimiter.hits.set(ipKey, fullBucket);
      try {
        await assert.rejects(model.sendMessage(message), error => {
          assert.equal(error.status, 429);
          assert.equal(error.rejectedByAppRateLimit, true);
          assert.ok(error.data.retryAfter > 0);
          return true;
        });
        assert.deepEqual(requests, ['/api/chat']);
        assert.equal(capturedCalls.length, providerCallsBefore);
        assert.deepEqual(model.getState().session.messages, session.messages);

        // Expire the disposable bucket so a user can resend without fetching or reloading the session.
        fullBucket.resetTime = Date.now() - 1;
        await model.sendMessage(message);
        assert.deepEqual(requests, ['/api/chat', '/api/chat']);
        assert.equal(capturedCalls.length, providerCallsBefore + 1);
        assert.equal(capturedCalls.at(-1).isStream, true);

        const persisted = await jsonReq(`/api/chats/${session.id}`, { token: account.token });
        assert.equal(persisted.status, 200);
        assert.deepEqual(persisted.data.messages.filter(item => item.role === 'user').map(item => item.content), [message]);
        assert.equal((await jsonReq(`/api/chats/${session.id}`, { token: otherUser.token })).status, 404);
      } finally {
        globalRateLimiter.hits.set(ipKey, previousBucket);
        model.destroy();
      }
    });
  }


  test('authenticated character POST /api/chat with explicit sessionId runs in <= 3 sequential SQL waves', async () => {
    resetLimiters();
    const originalAppraise = appraisalService.appraise.bind(appraisalService);
    appraisalService.appraise = async () => ({
      mood: 'Warm',
      intensity: 0.5,
      affinityDelta: 1,
      trustDelta: 1,
      strainDelta: 0,
      reason: 'Kind greeting',
      memories: []
    });

    try {
      recorder = { active: true, rttMs: 15, queries: [] };
      onLlmStart = () => { recorder.active = false; };

      const res = await jsonReq('/api/chat', {
        method: 'POST',
        token: owner.token,
        body: {
          charId: characterId,
          sessionId: characterSessionId,
          message: 'Good morning Aria, how are the archives today?'
        }
      });

      assert.equal(res.status, 200);
      assert.equal(res.data.sessionId, characterSessionId);

      const preLlmQueries = recorder.queries;
      const waves = countSequentialWaves(preLlmQueries);
      assert.ok(preLlmQueries.length >= 8, `Expected >= 8 pre-LLM SQL queries, got ${preLlmQueries.length}`);
      assert.ok(
        waves <= 3,
        `Expected <= 3 sequential SQL waves in character mode, got ${waves} across ${preLlmQueries.length} queries`
      );
    } finally {
      appraisalService.appraise = originalAppraise;
      recorder = null;
      onLlmStart = null;
    }
  });

  test('authenticated story POST /api/chat with explicit sessionId runs in <= 3 sequential SQL waves', async () => {
    resetLimiters();
    try {
      recorder = { active: true, rttMs: 15, queries: [] };
      onLlmStart = () => { recorder.active = false; };

      const res = await jsonReq('/api/chat', {
        method: 'POST',
        token: owner.token,
        body: {
          storyId,
          sessionId: storySessionId,
          message: 'I step into the main hall and greet Kana.'
        }
      });

      assert.equal(res.status, 200);
      assert.equal(res.data.sessionId, storySessionId);

      const preLlmQueries = recorder.queries;
      const waves = countSequentialWaves(preLlmQueries);
      assert.ok(preLlmQueries.length >= 8, `Expected >= 8 pre-LLM SQL queries, got ${preLlmQueries.length}`);
      assert.ok(
        waves <= 3,
        `Expected <= 3 sequential SQL waves in story mode, got ${waves} across ${preLlmQueries.length} queries`
      );
    } finally {
      recorder = null;
      onLlmStart = null;
    }
  });

  test('A10 story turn rejects an explicit foreign persona before opening an SSE stream', async () => {
    resetLimiters();
    const foreign = await jsonReq('/api/personas', {
      method: 'POST', token: otherUser.token, body: { name: 'Other user persona' }
    });
    assert.equal(foreign.status, 201);
    const callsBefore = capturedCalls.length;
    const before = await jsonReq(`/api/chats/${storySessionId}`, { token: owner.token });
    assert.equal(before.status, 200);

    const res = await jsonReq('/api/chat?stream=true', {
      method: 'POST',
      token: owner.token,
      body: { storyId, sessionId: storySessionId, personaId: foreign.data.id, message: 'I greet Kana.' }
    });

    assert.equal(res.status, 404);
    assert.deepEqual(res.data, { error: { message: 'Persona not found', code: 404 } });
    assert.equal(capturedCalls.length, callsBefore);
    const afterTurn = await jsonReq(`/api/chats/${storySessionId}`, { token: owner.token });
    assert.deepEqual(afterTurn, before);
  });

  test('prepareResponseContext starts response_lab_trials concurrently with 100ms mock appraiser.appraise', async () => {
    let appraiseStart = 0;
    let appraiseEnd = 0;
    let prefStart = 0;
    let prefEnd = 0;

    const mockRepo = {
      async reviewedForPreferences() {
        prefStart = performance.now();
        await new Promise(resolve => setTimeout(resolve, 40));
        prefEnd = performance.now();
        return [];
      }
    };
    const prefsService = new ResponsePreferencesService(mockRepo);
    const mockAppraiser = {
      async appraise() {
        appraiseStart = performance.now();
        await new Promise(resolve => setTimeout(resolve, 100));
        appraiseEnd = performance.now();
        return {
          mood: 'Warm',
          intensity: 0.6,
          affinityDelta: 2,
          trustDelta: 1,
          strainDelta: 0,
          reason: 'Overlap test',
          memories: []
        };
      }
    };

    const t0 = performance.now();
    await prepareResponseContext({
      userId: owner.user.id,
      character: { id: characterId, name: 'Aria', relationshipDynamic: '' },
      session: { id: characterSessionId, affinity: 0, trust: 0, strain: 0, relationshipStage: 'Stranger / Neutral', relationshipMood: 'Calm', narrativeState: {} },
      message: 'Hello!',
      history: [],
      persona: { id: personaId, name: 'Tester' },
      pinnedMessages: [],
      memories: [],
      storySummary: '',
      provider: 'gemini',
      evaluate: true,
      appraiser: mockAppraiser,
      preferences: prefsService
    });
    const elapsed = performance.now() - t0;

    assert.ok(prefStart > 0 && appraiseEnd > 0);
    assert.ok(
      prefStart < appraiseEnd - 50,
      `Expected preference query to start concurrently with appraisal (prefStart=${prefStart.toFixed(1)}, appraiseEnd=${appraiseEnd.toFixed(1)})`
    );
    assert.ok(
      prefEnd < appraiseEnd,
      `Expected 40ms preference query to finish before 100ms appraisal (prefEnd=${prefEnd.toFixed(1)}, appraiseEnd=${appraiseEnd.toFixed(1)})`
    );
    assert.ok(elapsed < 135, `Expected overlapped duration < 135ms, got ${elapsed.toFixed(1)}ms`);
    assert.ok(appraiseStart > 0);
  });

  test('PersonaRepository.findDefault collapses fallback into a single SQL query', async () => {
    const repo = new PersonaRepository();
    const fallbackUser = await registerUser('persona_fallback_user');
    await db.prepare('DELETE FROM user_personas WHERE user_id = ?').run(fallbackUser.user.id);

    await jsonReq('/api/personas', {
      method: 'POST',
      token: fallbackUser.token,
      body: { name: 'First Non-Default', description: 'Created first', isDefault: false }
    });
    await jsonReq('/api/personas', {
      method: 'POST',
      token: fallbackUser.token,
      body: { name: 'Second Non-Default', description: 'Created second', isDefault: false }
    });
    await db.prepare('UPDATE user_personas SET is_default = 0 WHERE user_id = ?').run(fallbackUser.user.id);

    recorder = { active: true, rttMs: 0, queries: [] };
    try {
      const resolved = await repo.findDefault(fallbackUser.user.id);
      assert.ok(resolved);
      assert.equal(resolved.name, 'First Non-Default');
      assert.equal(recorder.queries.length, 1, `Expected 1 SQL query for findDefault fallback, got ${recorder.queries.length}`);
    } finally {
      recorder = null;
    }
  });

  test('ChatSessionRepository.findById and StoryRepository.findById execute in 1 SQL wave and never leak unauthorized rows', async () => {
    const sessionRepo = new ChatSessionRepository();
    const storyRepo = new StoryRepository();

    recorder = { active: true, rttMs: 15, queries: [] };
    try {
      const owned = await sessionRepo.findById(characterSessionId, owner.user.id);
      assert.ok(owned);
      assert.equal(owned.id, characterSessionId);
      assert.equal(countSequentialWaves(recorder.queries), 1);

      recorder.queries = [];
      const foreign = await sessionRepo.findById(characterSessionId, otherUser.user.id);
      assert.equal(foreign, null, 'Foreign user must receive null from findById');

      recorder.queries = [];
      const story = await storyRepo.findById(storyId);
      assert.ok(story);
      assert.equal(story.id, storyId);
      assert.ok(story.cast.length > 0);
      assert.ok(story.lorebooks.length > 0);
      assert.equal(countSequentialWaves(recorder.queries), 1);

      recorder.queries = [];
      const missingStory = await storyRepo.findById('nonexistent_story_id');
      assert.equal(missingStory, null);
    } finally {
      recorder = null;
    }
  });

  test('preserves error precedence, ownership checks, slash commands, regenerate, continue, sessionless, and sessionId-only story turns', async () => {
    resetLimiters();

    // 1. Missing sessionId -> 404 Chat session not found
    const missingSess = await jsonReq('/api/chat', {
      method: 'POST',
      token: owner.token,
      body: { charId: characterId, sessionId: 'sess_does_not_exist', message: 'Hi' }
    });
    assert.equal(missingSess.status, 404);
    assert.match(missingSess.data?.error?.message || '', /Chat session not found/i);

    // 2. Foreign user's sessionId -> 404 Chat session not found
    const foreignSess = await jsonReq('/api/chat', {
      method: 'POST',
      token: otherUser.token,
      body: { charId: characterId, sessionId: characterSessionId, message: 'Hi' }
    });
    assert.equal(foreignSess.status, 404);
    assert.match(foreignSess.data?.error?.message || '', /Chat session not found/i);

    // 3. Mismatched charId -> 400 Session belongs to a different character
    const mismatchedChar = await jsonReq('/api/chat', {
      method: 'POST',
      token: owner.token,
      body: { charId: otherCharacterId, sessionId: characterSessionId, message: 'Hi' }
    });
    assert.equal(mismatchedChar.status, 400);
    assert.match(mismatchedChar.data?.error?.message || '', /Session belongs to a different character/i);

    // 4. Mismatched storyId (even when input storyId does not exist!) -> 400 Session belongs to a different story
    const mismatchedStory = await jsonReq('/api/chat', {
      method: 'POST',
      token: owner.token,
      body: { storyId: 'story_other_nonexistent', sessionId: storySessionId, message: 'Hi' }
    });
    assert.equal(mismatchedStory.status, 400);
    assert.match(mismatchedStory.data?.error?.message || '', /Session belongs to a different story/i);

    // 5. Slash command /update exits early without appraisal or preference reads
    let appraiseCalled = false;
    const originalAppraise = appraisalService.appraise.bind(appraisalService);
    appraisalService.appraise = async (...args) => {
      appraiseCalled = true;
      return await originalAppraise(...args);
    };
    recorder = { active: true, rttMs: 0, queries: [] };
    try {
      const slashRes = await jsonReq('/api/chat', {
        method: 'POST',
        token: owner.token,
        body: { charId: characterId, sessionId: characterSessionId, message: '/update tagline: Master Archivist' }
      });
      assert.equal(slashRes.status, 200);
      assert.equal(appraiseCalled, false, 'Slash command must not invoke remote appraisal');
      assert.equal(
        recorder.queries.some(q => q.sql.includes('response_lab_trials')),
        false,
        'Slash command must not query response_lab_trials'
      );
      assert.equal(
        recorder.queries.some(q => q.sql.includes('character_memories')),
        false,
        'Slash command must not query character_memories'
      );
    } finally {
      appraisalService.appraise = originalAppraise;
      recorder = null;
    }

    // 6. Regenerate & Continue (evaluate: false) succeed without appraisal
    let regenAppraiseCalled = false;
    appraisalService.appraise = async () => {
      regenAppraiseCalled = true;
      return null;
    };
    try {
      const regenRes = await jsonReq('/api/chat', {
        method: 'POST',
        token: owner.token,
        body: { charId: characterId, sessionId: characterSessionId, regenerate: true }
      });
      assert.equal(regenRes.status, 200);
      assert.equal(regenRes.data.regenerated, true);

      const contRes = await jsonReq('/api/chat', {
        method: 'POST',
        token: owner.token,
        body: { charId: characterId, sessionId: characterSessionId, continue: true }
      });
      assert.equal(contRes.status, 200);
      assert.equal(contRes.data.continuation, true);
      assert.equal(regenAppraiseCalled, false, 'regenerate and continue must not invoke appraisal');
    } finally {
      appraisalService.appraise = originalAppraise;
    }

    // 7. Sessionless character turn (sessionId omitted)
    const sessionlessRes = await jsonReq('/api/chat', {
      method: 'POST',
      token: owner.token,
      body: { charId: otherCharacterId, message: 'Hello Bram!' }
    });
    assert.equal(sessionlessRes.status, 200);
    assert.ok(sessionlessRes.data.sessionId);

    // 8. sessionId-only story turn (storyId omitted from body)
    const sessionOnlyStoryRes = await jsonReq('/api/chat', {
      method: 'POST',
      token: owner.token,
      body: { sessionId: storySessionId, message: 'We check the lighting rig.' }
    });
    assert.equal(sessionOnlyStoryRes.status, 200);
    assert.equal(sessionOnlyStoryRes.data.sessionId, storySessionId);
  });
});
