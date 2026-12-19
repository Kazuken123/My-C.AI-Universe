import test from 'node:test';
import assert from 'node:assert/strict';

import { AIGateway } from '../backend/ai/ai-gateway.js';
import { AIError } from '../backend/ai/errors.js';
import { GeminiPort } from '../backend/ai/providers/gemini.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { ChatController } from '../backend/controllers/chat.controller.js';
import { ChatSession, ChatMessage } from '../backend/models/ChatSession.js';
import { Story } from '../backend/models/Story.js';

function makeOshiStory() {
  return new Story({
    id: 'oshi-no-ko',
    title: 'Oshi no Ko',
    originType: 'wiki',
    worldPremise: 'Backstage idol drama in Tokyo.',
    arcs: [{ id: 'arc-1', title: 'Before the First Stage', summary: 'Three minutes before showtime.', activeCastNames: ['Kana Arima', 'Ruby Hoshino'] }],
    cast: [
      { id: 'c-kana', name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued former child actress.' },
      { id: 'c-ruby', name: 'Ruby Hoshino', roleTier: 'lead', personality: 'Bright and determined.' }
    ]
  });
}

function makeStorySession() {
  const session = new ChatSession({
    id: 'sess-oshi-1',
    userId: 'user-1',
    mode: 'story',
    storyId: 'oshi-no-ko',
    title: 'Oshi no Ko',
    provider: 'gemini',
    storyConfig: {
      startingArcId: 'arc-1',
      playerRoleType: 'oc',
      canonStrictness: 'butterfly',
      sessionOverrides: [
        { id: 'ov-1', type: 'alter_relationship', target: 'Kana Arima', replacement: 'I am Kana husband, married for 3 months' }
      ]
    },
    narrativeState: {
      story: {
        arcId: 'arc-1',
        arcTitle: 'Before the First Stage',
        location: 'Before the First Stage',
        timeLabel: 'Scene 1',
        presentCastIds: ['c-kana', 'c-ruby'],
        presentCastNames: ['Kana Arima', 'Ruby Hoshino'],
        npcRelations: {},
        activeEvents: [],
        canonDivergence: 15,
        tensionLevel: 20,
        turnIndex: 1,
        turnsSinceLastBeat: 1
      }
    }
  });
  session.addMessage(new ChatMessage({
    sessionId: session.id,
    role: 'model',
    content: '*The stage manager calls three minutes to showtime.*',
    position: 0
  }));
  return session;
}

test('1. Story Mode turn rejects with real Gemini AIError instead of saving fake "Oshi no Ko pauses for a beat" stub when Gemini and Ollama fail', async () => {
  const story = makeOshiStory();
  const session = makeStorySession();
  let appended = false;

  const failingGateway = new AIGateway({
    ports: {
      gemini: {
        providerName: 'gemini',
        async generateChat() { throw new AIError('Gemini quota exceeded', 429); },
        // eslint-disable-next-line require-yield
        async *generateChatStream() { throw new AIError('Gemini quota exceeded', 429); }
      },
      ollama: {
        providerName: 'ollama',
        async generateChat() { throw new Error('fetch failed'); },
        // eslint-disable-next-line require-yield
        async *generateChatStream() { throw new Error('fetch failed'); }
      }
    }
  });

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => session,
      findAllByStory: async () => [session],
      findLatestForStory: async () => session,
      appendMessages: async () => { appended = true; }
    },
    storiesRepo: {
      findById: async () => story,
      findMemoriesBySession: async () => [],
      incrementInteractions: async () => {}
    },
    personasRepo: {
      findById: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) }),
      findDefault: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) })
    },
    ai: failingGateway,
    storyDirector: {
      parseStoryCommand: () => null,
      initStoryState: () => session.narrativeState.story,
      evaluateStoryBeat: async ({ storyState }) => ({ storyState, directorBeat: null, deterministicRecap: null }),
      applyStoryTurnState: async ({ storyState, rawReply }) => ({ nextState: storyState, cleanText: rawReply, messageMetadata: {} })
    }
  });

  await assert.rejects(
    pipeline.executeTurn({
      user: { id: 'user-1', role: 'user' },
      userId: 'user-1',
      sessionId: session.id,
      storyId: story.id,
      message: '*open the door* Wife, I brought u some foods for later',
      stream: true
    }),
    (err) => {
      assert.equal(err.status, 429);
      assert.match(err.message, /Gemini quota exceeded/i);
      return true;
    }
  );
  assert.equal(appended, false, 'Failed provider turn must NOT be persisted to DB');
  assert.equal(session.messages.length, 1, 'Session history must stay clean without fake fallback stubs');
});

test('2. Story Mode Regenerate does not enable JSON labAlternatives mode and rejects cleanly on provider outage', async () => {
  const story = makeOshiStory();
  const session = makeStorySession();
  session.addMessage(new ChatMessage({ sessionId: session.id, role: 'user', content: '*knock on the door*', position: 1 }));
  const targetModelMsg = session.addMessage(new ChatMessage({
    sessionId: session.id,
    role: 'model',
    content: '**Kana Arima**: "Who is it? We go on in three minutes."',
    position: 2
  }));

  let capturedOptions = null;
  const mockGateway = new AIGateway({
    ports: {
      gemini: {
        providerName: 'gemini',
        async generateChat(_char, _msg, _mem, opts) {
          capturedOptions = opts;
          return '**Kana Arima**: "Tony? Wait—don\'t barge in right before soundcheck!"';
        }
      }
    }
  });

  const pipeline = new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => session,
      appendVariant: async () => {}
    },
    storiesRepo: {
      findById: async () => story,
      findMemoriesBySession: async () => []
    },
    personasRepo: {
      findById: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) }),
      findDefault: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) })
    },
    ai: mockGateway,
    storyDirector: {
      initStoryState: () => session.narrativeState.story
    }
  });

  const res = await pipeline.executeTurn({
    user: { id: 'user-1', role: 'user' },
    userId: 'user-1',
    sessionId: session.id,
    storyId: story.id,
    regenerate: true,
    messageId: targetModelMsg.id
  });

  assert.equal(res.regenerated, true);
  assert.equal(Boolean(capturedOptions?.labAlternatives), false, 'Story Mode regenerate must NOT enable single-character JSON labAlternatives');
  assert.equal(capturedOptions?.failOnProviderError, true, 'Story Mode regenerate must fail cleanly instead of saving canned fallback');
  assert.doesNotMatch(res.response, /^\s*\{[\s\S]*"alternatives"/, 'Regenerated Story variant must be prose, not raw JSON');
});

test('3. GeminiPort falls back to gemini-2.5-flash when primary and secondary flash-lite models fail', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevModel = process.env.GEMINI_MODEL;
  const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
  const prevFetch = globalThis.fetch;

  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash-lite';

  const triedUrls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    triedUrls.push(u);
    if (u.includes('gemini-3.5-flash-lite')) {
      return new Response(JSON.stringify({ error: { code: 503, message: 'Service overloaded' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('gemini-2.5-flash-lite')) {
      return new Response(JSON.stringify({ error: { code: 404, message: 'Model deprecated' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '**Kana Arima**: "You actually brought food right before stage call?"' }] }, finishReason: 'STOP' }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const port = new GeminiPort();
    const reply = await port.generateChat({ name: 'Oshi no Ko', mode: 'story' }, 'Hi', [], { mode: 'story', storyMode: true });
    assert.match(reply, /Kana Arima/);
    assert.ok(triedUrls.some(u => u.includes('gemini-2.5-flash') && !u.includes('lite')), 'Should fall back to gemini-2.5-flash');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
    if (prevModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = prevModel;
    if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL; else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
  }
});

test('4. AIGateway story fallback never treats the Story title as a character person', async () => {
  const gw = new AIGateway({
    ports: {
      gemini: { async generateChat() { throw new Error('offline'); } },
      ollama: { async generateChat() { throw new Error('offline'); } }
    }
  });
  const reply = await gw.chat(
    { id: 'oshi-no-ko', name: 'Oshi no Ko', mode: 'story' },
    '*open the door*',
    [],
    { mode: 'story', storyMode: true, persona: { name: 'Tony' }, storyState: { presentCastNames: ['Kana Arima', 'Ruby Hoshino'] } }
  );
  assert.doesNotMatch(reply, /Oshi no Ko pauses|Oshi no Ko shifts|Oshi no Ko blinks|Oshi no Ko lets out/i);
});

async function getStreamFailureEvents(error) {
  const events = [];
  const res = {
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    flushHeaders() { this.headersSent = true; },
    write(chunk) {
      this.headersSent = true;
      if (chunk.startsWith('data: ')) events.push(JSON.parse(chunk.slice(6)));
    },
    end() { this.writableEnded = true; },
    on() {},
    off() {}
  };

  const controller = new ChatController();
  controller.pipeline = {
    async executeTurn(_input, hooks) {
      await hooks.onReady?.();
      throw error;
    }
  };

  await controller.sendChatMessage(
    { user: { id: 'u1' }, body: { storyId: 'oshi-no-ko', message: 'Hi' }, query: { stream: 'true' }, headers: {} },
    res
  );

  return events;
}

test('5. ChatController SSE surfaces safe AIError message instead of hiding behind generic save error', async () => {
  const events = await getStreamFailureEvents(new AIError('Gemini quota exceeded', 429));
  assert.equal(events.length, 1);
  assert.match(events[0].error, /Gemini quota exceeded/i);
});

test('ChatController keeps raw model error payloads out of streamed turns', async () => {
  const raw = JSON.stringify({ error: { code: 400, message: 'Penalty is not enabled for this model', status: 'INVALID_ARGUMENT' } });
  const events = await getStreamFailureEvents(new AIError(raw, 503, new Error(raw)));
  assert.equal(events.length, 1);
  assert.doesNotMatch(events[0].error, /\{|Penalty|INVALID_ARGUMENT/);
  assert.match(events[0].error, /try again/i);
});

test('6. direct-turn-executor rethrows non-retryable 400/401/403/429/499 and abort errors without calling pipeline.ai.chat', async () => {
  const { Character } = await import('../backend/models/Character.js');
  const { RelationshipService } = await import('../backend/services/relationship.service.js');

  const character = new Character({ id: 'char_guard_1', name: 'Kana Arima', greeting: 'Hello.' });

  const makeDirectPipeline = (streamError, chatSpy) => {
    const session = new ChatSession({
      id: 'sess_guard_1',
      userId: 'user-1',
      characterId: character.id,
      provider: 'gemini',
      messages: [{ id: 'm1', role: 'model', content: 'Hello.' }]
    });

    return {
      session,
      pipeline: new ChatTurnPipeline({
        sessionsRepo: {
          findById: async () => session,
          findAll: async () => [session],
          appendMessages: async () => {}
        },
        charsRepo: {
          findById: async () => character,
          incrementInteractions: async () => {}
        },
        personasRepo: {
          findById: async () => null,
          findDefault: async () => null
        },
        memoryService: {
          retrieveRelevantMemories: async () => [],
          getSessionStorySummary: async () => '',
          detectAndStoreFromTurn: async () => {},
          updateRollingStorySummary: async () => {}
        },
        ai: {
          async *chatStream() {
            yield* [];
            throw streamError;
          },
          async chat(...args) {
            chatSpy(args);
            return '*Fallback reply.*';
          }
        },
        relationshipService: new RelationshipService(),
        appraiser: { appraise: async () => null }
      })
    };
  };

  for (const status of [400, 401, 403, 429, 499]) {
    let chatCalls = 0;
    const { pipeline, session } = makeDirectPipeline(
      new AIError(`Non-retryable ${status}`, status),
      () => { chatCalls++; }
    );
    await assert.rejects(
      pipeline.executeTurn({
        user: { id: 'user-1', role: 'user' },
        userId: 'user-1',
        charId: character.id,
        sessionId: session.id,
        message: 'Hi',
        stream: true
      }),
      (err) => err.status === status
    );
    assert.equal(chatCalls, 0, `direct-turn-executor must NOT call pipeline.ai.chat on HTTP ${status}`);
  }

  // Aborted signal / AbortError also skips pipeline.ai.chat
  {
    let chatCalls = 0;
    const abortErr = new DOMException('Client aborted', 'AbortError');
    const { pipeline, session } = makeDirectPipeline(abortErr, () => { chatCalls++; });
    await assert.rejects(
      pipeline.executeTurn({
        user: { id: 'user-1', role: 'user' },
        userId: 'user-1',
        charId: character.id,
        sessionId: session.id,
        message: 'Hi',
        stream: true
      }),
      (err) => err.name === 'AbortError'
    );
    assert.equal(chatCalls, 0, 'direct-turn-executor must NOT call pipeline.ai.chat on AbortError');
  }

  // Retryable 503 still falls back to pipeline.ai.chat
  {
    let chatCalls = 0;
    const { pipeline, session } = makeDirectPipeline(
      new AIError('Temporary 503', 503),
      () => { chatCalls++; }
    );
    const result = await pipeline.executeTurn({
      user: { id: 'user-1', role: 'user' },
      userId: 'user-1',
      charId: character.id,
      sessionId: session.id,
      message: 'Hi',
      stream: true
    });
    assert.equal(chatCalls, 1, 'direct-turn-executor should fall back to pipeline.ai.chat on retryable 503');
    assert.equal(result.response, '*Fallback reply.*');
  }
});

test('7. story-turn-executor rethrows 499 and AbortError without calling pipeline.ai.chat', async () => {
  const story = makeOshiStory();
  for (const streamErr of [new AIError('Client cancelled', 499), new DOMException('Aborted', 'AbortError')]) {
    const session = makeStorySession();
    let chatCalls = 0;
    const pipeline = new ChatTurnPipeline({
      sessionsRepo: {
        findById: async () => session,
        findAllByStory: async () => [session],
        appendMessages: async () => {}
      },
      storiesRepo: {
        findById: async () => story,
        findMemoriesBySession: async () => [],
        incrementInteractions: async () => {}
      },
      personasRepo: {
        findById: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) }),
        findDefault: async () => ({ toJSON: () => ({ id: 'p-1', name: 'Tony' }) })
      },
      ai: {
        async *chatStream() {
          yield* [];
          throw streamErr;
        },
        async chat() {
          chatCalls++;
          return 'Should not be called';
        }
      },
      storyDirector: {
        parseStoryCommand: () => null,
        initStoryState: () => session.narrativeState.story,
        evaluateStoryBeat: async ({ storyState }) => ({ storyState, directorBeat: null, deterministicRecap: null }),
        applyStoryTurnState: async ({ storyState, rawReply }) => ({ nextState: storyState, cleanText: rawReply, messageMetadata: {} })
      }
    });

    await assert.rejects(
      pipeline.executeTurn({
        user: { id: 'user-1', role: 'user' },
        userId: 'user-1',
        sessionId: session.id,
        storyId: story.id,
        message: 'Hello',
        stream: true
      }),
      (err) => err === streamErr
    );
    assert.equal(chatCalls, 0, 'story-turn-executor must NOT call pipeline.ai.chat on 499 or AbortError');
  }
});
