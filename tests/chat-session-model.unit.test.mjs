import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ChatSessionModel } from '../shared/client/chat-session-model.js';

function createModel(clientOverrides = {}, options = {}) {
  const calls = [];
  const client = {
    updateChatMessage: async (...args) => {
      calls.push({ fn: 'updateChatMessage', args });
      return { success: true };
    },
    sendChatMessageStream: async (payload, onToken, onDone, opts) => {
      calls.push({ fn: 'sendChatMessageStream', payload });
      opts?.onDirector?.({ beat: 'opening' }, { type: 'director' });
      onToken('Hello ');
      onToken('world');
      await onDone({
        sessionId: payload.sessionId,
        response: 'Hello world',
        userMessage: { id: 'u_final', role: 'user', content: payload.message },
        aiMessage: {
          id: 'ai_final',
          role: 'model',
          content: 'Hello world',
          selectedVariantIndex: 0,
          variants: [{ id: 'v1', text: 'Hello world' }]
        },
        relationship: { affinity: 20, trust: 15, strain: 1, relationshipStage: 'Friend', relationshipMood: 'Warm' }
      });
    },
    sendStoryTurnStream: async (payload, hooks) => {
      calls.push({ fn: 'sendStoryTurnStream', payload });
      hooks.onDirector?.({ beat: 'story_beat' }, { type: 'director' });
      hooks.onToken?.('Chapter ');
      hooks.onToken?.('two');
      await hooks.onDone?.({
        sessionId: payload.sessionId,
        response: 'Chapter two',
        storyState: { scene: 'harbor', tension: 3 },
        messageMetadata: { narrator: true }
      });
    },
    sendChatMessage: async (payload) => {
      calls.push({ fn: 'sendChatMessage', payload });
      return { response: 'Continued line' };
    },
    getChatSession: async (sessionId) => {
      calls.push({ fn: 'getChatSession', sessionId });
      return { id: sessionId, characterId: 'c1', messages: [{ id: 'recovered', role: 'model', content: 'Recovered' }] };
    },
    rewindChatSession: async (sessionId, messageId) => {
      calls.push({ fn: 'rewindChatSession', sessionId, messageId });
      return { id: sessionId, characterId: 'c1', messages: [{ id: messageId, role: 'user', content: 'Kept' }] };
    },
    updateSessionRelationship: async (sessionId, payload) => {
      calls.push({ fn: 'updateSessionRelationship', sessionId, payload });
      return { relationship: { affinity: payload.affinity, trust: 10, strain: 0 } };
    },
    deleteChatSession: async (sessionId) => {
      calls.push({ fn: 'deleteChatSession', sessionId });
      return { success: true };
    },
    ...clientOverrides
  };

  const model = new ChatSessionModel({
    client,
    debounceMs: 5000,
    setActiveSession: () => {},
    clearActiveSession: () => {},
    ...options
  });
  return { model, calls, client };
}

describe('ChatSessionModel', () => {
  it('supports subscribe/unsubscribe, ignores non-function listeners, and updates setters', () => {
    const { model } = createModel();
    const events = [];

    const noopUnsub = model.subscribe('not-a-fn');
    assert.equal(typeof noopUnsub, 'function');
    noopUnsub();

    const unsub = model.subscribe((state) => events.push({
      mode: state.mode,
      provider: state.provider,
      reasoningLevel: state.reasoningLevel,
      persona: state.activePersonaId
    }));

    model.setCharacter({ id: 'c1', name: 'Kana' });
    model.setProvider('colab_glm');
    model.setReasoningLevel('HIGH');
    model.setReasoningLevel('invalid-level');
    model.setActivePersonaId('persona_2');
    model.setStory({ id: 'st_1', title: 'Arc' });
    unsub();
    model.setProvider('gemini');

    assert.equal(events.length, 6);
    assert.equal(events[1].provider, 'colab_glm');
    assert.equal(events[2].reasoningLevel, 'high');
    assert.equal(events[3].reasoningLevel, 'off');
    assert.equal(events[4].persona, 'persona_2');
    assert.equal(events[5].mode, 'story');
    model.destroy();
  });

  it('flushVariantSync flushes a targeted message or all queued variant syncs immediately', async () => {
    const { model, calls } = createModel();
    model.setSession({
      id: 's1',
      characterId: 'c1',
      messages: [
        { id: 'm1', role: 'model', content: 'A1', selectedVariantIndex: 0, variants: [{ id: 'a1', text: 'A1' }, { id: 'a2', text: 'A2' }] },
        { id: 'm2', role: 'model', content: 'B1', selectedVariantIndex: 0, variants: [{ id: 'b1', text: 'B1' }, { id: 'b2', text: 'B2' }] }
      ]
    });

    model.swipeVariant('m1', 1);
    model.swipeVariant('m2', 1);
    assert.equal(calls.length, 0);

    await model.flushVariantSync('m1');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, ['s1', 'm1', { selectedVariantIndex: 1 }]);

    await model.flushVariantSync();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].args, ['s1', 'm2', { selectedVariantIndex: 1 }]);

    // Flushing non-existent msgId is a clean no-op
    await model.flushVariantSync('unknown');
    assert.equal(calls.length, 2);
    model.destroy();
  });

  it('sendMessage handles character mode streaming, colab_glm reasoningLevel, and callbacks', async () => {
    const { model, calls } = createModel();
    model.setCharacter({ id: 'c1', name: 'Aira' });
    model.setProvider('colab_glm');
    model.setReasoningLevel('medium');
    model.setSession({ id: 's1', characterId: 'c1', provider: 'colab_glm', messages: [] });

    const tokens = [];
    const directors = [];
    let doneResult = null;

    const finalized = await model.sendMessage('Hi there', {
      onToken: (tok, acc) => tokens.push({ tok, acc }),
      onDirector: (beat) => directors.push(beat),
      onDone: (_chunk, fin) => { doneResult = fin; }
    });

    assert.equal(calls[0].fn, 'sendChatMessageStream');
    assert.equal(calls[0].payload.charId, 'c1');
    assert.equal(calls[0].payload.reasoningLevel, 'medium');
    assert.deepEqual(tokens, [
      { tok: 'Hello ', acc: 'Hello ' },
      { tok: 'world', acc: 'Hello world' }
    ]);
    assert.deepEqual(directors, [{ beat: 'opening' }]);
    assert.equal(finalized.response, 'Hello world');
    assert.equal(doneResult.aiMessage.id, 'ai_final');
    assert.equal(model.getState().isStreaming, false);
    assert.equal(model.getState().streamingBuffer, '');
    assert.equal(model.getState().activeDirectorBeat, null);
    assert.equal(model.getState().session.messages.length, 2);
    assert.equal(model.getState().session.affinity, 20);
  });

  it('sendMessage handles story mode via sendStoryTurnStream and autoPlayTurn', async () => {
    const { model, calls } = createModel();
    model.setStory({ id: 'story_9', title: 'Harbor' });
    model.setSession({ id: 's_story', mode: 'story', storyId: 'story_9', messages: [] });

    const finalized = await model.autoPlayTurn();
    assert.equal(calls[0].fn, 'sendStoryTurnStream');
    assert.equal(calls[0].payload.storyId, 'story_9');
    assert.equal(calls[0].payload.autoPlay, true);
    assert.equal(calls[0].payload.message, '');
    assert.equal(finalized.response, 'Chapter two');
    assert.deepEqual(model.getState().storyState, { scene: 'harbor', tension: 3 });
    assert.equal(model.getState().session.messages.length, 1);
    assert.deepEqual(model.getState().session.messages[0].metadata, { narrator: true });
  });

  it('bounds a stalled session reload after a story stream fails', async (t) => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    const signal = AbortSignal.abort(new Error('Recovery timed out'));
    const timeout = t.mock.method(AbortSignal, 'timeout', () => signal);
    let reloadSignal;
    const client = new UniverseClient({
      fetchImpl: async (url, options) => {
        if (url.includes('/api/chat?')) return new Response('data: {"error":"Generation failed"}\n\n');
        reloadSignal = options.signal;
        reloadSignal?.throwIfAborted();
        return Response.json({ id: 's', messages: [] });
      },
    });
    const model = new ChatSessionModel({ client, setActiveSession: () => {} });
    model.setSession({ id: 's', mode: 'story', storyId: 'story', messages: [] });
    await assert.rejects(model.sendMessage('*knock*'), /Generation failed/);
    assert.equal(reloadSignal, signal);
    assert.ok(timeout.mock.calls[0].arguments[0] > 0 && timeout.mock.calls[0].arguments[0] <= 10000);
    assert.equal(model.getState().isStreaming, false);
    assert.deepEqual(model.getState().session.messages, []);
  });

  it('sendMessage recovers via getChatSession on stream error, and removes temp user msg if recovery fails', async () => {
    // 1. Recovery succeeds
    const { model: m1 } = createModel({
      sendChatMessageStream: async () => {
        throw new Error('Stream dropped');
      }
    });
    m1.setCharacter({ id: 'c1', name: 'Aira' });
    m1.setSession({ id: 's1', characterId: 'c1', messages: [] });

    await assert.rejects(() => m1.sendMessage('Test'), /Stream dropped/);
    assert.equal(m1.getState().isStreaming, false);
    assert.equal(m1.getState().session.messages[0].id, 'recovered');

    // 2. Recovery also fails -> temp user message stripped
    const { model: m2 } = createModel({
      sendChatMessageStream: async () => {
        throw new Error('Stream failed');
      },
      getChatSession: async () => {
        throw new Error('Recovery offline');
      }
    });
    m2.setCharacter({ id: 'c1', name: 'Aira' });
    m2.setSession({ id: 's2', characterId: 'c1', messages: [{ id: 'm0', role: 'model', content: 'Greeting' }] });

    await assert.rejects(() => m2.sendMessage('Will rollback'), /Stream failed/);
    assert.equal(m2.getState().isStreaming, false);
    assert.deepEqual(m2.getState().session.messages.map((m) => m.id), ['m0']);
  });

  it('sendMessage returns null when guards fail (no session, missing character/storyId)', async () => {
    const { model } = createModel();
    assert.equal(await model.sendMessage('Hi'), null);

    model.setSession({ id: 's1', characterId: 'c1', messages: [] });
    assert.equal(await model.sendMessage('Hi'), null);

    model.setSession({ id: 's_story', mode: 'story', messages: [] });
    assert.equal(await model.sendMessage('Hi'), null);
  });

  it('regenerateVariant updates in-place when message returned and falls back to getChatSession otherwise', async () => {
    const { model, calls } = createModel({
      sendChatMessage: async (payload) => {
        calls.push({ fn: 'sendChatMessage', payload });
        if (payload.messageId === 'm1') {
          return {
            message: { id: 'm1', role: 'model', content: 'Regenerated v2' },
            relationship: { relationshipMood: 'Playful' }
          };
        }
        return { sessionId: 's1' };
      }
    });
    model.setCharacter({ id: 'c1', name: 'Aira' });
    model.setSession({
      id: 's1',
      characterId: 'c1',
      messages: [{ id: 'm1', role: 'model', content: 'Original v1' }]
    });

    await model.regenerateVariant('m1');
    assert.equal(model.getState().session.messages[0].content, 'Regenerated v2');
    assert.equal(model.getState().session.relationshipMood, 'Playful');

    await model.regenerateVariant('m2');
    assert.equal(model.getState().session.messages[0].id, 'recovered');
  });

  it('continueScene appends returned message or synthesizes fallback AI message', async () => {
    const { model } = createModel({
      sendChatMessage: async (payload) => {
        if (payload.customFlag) {
          return {
            sessionId: 's1',
            message: { id: 'm_cont', role: 'model', content: 'Next beat', metadata: { tone: 'tense' } },
            messageMetadata: { beat: 2 },
            relationship: { affinity: 30, trust: 25, strain: 0, relationshipStage: 'Close', relationshipMood: 'Warm' }
          };
        }
        return { response: 'Synthesized beat' };
      }
    });
    model.setCharacter({ id: 'c1', name: 'Aira' });
    model.setSession({ id: 's1', characterId: 'c1', messages: [] });

    const res1 = await model.continueScene({ customFlag: true });
    assert.equal(res1.message.id, 'm_cont');
    assert.deepEqual(res1.message.metadata, { beat: 2, tone: 'tense' });
    assert.equal(model.getState().session.affinity, 30);

    const res2 = await model.continueScene();
    assert.equal(res2.message.content, 'Synthesized beat');
    assert.equal(model.getState().session.messages.length, 2);
  });

  it('supports editMessage, togglePinMessage, rateMessage, rewindToMessage, and updateRelationship', async () => {
    const { model, calls } = createModel({
      updateChatMessage: async (sessionId, messageId, payload) => {
        calls.push({ fn: 'updateChatMessage', sessionId, messageId, payload });
        if ('content' in payload) {
          return { session: { id: sessionId, characterId: 'c1', messages: [{ id: messageId, role: 'user', content: payload.content, isPinned: false, rating: 0 }] } };
        }
        if ('isPinned' in payload) {
          return { session: { id: sessionId, characterId: 'c1', messages: [{ id: messageId, role: 'user', content: 'Edited', isPinned: payload.isPinned, rating: 0 }] } };
        }
        return { success: true };
      }
    });

    // Guard checks without session
    assert.equal(await model.editMessage('m1', 'x'), null);
    assert.equal(await model.togglePinMessage('m1'), null);
    assert.equal(await model.rateMessage('m1', 1), null);
    assert.equal(await model.rewindToMessage('m1'), null);
    assert.equal(await model.updateRelationship({ affinity: 5 }), null);

    model.setCharacter({ id: 'c1', name: 'Aira' });
    model.setSession({
      id: 's1',
      characterId: 'c1',
      messages: [{ id: 'm1', role: 'user', content: 'Initial', isPinned: false, rating: 0 }]
    });

    await model.editMessage('m1', 'Edited');
    assert.equal(model.getState().session.messages[0].content, 'Edited');

    assert.equal(await model.togglePinMessage('nonexistent'), null);
    await model.togglePinMessage('m1');
    assert.equal(model.getState().session.messages[0].isPinned, true);

    await model.rateMessage('m1', 1);
    assert.equal(model.getState().session.messages[0].rating, 1);

    await model.rewindToMessage('m1');
    assert.equal(model.getState().session.messages[0].content, 'Kept');

    await model.updateRelationship({ affinity: 42 });
    assert.equal(model.getState().session.affinity, 42);

    // Also test updateRelationship returning full res.session
    const { model: m2 } = createModel({
      updateSessionRelationship: async () => ({
        session: { id: 's1', characterId: 'c1', affinity: 99, messages: [] }
      })
    });
    m2.setSession({ id: 's1', characterId: 'c1', messages: [] });
    await m2.updateRelationship({ affinity: 99 });
    assert.equal(m2.getState().session.affinity, 99);
  });
});
