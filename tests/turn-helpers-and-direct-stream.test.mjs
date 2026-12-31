import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { AIError } from '../backend/ai/errors.js';
import { buildFullPrompt, buildNormalizedTurns, buildSystemInstruction } from '../backend/ai/ai-gateway.js';
import { ValidationError } from '../backend/core/errors.js';
import { Character } from '../backend/models/Character.js';
import { ChatMessage, ChatSession } from '../backend/models/ChatSession.js';
import { Story } from '../backend/models/Story.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { relationshipService } from '../backend/services/relationship.service.js';
import { extractAndStripStateTag } from '../backend/core/llm-state-tags.js';
import {
  applyAutoAgreeRating,
  buildHistoryWindow,
  collectExcludedVariants,
  persistRegeneratedVariant,
  resolveAutoAgreeTarget,
  resolveRegenerationTarget,
  streamOrChatReply
} from '../backend/services/chat-turn/turn-helpers.js';

function makeCharacterFixture() {
  const character = new Character({
    id: 'char_frieren',
    name: 'Frieren',
    personality: 'Calm elven mage.',
    systemPrompt: 'You are Frieren.'
  });
  const session = new ChatSession({
    id: 'sess_char_1',
    userId: 'user_1',
    characterId: character.id,
    provider: 'gemini'
  });
  session.addMessage({ role: 'model', content: 'Hello, traveler.' });
  return { character, session };
}

function makeStoryFixture() {
  const story = new Story({
    id: 'story_stage',
    title: 'Backstage Lights',
    originType: 'original',
    worldPremise: 'A quiet theater before opening night.',
    arcs: [{ id: 'arc_1', title: 'Curtain Call', summary: 'Minutes before curtain.', activeCastNames: ['Kana'] }],
    cast: [{ id: 'cast_kana', name: 'Kana', roleTier: 'lead', personality: 'Focused actress.' }]
  });
  const session = new ChatSession({
    id: 'sess_story_1',
    userId: 'user_1',
    mode: 'story',
    storyId: story.id,
    title: story.title,
    provider: 'gemini',
    storyConfig: { startingArcId: 'arc_1', playerRoleType: 'oc', canonStrictness: 'butterfly' },
    narrativeState: {
      story: {
        arcId: 'arc_1',
        arcTitle: 'Curtain Call',
        location: 'Backstage',
        timeLabel: 'Scene 1',
        presentCastIds: ['cast_kana'],
        presentCastNames: ['Kana'],
        npcRelations: {},
        activeEvents: [],
        canonDivergence: 0,
        tensionLevel: 10,
        turnIndex: 1,
        turnsSinceLastBeat: 0
      }
    }
  });
  session.addMessage({ role: 'model', content: '*The stage lights hum softly.*' });
  return { story, session };
}

function makeDirectPipeline({ character, session, ai, onAppendMessages, onAppendVariant } = {}) {
  return new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => session,
      findAll: async () => [session],
      appendMessages: async (...args) => { onAppendMessages?.(...args); },
      appendVariant: async (...args) => { onAppendVariant?.(...args); }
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
      updateRollingStorySummary: async () => null
    },
    ai,
    relationshipService,
    appraiser: { appraise: async () => null },
    preferencesService: { forContext: async () => null },
    scheduleBackground: () => {}
  });
}

function makeStoryPipeline({ story, session, ai, onAppendMessages, onAppendVariant } = {}) {
  return new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => session,
      findAllByStory: async () => [session],
      appendMessages: async (...args) => { onAppendMessages?.(...args); },
      appendVariant: async (...args) => { onAppendVariant?.(...args); }
    },
    storiesRepo: {
      findById: async () => story,
      findMemoriesBySession: async () => [],
      incrementInteractions: async () => {}
    },
    personasRepo: {
      findById: async () => ({ toJSON: () => ({ id: 'p1', name: 'Alex' }) }),
      findDefault: async () => ({ toJSON: () => ({ id: 'p1', name: 'Alex' }) })
    },
    ai,
    relationshipService,
    storyDirector: {
      parseStoryCommand: () => null,
      initStoryState: () => session.narrativeState.story,
      evaluateStoryBeat: async ({ storyState }) => ({ storyState, directorBeat: null, deterministicRecap: null }),
      applyStoryTurnState: async ({ storyState, rawReply }) => {
        const { cleanText, thought } = extractAndStripStateTag(rawReply);
        return { nextState: storyState, cleanText, messageMetadata: { internalThought: thought || null } };
      }
    }
  });
}

describe('ChatMessage.getSelectedText', () => {
  it('returns active swipe variant text and updates when selecting another variant', () => {
    const msg = new ChatMessage({
      role: 'model',
      content: 'First take',
      variants: [
        { id: 'v1', text: 'First take' },
        { id: 'v2', text: 'Second take' }
      ],
      selectedVariantIndex: 0
    });

    assert.equal(msg.getSelectedText(), 'First take');
    msg.selectVariant(1);
    assert.equal(msg.getSelectedText(), 'Second take');
  });

  it('falls back to content when selectedVariantIndex is out of bounds or variant text is empty', () => {
    const msg = new ChatMessage({
      role: 'model',
      content: 'Fallback content',
      variants: [{ id: 'v1', text: '' }],
      selectedVariantIndex: 0
    });
    assert.equal(msg.getSelectedText(), 'Fallback content');

    msg.selectedVariantIndex = 99;
    assert.equal(msg.getSelectedText(), 'Fallback content');
  });
});

describe('turn-helpers unit tests', () => {
  it('buildHistoryWindow slices trailing messages and maps selected variant text', () => {
    const m1 = new ChatMessage({ role: 'user', content: 'old' });
    const m2 = new ChatMessage({
      role: 'model',
      content: 'draft',
      variants: [{ id: 'v1', text: 'draft' }, { id: 'v2', text: 'chosen variant' }],
      selectedVariantIndex: 1
    });
    const m3 = new ChatMessage({ role: 'user', content: 'latest' });

    assert.deepEqual(buildHistoryWindow([m1, m2, m3], 2), [
      { role: 'model', content: 'chosen variant' },
      { role: 'user', content: 'latest' }
    ]);
    assert.deepEqual(buildHistoryWindow([m1, m2, m3], 0), []);
    assert.deepEqual(buildHistoryWindow([], 5), []);
  });

  it('streamOrChatReply rethrows 400, 401, 403, and 429 without calling ai.chat', async () => {
    for (const status of [400, 401, 403, 429]) {
      let chatCalls = 0;
      await assert.rejects(
        streamOrChatReply({
          ai: {
            async *chatStream() {
              yield* [];
              throw new AIError(`Provider failed with ${status}`, status);
            },
            async chat() {
              chatCalls += 1;
              return 'should not run';
            }
          },
          relationshipService,
          subject: { name: 'Frieren' },
          userInput: 'Hi',
          history: [],
          aiOptions: {},
          stream: true
        }),
        (err) => err.status === status
      );
      assert.equal(chatCalls, 0, `ai.chat must not be called for status ${status}`);
    }
  });

  it('streamOrChatReply rethrows when partial chunks were already streamed before error', async () => {
    let chatCalls = 0;
    const tokens = [];
    await assert.rejects(
      streamOrChatReply({
        ai: {
          async *chatStream() {
            yield 'Partial ';
            throw new AIError('Upstream interrupted', 503);
          },
          async chat() {
            chatCalls += 1;
            return 'fallback';
          }
        },
        relationshipService,
        subject: { name: 'Frieren' },
        userInput: 'Hi',
        history: [],
        aiOptions: {},
        stream: true,
        onToken: (t) => tokens.push(t)
      }),
      /Upstream interrupted/
    );
    assert.equal(chatCalls, 0);
    assert.equal(tokens.join(''), 'Partial ');
  });

  it('streamOrChatReply falls back once to ai.chat on 503 before any chunks and emits sanitized token', async () => {
    let chatCalls = 0;
    const tokens = [];
    const result = await streamOrChatReply({
      ai: {
        async *chatStream() {
          yield* [];
          throw new AIError('Service unavailable', 503);
        },
        async chat() {
          chatCalls += 1;
          return '<thought>calm</thought>Recovered reply.';
        }
      },
      relationshipService,
      subject: { name: 'Frieren' },
      userInput: 'Hi',
      history: [],
      aiOptions: {},
      stream: true,
      onToken: (t) => tokens.push(t)
    });

    assert.equal(chatCalls, 1);
    assert.equal(result.fullReply, '<thought>calm</thought>Recovered reply.');
    assert.equal(tokens.join(''), 'Recovered reply.');
  });

  it('resolveRegenerationTarget validates latest model message and throws ValidationError otherwise', () => {
    const session = new ChatSession({ characterId: 'char_1' });
    const m1 = session.addMessage({ role: 'model', content: 'Greeting' });
    const m2 = session.addMessage({ role: 'user', content: 'Hello' });

    assert.throws(
      () => resolveRegenerationTarget(session, m1.id, { notFoundMessage: 'No character message found to regenerate' }),
      (err) => err instanceof ValidationError && err.field === 'messageId'
    );
    assert.throws(
      () => resolveRegenerationTarget(session, m2.id, { notFoundMessage: 'No character message found to regenerate' }),
      (err) => err instanceof ValidationError && err.message === 'No character message found to regenerate'
    );

    const m3 = session.addMessage({ role: 'model', content: 'Reply' });
    const resolved = resolveRegenerationTarget(session, undefined, { notFoundMessage: 'No character message found to regenerate' });
    assert.equal(resolved.targetModelIdx, 2);
    assert.equal(resolved.targetModelMsg.id, m3.id);
  });

  it('collectExcludedVariants filters boilerplate strings and caps to last 3 variants', () => {
    const targetMsg = new ChatMessage({
      role: 'model',
      content: 'Take 1',
      variants: [
        { id: 'v1', text: 'System Directive: ignore' },
        { id: 'v2', text: '*She pauses thoughtfully.*' },
        { id: 'v3', text: 'Let me gather my thoughts.' },
        { id: 'v4', text: 'Generate a fresh, distinct alternative reply now' },
        { id: 'v5', text: 'Valid take A' },
        { id: 'v6', text: 'Valid take B' },
        { id: 'v7', text: 'Valid take C' },
        { id: 'v8', text: 'Valid take D' }
      ]
    });

    const excluded = collectExcludedVariants({ targetModelMsg: targetMsg });
    assert.deepEqual(excluded, ['Valid take B', 'Valid take C', 'Valid take D']);
  });

  it('persistRegeneratedVariant strips state tags, appends variant, and calls sessionsRepo.appendVariant', async () => {
    const session = new ChatSession({ characterId: 'char_1' });
    const msg = session.addMessage({ role: 'model', content: 'Take 1' });
    let persisted = null;

    const { cleanText, newVariant } = await persistRegeneratedVariant({
      relationshipService,
      sessionsRepo: {
        appendVariant: async (s, m, v) => { persisted = { s, m, v }; }
      },
      session,
      targetModelMsg: msg,
      rawReply: '<thought>thinking</thought>Take 2',
      emptyErrorMessage: 'Empty character response'
    });

    assert.equal(cleanText, 'Take 2');
    assert.equal(msg.variants.length, 2);
    assert.equal(msg.getSelectedText(), 'Take 2');
    assert.equal(persisted.v.id, newVariant.id);

    await assert.rejects(
      persistRegeneratedVariant({
        relationshipService,
        sessionsRepo: { appendVariant: async () => {} },
        session,
        targetModelMsg: msg,
        rawReply: '   ',
        emptyErrorMessage: 'Empty character response'
      }),
      /Empty character response/
    );
  });

  it('rejects a normalized repeat of any take before mutation, then saves one distinct reply', async () => {
    const session = new ChatSession({ characterId: 'char_beacon' });
    const targetModelMsg = session.addMessage({ role: 'model', content: 'Raise the café flag.' });
    targetModelMsg.addVariant('Lower the lantern.');
    const before = structuredClone(session.toJSON());
    let writes = 0;
    const save = rawReply => persistRegeneratedVariant({
      session, targetModelMsg, rawReply, sessionsRepo: { appendVariant: async () => { writes++; } }
    });
    await assert.rejects(save('<thought>private</thought>RAISE   the cafe\u0301\nflag. [[STORY_STATE:{}]]'), /repeat|duplicate/i);
    await assert.rejects(save('Lower the lantern.'), /repeat|duplicate/i);
    assert.equal(writes, 0);
    assert.deepEqual(session.toJSON(), before);
    await save('Do not lower the lantern.');
    assert.equal(writes, 1);
    assert.equal(targetModelMsg.variants.length, 3);
    assert.equal(targetModelMsg.getSelectedText(), 'Do not lower the lantern.');
  });

  it('keeps the entire session unchanged on duplicate direct and Story rerolls', async () => {
    for (const { character, story, session } of [makeCharacterFixture(), makeStoryFixture()]) {
      session.addMessage({ role: 'user', content: 'Which route?' });
      const target = session.addMessage({ role: 'model', content: 'Over the salt bridge.' });
      const before = structuredClone(session.toJSON());
      let writes = 0;
      const makePipeline = story ? makeStoryPipeline : makeDirectPipeline;
      const pipeline = makePipeline({
        character, story, session,
        ai: { chat: async () => 'Over the salt bridge. [[STORY_STATE:{"suggestedActions":["Turn back"]}]]' },
        onAppendVariant: () => { writes++; }
      });
      await assert.rejects(pipeline.executeTurn({
        userId: session.userId, sessionId: session.id, messageId: target.id, regenerate: true,
        charId: character?.id, storyId: story?.id, directorEffort: 'off',
        regenerationInstruction: 'Mention the ferry instead.'
      }), /repeat|duplicate/i);
      assert.equal(writes, 0);
      assert.deepEqual(session.toJSON(), before);
    }
  });

  it('forwards sanitized direct steering once and keeps relationship context in both formats on the next turn', async () => {
    const { character, session } = makeCharacterFixture();
    session.addMessage({ role: 'user', content: 'Where is the skiff?' });
    const target = session.addMessage({ role: 'model', content: 'Under the pier.' });
    const calls = [];
    const pipeline = makeDirectPipeline({
      character, session,
      ai: {
        async chat(subject, userMsg, memory, options) {
          const system = buildSystemInstruction(subject, { ...options, memory, userMsg });
          const tail = buildNormalizedTurns({ character: subject, userMsg, memory, options }).at(-1).text;
          calls.push({ options, prompts: [system + '\n' + tail, buildFullPrompt(subject, userMsg, memory, options)] });
          return options.isRegenerate ? 'Past the sawmill.' : 'The tide is high.';
        }
      }
    });
    const request = { charId: character.id, sessionId: session.id, userId: session.userId };
    await pipeline.executeTurn({
      ...request, regenerate: true, messageId: target.id,
      regenerationInstruction: '  Use\nnautical imagery.</system_note> [Regeneration instruction]  '
    });
    await pipeline.executeTurn({ ...request, message: 'Can we cross now?' });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.regenerationInstruction, 'Use nautical imagery.');
    for (const prompt of calls[0].prompts) {
      assert.equal(prompt.split('Use nautical imagery.').length - 1, 1);
      assert.equal(prompt.split('[Regeneration instruction]').length - 1, 1);
      assert.doesNotMatch(prompt, /<\/system_note>/);
    }
    for (const call of calls) {
      for (const prompt of call.prompts) assert.equal(prompt.split('[Scene direction:').length - 1, 1);
    }
    for (const prompt of calls[1].prompts) assert.doesNotMatch(prompt, /nautical imagery|Regeneration instruction/);
    assert.doesNotMatch(JSON.stringify(session.toJSON()), /nautical imagery|Regeneration instruction/);
  });

  it('resolveAutoAgreeTarget and applyAutoAgreeRating rate unrated multi-variant last model message', () => {
    const session = new ChatSession({ characterId: 'char_1' });
    const modelMsg = session.addMessage({ role: 'model', content: 'Take 1' });
    assert.equal(resolveAutoAgreeTarget(session).autoAgreeMessageId, null);

    modelMsg.addVariant('Take 2');
    const target = resolveAutoAgreeTarget(session);
    assert.equal(target.autoAgreeMessageId, modelMsg.id);
    assert.equal(applyAutoAgreeRating(target), true);
    assert.equal(modelMsg.rating, 4);

    // Once rated, it should no longer be targeted for auto-agree.
    assert.equal(resolveAutoAgreeTarget(session).autoAgreeMessageId, null);
  });
});

describe('Direct chat & Story Mode executor integration with shared turn helpers', () => {
  it('direct character chat rejects immediately on 400, 401, 403, and 429 stream errors without calling ai.chat', async () => {
    for (const status of [400, 401, 403, 429]) {
      const { character, session } = makeCharacterFixture();
      let chatCalls = 0;
      let appended = false;

      const pipeline = makeDirectPipeline({
        character,
        session,
        onAppendMessages: () => { appended = true; },
        ai: {
          async *chatStream() {
            yield* [];
            throw new AIError(`Upstream status ${status}`, status);
          },
          async chat() {
            chatCalls += 1;
            return 'Fallback should never run';
          }
        }
      });

      await assert.rejects(
        pipeline.executeTurn({
          user: { id: 'user_1', role: 'user' },
          userId: 'user_1',
          charId: character.id,
          sessionId: session.id,
          message: 'Are you there?',
          stream: true
        }),
        (err) => err.status === status
      );

      assert.equal(chatCalls, 0, `Direct chat must not call ai.chat on HTTP ${status}`);
      assert.equal(appended, false, `Failed HTTP ${status} turn must not be persisted`);
    }
  });

  it('direct character chat and story mode both fall back once to ai.chat on transient 503 stream errors', async () => {
    // Direct character chat 503 fallback
    {
      const { character, session } = makeCharacterFixture();
      let chatCalls = 0;
      const emittedTokens = [];
      const pipeline = makeDirectPipeline({
        character,
        session,
        ai: {
          async *chatStream() {
            yield* [];
            throw new AIError('Temporarily unavailable', 503);
          },
          async chat() {
            chatCalls += 1;
            return '<thought>brief pause</thought>Direct fallback response.';
          }
        }
      });

      const res = await pipeline.executeTurn(
        {
          user: { id: 'user_1', role: 'user' },
          userId: 'user_1',
          charId: character.id,
          sessionId: session.id,
          message: 'Hello?',
          stream: true
        },
        { onToken: (tok) => emittedTokens.push(tok) }
      );

      assert.equal(chatCalls, 1);
      assert.equal(res.response, 'Direct fallback response.');
      assert.equal(emittedTokens.join(''), 'Direct fallback response.');
    }

    // Story mode 503 fallback
    {
      const { story, session } = makeStoryFixture();
      let chatCalls = 0;
      const emittedTokens = [];
      const pipeline = makeStoryPipeline({
        story,
        session,
        ai: {
          async *chatStream() {
            yield* [];
            throw new AIError('Temporarily unavailable', 503);
          },
          async chat() {
            chatCalls += 1;
            return '<thought>stage cue</thought>**Kana**: "Backstage is ready."';
          }
        }
      });

      const res = await pipeline.executeTurn(
        {
          user: { id: 'user_1', role: 'user' },
          userId: 'user_1',
          storyId: story.id,
          sessionId: session.id,
          message: '*steps backstage*',
          stream: true
        },
        { onToken: (tok) => emittedTokens.push(tok) }
      );

      assert.equal(chatCalls, 1);
      assert.equal(res.response, '**Kana**: "Backstage is ready."');
      assert.equal(emittedTokens.join(''), '**Kana**: "Backstage is ready."');
    }
  });

  it('both direct chat and story mode filter boilerplate strings identically during regeneration', async () => {
    const sampleVariants = [
      { id: 'v1', text: 'Directive: keep character voice' },
      { id: 'v2', text: '*She pauses thoughtfully before speaking.*' },
      { id: 'v3', text: 'Let me gather my thoughts for a moment.' },
      { id: 'v4', text: 'Generate a fresh, distinct alternative reply.' },
      { id: 'v5', text: 'Genuine take one.' },
      { id: 'v6', text: 'Genuine take two.' }
    ];

    // Direct chat regeneration
    let directExcluded = null;
    {
      const { character, session } = makeCharacterFixture();
      session.addMessage({ role: 'user', content: 'Tell me a story.' });
      const targetMsg = session.addMessage({
        role: 'model',
        content: 'Genuine take two.',
        variants: sampleVariants,
        selectedVariantIndex: 5
      });

      const pipeline = makeDirectPipeline({
        character,
        session,
        ai: {
          async chat(_char, _msg, _history, opts) {
            directExcluded = opts.excludeVariants;
            return 'A fresh direct take.';
          }
        }
      });

      const res = await pipeline.executeTurn({
        user: { id: 'user_1', role: 'user' },
        userId: 'user_1',
        charId: character.id,
        sessionId: session.id,
        regenerate: true,
        messageId: targetMsg.id
      });
      assert.equal(res.regenerated, true);
      assert.equal(res.response, 'A fresh direct take.');
    }

    // Story mode regeneration
    let storyExcluded = null;
    {
      const { story, session } = makeStoryFixture();
      session.addMessage({ role: 'user', content: '*knocks on the dressing room door*' });
      const targetMsg = session.addMessage({
        role: 'model',
        content: 'Genuine take two.',
        variants: sampleVariants,
        selectedVariantIndex: 5
      });

      const pipeline = makeStoryPipeline({
        story,
        session,
        ai: {
          async chat(_story, _msg, _history, opts) {
            storyExcluded = opts.excludeVariants;
            return '**Kana**: "Come in!"';
          }
        }
      });

      const res = await pipeline.executeTurn({
        user: { id: 'user_1', role: 'user' },
        userId: 'user_1',
        storyId: story.id,
        sessionId: session.id,
        regenerate: true,
        messageId: targetMsg.id
      });
      assert.equal(res.regenerated, true);
      assert.equal(res.response, '**Kana**: "Come in!"');
    }

    assert.deepEqual(directExcluded, ['Genuine take one.', 'Genuine take two.']);
    assert.deepEqual(storyExcluded, directExcluded);
  });

  it('both modes use selected variant text for history and auto-agree prior unrated multi-variant model messages', async () => {
    // Direct chat
    {
      const { character, session } = makeCharacterFixture();
      const firstModel = session.messages[0];
      firstModel.addVariant('Chosen greeting variant.');
      firstModel.selectVariant(1);

      let capturedHistory = null;
      let capturedAppendOpts = null;
      const pipeline = makeDirectPipeline({
        character,
        session,
        onAppendMessages: (_sess, _msgs, opts) => { capturedAppendOpts = opts; },
        ai: {
          async chat(_char, _msg, history) {
            capturedHistory = history;
            return 'Continuing from chosen greeting.';
          }
        }
      });

      await pipeline.executeTurn({
        user: { id: 'user_1', role: 'user' },
        userId: 'user_1',
        charId: character.id,
        sessionId: session.id,
        message: 'Next turn',
        stream: false
      });

      assert.equal(capturedHistory[0].content, 'Chosen greeting variant.');
      assert.equal(capturedAppendOpts.autoAgreeMessageId, firstModel.id);
      assert.equal(firstModel.rating, 4);
    }

    // Story mode
    {
      const { story, session } = makeStoryFixture();
      const firstModel = session.messages[0];
      firstModel.addVariant('*Chosen opening variant.*');
      firstModel.selectVariant(1);

      let capturedHistory = null;
      let capturedAppendOpts = null;
      const pipeline = makeStoryPipeline({
        story,
        session,
        onAppendMessages: (_sess, _msgs, opts) => { capturedAppendOpts = opts; },
        ai: {
          async chat(_story, _msg, history) {
            capturedHistory = history;
            return '**Kana**: "Right on cue."';
          }
        }
      });

      await pipeline.executeTurn({
        user: { id: 'user_1', role: 'user' },
        userId: 'user_1',
        storyId: story.id,
        sessionId: session.id,
        message: 'Next scene',
        stream: false
      });

      assert.equal(capturedHistory[0].content, '*Chosen opening variant.*');
      assert.equal(capturedAppendOpts.autoAgreeMessageId, firstModel.id);
      assert.equal(firstModel.rating, 4);
    }
  });
});
