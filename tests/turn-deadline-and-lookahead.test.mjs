import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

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

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { chatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { Character } = await import('../backend/models/Character.js');
const { ChatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
const { AIGateway } = await import('../backend/ai/ai-gateway.js');
const { GeminiPort } = await import('../backend/ai/providers/gemini.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const { StoryDirectorService } = await import('../backend/services/story-director.service.js');
const { APPRAISAL_LIMITS, validateAppraisal } = await import('../backend/services/appraisal.service.js');
const { backgroundTaskRegistry } = await import('../backend/core/background-tasks.js');
const { relationshipService } = await import('../backend/services/relationship.service.js');
const { LIVE_TURN_DEADLINE_MS, MAX_TURN_DEADLINE_MS, createTurnDeadline } = await import('../backend/services/chat-turn/turn-deadline.js');
const { chatController } = await import('../backend/controllers/chat.controller.js');

const db = getDatabase();
after(closeDatabase);

let seq = 0;

async function createChatFixture() {
  const id = `dl_${++seq}`;
  const userId = `u_${id}`;
  const charId = `c_${id}`;
  await db.prepare(
    "INSERT INTO users (id, username, email, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, 'hash', 'now', 'now')"
  ).run(userId, userId, `${userId}@example.com`, userId);
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES (?, 'Liora', 'Calm and observant.', 'now', 'now')"
  ).run(charId);

  const character = new Character({ id: charId, userId, name: 'Liora', personality: 'Calm and observant.' });
  const session = new ChatSession({
    userId,
    characterId: charId,
    title: 'Deadline Test',
    affinity: 50,
    trust: 50,
    strain: 0,
    relationshipStage: 'Close Friend / Confidant',
    relationshipMood: 'Calm'
  });
  session.addMessage({ role: 'model', content: 'Welcome back.' });
  await chatSessionRepository.save(session);
  return { userId, charId, character, session };
}

test('1. AIGateway.chatStream aborts promptly on shared deadline and skips fallback when budget is exhausted', async () => {
  let fallbackCalled = false;
  const gateway = new AIGateway({
    ports: {
      gemini: {
        async *generateChatStream(_char, _msg, _hist, opts) {
          yield 'First ';
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 4000);
            opts.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              reject(opts.signal.reason || new Error('aborted'));
            }, { once: true });
          });
          yield 'Second';
        }
      },
      ollama: {
        async *generateChatStream() {
          fallbackCalled = true;
          yield 'Should never run';
        }
      }
    }
  });

  const deadline = createTurnDeadline(150);
  const tokens = [];
  const started = Date.now();
  try {
    await assert.rejects(async () => {
      for await (const chunk of gateway.chatStream(
        { name: 'Liora' },
        'Hello',
        [],
        { provider: 'gemini', signal: deadline.signal, deadlineAt: deadline.deadlineAt }
      )) {
        tokens.push(chunk);
      }
    }, /deadline|abort/i);
  } finally {
    deadline.dispose();
  }
  const elapsed = Date.now() - started;
  assert.deepEqual(tokens, ['First ']);
  assert.equal(fallbackCalled, false, 'Fallback provider must not run after deadline abort');
  assert.ok(elapsed < 1000, `Expected prompt abort under 1000ms, got ${elapsed}ms`);
});

test('2. GeminiPort bounds retries and skips 800ms sleep and secondary models when deadline is tight', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevModel = process.env.GEMINI_MODEL;
  const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
  const prevFetch = globalThis.fetch;

  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash-lite';

  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    return new Response(JSON.stringify({ error: { code: 503, message: 'Service overloaded' } }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const deadline = createTurnDeadline(250);
  const started = Date.now();
  try {
    const port = new GeminiPort();
    await assert.rejects(
      port.generateChat({ name: 'Liora' }, 'Hi', [], {
        signal: deadline.signal,
        deadlineAt: deadline.deadlineAt
      })
    );
  } finally {
    deadline.dispose();
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
    if (prevModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = prevModel;
    if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL; else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
  }
  const elapsed = Date.now() - started;
  assert.equal(fetchCalls, 1, 'Should not retry or fall back to secondary models when remaining budget <= 300ms');
  assert.ok(elapsed < 600, `Expected bounded exit without 800ms retry sleep, got ${elapsed}ms`);
});

test('3. SemanticMemoryService bounds Python RAG to <=500ms fallback and preserves SQL deletion authority', async () => {
  const makeMem = (id, content, importance) => ({
    id,
    content,
    memoryType: 'fact',
    importance,
    toJSON() { return { id, content, memory_type: 'fact', importance }; }
  });
  const sqlMemories = [
    makeMem('mem_live', 'User likes tea', 8),
    makeMem('mem_keep', 'User plays violin', 6)
  ];
  let sqlCalls = 0;
  const memRepo = {
    async findForContext() {
      sqlCalls++;
      return sqlMemories;
    }
  };

  // Case A: Hanging Python RAG falls back cleanly to SQL well under 650ms
  const slowPyClient = {
    async retrieveMemories() {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return [{ id: 'mem_live', content: 'Too slow' }];
    }
  };
  const serviceA = new SemanticMemoryService(memRepo, slowPyClient);
  const started = Date.now();
  const resA = await serviceA.retrieveRelevantMemories('tea', 'char1', 5, 'sess1');
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 800, `Expected <=500ms RAG timeout fallback, got ${elapsed}ms`);
  assert.equal(resA.length, 1);
  assert.equal(resA[0].id, 'mem_live');
  assert.equal(sqlCalls, 1);

  // Case B: Python returns an ID that was deleted from SQL -> SQL authority filters it out
  const stalePyClient = {
    async retrieveMemories() {
      return [
        { id: 'mem_deleted', content: 'Forgotten secret' },
        { id: 'mem_keep', content: 'User plays violin' }
      ];
    }
  };
  const serviceB = new SemanticMemoryService(memRepo, stalePyClient);
  const resB = await serviceB.retrieveRelevantMemories('violin', 'char1', 5, 'sess1');
  assert.equal(resB.length, 1);
  assert.equal(resB[0].id, 'mem_keep');
  assert.ok(!resB.some((m) => m.id === 'mem_deleted'));
});

test('4. Live Chat turn parallelizes context fetches, streams without blocking on appraisal, and consumes lookahead on next turn', async () => {
  const f = await createChatFixture();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let appraisalFinished = false;
  let appraisalStarted = false;
  const capturedChatOpts = [];

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: chatSessionRepository,
    charsRepo: { findById: async () => f.character, incrementInteractions: async () => {} },
    personasRepo: { findById: async () => null, findDefault: async () => null },
    memoryService: {
      retrieveRelevantMemories: async () => { await sleep(100); return [{ id: 'm1', content: 'Likes jazz' }]; },
      getSessionStorySummary: async () => { await sleep(100); return 'Summary of rehearsal.'; },
      detectAndStoreFromTurn: async () => {},
      updateRollingStorySummary: async () => null
    },
    preferencesService: {
      forContext: async () => { await sleep(100); return { preferred: [], avoided: [] }; }
    },
    ai: {
      async *chatStream(_char, _msg, _hist, opts) {
        capturedChatOpts.push(opts);
        if (capturedChatOpts.length === 1) {
          assert.equal(appraisalFinished, false, 'Live stream must not await post-turn appraisal');
        }
        assert.ok(opts.signal instanceof AbortSignal, 'Shared AbortSignal must propagate to chatStream');
        assert.ok(opts.deadlineAt > Date.now(), 'Remaining deadlineAt must propagate to chatStream');
        yield 'Hello ';
        yield 'there.';
      },
      chat: async () => { throw new Error('Should not invoke non-streaming fallback'); }
    },
    relationshipService,
    appraiser: {
      async appraise({ userText }) {
        appraisalStarted = true;
        await sleep(160);
        appraisalFinished = true;
        return validateAppraisal({
          intent: 'affection_or_support',
          userEffort: 'meaningful',
          contextStakes: 'shared_moment',
          evidence: userText,
          reason: 'Thoughtful check-in.',
          mood: 'Warm',
          intensity: 0.4,
          affinityDelta: 2,
          trustDelta: 2,
          strainDelta: -1,
          memories: [{ kind: 'fact', content: 'User checked in', evidence: userText }]
        }, userText);
      }
    }
  });

  const started = Date.now();
  const tokens = [];
  const res1 = await pipeline.executeTurn({
    userId: f.userId,
    sessionId: f.session.id,
    charId: f.charId,
    message: 'I brought tea for rehearsal.',
    stream: true
  }, {
    onToken: (t) => tokens.push(t)
  });
  const turn1Elapsed = Date.now() - started;

  assert.equal(res1.response, 'Hello there.');
  assert.equal(tokens.join(''), 'Hello there.');
  assert.equal(appraisalFinished, false, 'Turn 1 must finish before 160ms post-turn appraisal completes');
  // 3 x 100ms sequential would be >=300ms; parallel should finish well under 260ms
  assert.ok(turn1Elapsed < 260, `Expected parallel pre-fetch under 260ms, got ${turn1Elapsed}ms`);

  await backgroundTaskRegistry.drain();
  assert.equal(appraisalStarted, true);
  assert.equal(appraisalFinished, true);

  // Verify Turn 2 consumes the validated pre-computed lookahead appraisal
  const res2 = await pipeline.executeTurn({
    userId: f.userId,
    sessionId: f.session.id,
    charId: f.charId,
    message: 'Ready for the next scene?',
    stream: true
  }, {
    onToken: () => {}
  });
  assert.equal(res2.response, 'Hello there.');
  assert.equal(capturedChatOpts[1].relationship.mood, 'Warm');
  assert.equal(capturedChatOpts[1].appraisal?.mood, 'Warm');
  await backgroundTaskRegistry.drain();
});

test('5. Live Chat turn skips non-streaming ai.chat fallback when remaining deadline budget is exhausted', async () => {
  const f = await createChatFixture();
  let chatFallbackCalled = false;

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: chatSessionRepository,
    charsRepo: { findById: async () => f.character, incrementInteractions: async () => {} },
    personasRepo: { findById: async () => null, findDefault: async () => null },
    memoryService: {
      retrieveRelevantMemories: async () => [],
      getSessionStorySummary: async () => '',
      detectAndStoreFromTurn: async () => {},
      updateRollingStorySummary: async () => null
    },
    preferencesService: { forContext: async () => null },
    ai: {
      chatStream() {
        return {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                await new Promise((r) => setTimeout(r, 80));
                throw new Error('stream failed near deadline');
              }
            };
          }
        };
      },
      async chat() {
        chatFallbackCalled = true;
        return 'Should be skipped';
      }
    },
    relationshipService,
    appraiser: { appraise: async () => null }
  });

  await assert.rejects(
    pipeline.executeTurn({
      userId: f.userId,
      sessionId: f.session.id,
      charId: f.charId,
      message: 'Hello?',
      stream: true,
      turnDeadlineMs: 120
    }),
    /stream failed|deadline/i
  );
  assert.equal(chatFallbackCalled, false, 'Non-streaming ai.chat fallback must be skipped when budget < MIN_FALLBACK_BUDGET_MS');
  assert.equal(LIVE_TURN_DEADLINE_MS, 5000);
});

test('6. Stale post-turn lookahead appraisal is rejected after rewind', async () => {
  const f = await createChatFixture();
  let releaseAppraisal;
  const appraisalGate = new Promise((resolve) => { releaseAppraisal = resolve; });

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: chatSessionRepository,
    charsRepo: { findById: async () => f.character, incrementInteractions: async () => {} },
    personasRepo: { findById: async () => null, findDefault: async () => null },
    memoryService: {
      retrieveRelevantMemories: async () => [],
      getSessionStorySummary: async () => '',
      detectAndStoreFromTurn: async () => {},
      updateRollingStorySummary: async () => null
    },
    preferencesService: { forContext: async () => null },
    ai: {
      chat: async () => 'Got it.'
    },
    relationshipService,
    appraiser: {
      async appraise({ userText }) {
        await appraisalGate;
        return validateAppraisal({
          intent: 'affection_or_support',
          userEffort: 'meaningful',
          contextStakes: 'shared_moment',
          evidence: userText,
          reason: 'Stale appraisal',
          mood: 'Warm',
          intensity: 0.5,
          affinityDelta: 4,
          trustDelta: 4,
          strainDelta: -2,
          memories: [{ kind: 'fact', content: 'Stale fact', evidence: userText }]
        }, userText);
      }
    }
  });

  await pipeline.executeTurn({
    userId: f.userId,
    sessionId: f.session.id,
    charId: f.charId,
    message: 'Remember this stale line.'
  });

  // Rewind session back to message 0 BEFORE the in-flight appraisal resolves
  const beforeRewind = await chatSessionRepository.findById(f.session.id, f.userId);
  await pipeline.rewindSession({
    sessionId: f.session.id,
    userId: f.userId,
    messageId: beforeRewind.messages[0].id
  });

  releaseAppraisal();
  await backgroundTaskRegistry.drain();

  const afterRewind = await chatSessionRepository.findById(f.session.id, f.userId);
  assert.equal(afterRewind.messages.length, 1);
  assert.equal(afterRewind.relationshipMood, 'Calm');
  assert.equal(afterRewind.affinity, 50);
  assert.equal((afterRewind.narrativeState?.memories || []).length, 0);
  assert.equal(afterRewind.narrativeState?.lookaheadAppraisal, undefined);
});

test('7. StoryDirectorService.resolveTurnBeat consumes valid lookahead, discards stale/slash-command lookahead, and applyStoryTurnState persists memories in parallel with fault isolation', async () => {
  const story = {
    id: 'story_1',
    title: 'Test Chronicle',
    originType: 'original',
    worldPremise: 'A city of clocks.',
    arcs: [{ id: 'arc_1', title: 'Opening Arc', startingLocation: 'Clock Tower', startingTime: 'Dawn' }],
    cast: [
      { id: 'npc_1', name: 'Amina', roleTier: 'lead' },
      { id: 'npc_2', name: 'Bram', roleTier: 'supporting' }
    ]
  };
  const director = new StoryDirectorService({});
  const state = director.initStoryState(story, {});
  state.turnIndex = 1;
  state.turnsSinceLastBeat = 2;

  const validLookahead = {
    forTurnIndex: 2,
    arcId: 'arc_1',
    location: state.location,
    sourceRevision: 3,
    sourceMessageCount: 3,
    beat: {
      beatType: 'npc_entrance',
      label: 'Bram Arrives',
      activatedCastIds: ['npc_2'],
      eventHook: null,
      directorDirective: 'Bram steps into the tower with urgent news.',
      triggeredMilestone: null,
      divergenceDelta: 0,
      tensionDelta: 4
    }
  };

  // Valid lookahead consumed synchronously
  const consumed = director.resolveTurnBeat({
    story,
    session: { revision: 3, messages: [{}, {}, {}], storyConfig: {}, narrativeState: { story: state, lookaheadDirectorBeat: validLookahead } },
    storyState: state,
    userText: 'Look around the gears.'
  });
  assert.equal(consumed.usedLookahead, true);
  assert.equal(consumed.directorBeat.label, 'Bram Arrives');

  // Slash command discards lookahead
  const slashResult = director.resolveTurnBeat({
    story,
    session: { revision: 3, messages: [{}, {}, {}], storyConfig: {}, narrativeState: { story: state, lookaheadDirectorBeat: validLookahead } },
    storyState: state,
    userText: '/timeskip Midnight',
    slashCommand: { command: 'timeskip', args: 'Midnight' }
  });
  assert.equal(slashResult.usedLookahead, false);
  assert.match(slashResult.directorBeat.label, /Time Skip/i);

  // Revision mismatch discards lookahead
  const staleResult = director.resolveTurnBeat({
    story,
    session: { revision: 99, messages: [{}, {}, {}], storyConfig: {}, narrativeState: { story: state, lookaheadDirectorBeat: validLookahead } },
    storyState: state,
    userText: 'Wait quietly.'
  });
  assert.equal(staleResult.usedLookahead, false);

  // Parallel Promise.allSettled memory persistence with fault isolation
  let active = 0;
  let maxConcurrent = 0;
  const saved = [];
  const storiesRepoMock = {
    async addMemory(entry) {
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 40));
      active--;
      if (entry.content.includes('FAIL')) {
        throw new Error('simulated DB write error');
      }
      saved.push(entry.content);
    }
  };

  const rawReply = [
    'The tower bell rings.',
    '[[STORY_STATE: {"eventUpdate":"First fact","npcDeltas":{"npc_1":{"trust":4,"note":"FAIL fact"},"npc_2":{"affinity":4,"note":"Third fact"}}}]]'
  ].join('\n');

  const reduced = await director.applyStoryTurnState({
    rawReply,
    story,
    session: { id: 'sess_parallel', storyConfig: {} },
    storyState: state,
    storyRepo: storiesRepoMock
  });

  assert.equal(reduced.cleanText, 'The tower bell rings.');
  assert.ok(maxConcurrent >= 2, `Expected parallel memory saves (maxConcurrent >= 2), got ${maxConcurrent}`);
  assert.deepEqual(saved.sort(), ['Bram: Third fact', 'First fact']);
  assert.equal(APPRAISAL_LIMITS.characterBackground, 1500);
});

test('createTurnDeadline clamps excessive/invalid budgets and ChatController strips turnDeadlineMs/signal from req.body', async () => {
  const excessive = createTurnDeadline(999_999_999);
  const invalid = createTurnDeadline(-50);
  const nanBudget = createTurnDeadline(Number.NaN);
  const valid = createTurnDeadline(250);
  try {
    assert.equal(excessive.budgetMs, MAX_TURN_DEADLINE_MS);
    assert.equal(invalid.budgetMs, LIVE_TURN_DEADLINE_MS);
    assert.equal(nanBudget.budgetMs, LIVE_TURN_DEADLINE_MS);
    assert.equal(valid.budgetMs, 250);
  } finally {
    excessive.dispose();
    invalid.dispose();
    nanBudget.dispose();
    valid.dispose();
  }

  let receivedInput = null;
  const originalPipeline = chatController.pipeline;
  chatController.pipeline = {
    async executeTurn(input) {
      receivedInput = input;
      return { sessionId: 'sess_ctrl', response: 'ok' };
    }
  };
  let jsonPayload = null;
  const res = {
    headersSent: false,
    json(payload) {
      jsonPayload = payload;
      return payload;
    },
    status() {
      return this;
    }
  };
  try {
    await chatController.sendChatMessage(
      {
        user: { id: 'u1' },
        query: {},
        headers: {},
        body: {
          charId: 'char_1',
          message: 'hello',
          turnDeadlineMs: 999_999_999,
          signal: new AbortController().signal
        }
      },
      res
    );
  } finally {
    chatController.pipeline = originalPipeline;
  }

  assert.equal(jsonPayload?.sessionId, 'sess_ctrl');
  assert.equal(receivedInput?.turnDeadlineMs, undefined);
  assert.equal(receivedInput?.signal, undefined);
});
