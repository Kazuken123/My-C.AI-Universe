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
  throw Error('Use scripts/run-tests.js for isolated storage.');
}

writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { chatSessionRepository: repo } = await import('../backend/repositories/ChatSessionRepository.js');
const { ChatSession, snapshot, memoryKey } = await import('../backend/models/ChatSession.js');
const { Character } = await import('../backend/models/Character.js');
const { ChatController } = await import('../backend/controllers/chat.controller.js');
const { MemoryController } = await import('../backend/controllers/memory.controller.js');
const { VoiceService } = await import('../backend/services/voice.service.js');
const { relationshipService } = await import('../backend/services/relationship.service.js');
const { NotFoundError } = await import('../backend/core/errors.js');
const { ChatSessionModel } = await import('../shared/client/chat-session-model.js');

const db = getDatabase();
after(closeDatabase);

let seq = 0;

function mockResponse() {
  return {
    statusCode: 200,
    body: null,
    status(n) {
      this.statusCode = n;
      return this;
    },
    json(v) {
      this.body = v;
      return this;
    }
  };
}

async function seedSessionWithMessages(messageCount, { includeStateMemory = false, mode = 'character' } = {}) {
  const n = ++seq;
  const userId = `lw_user_${n}`;
  const charId = `lw_char_${n}`;
  const storyId = `lw_story_${n}`;

  await db
    .prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'hash','User','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')")
    .run(userId, userId);

  if (mode === 'story') {
    await db
      .prepare("INSERT INTO stories (id,title,tagline,world_premise,origin_type,created_at,updated_at) VALUES (?,'Story','Tag','Premise','original','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')")
      .run(storyId);
  } else {
    await db
      .prepare("INSERT INTO characters (id,name,system_prompt,voice_id,created_at,updated_at) VALUES (?,'Kana','Prompt','voice_model_abc','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')")
      .run(charId);
  }

  const stateMemory = {
    kind: 'fact',
    content: 'User prefers espresso',
    evidence: 'I drink espresso',
    messageId: `seed_${n}`,
    createdAt: '2026-01-01T00:00:01.000Z'
  };

  const session = new ChatSession({
    userId,
    ...(mode === 'story' ? { mode: 'story', storyId } : { mode: 'character', characterId: charId }),
    affinity: 20,
    trust: 18,
    strain: 2,
    relationshipStage: 'Acquaintance / Comrade',
    relationshipMood: 'Warm',
    narrativeState: includeStateMemory ? { memories: [stateMemory], forgottenMemoryKeys: [] } : {}
  });

  const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
  for (let i = 0; i < messageCount; i++) {
    const createdAt = new Date(baseMs + i * 1000).toISOString();
    const msg = session.addMessage({
      role: i % 2 === 0 ? 'model' : 'user',
      content: `Turn ${i}: ${'Detailed roleplay narrative content '.repeat(20)}`,
      createdAt
    });
    if (i % 2 === 0) {
      msg.addVariant(`Turn ${i} alternative take: ${'Alternate dialogue '.repeat(10)}`);
      msg.selectVariant(0);
    }
  }

  const firstMsg = session.messages[0];
  await repo.save(session, null, {
    events: firstMsg
      ? [{ kind: 'initial', position: 0, messageId: firstMsg.id, before: snapshot(session), after: snapshot(session) }]
      : []
  });

  return {
    userId,
    charId,
    storyId,
    session,
    stateMemoryKey: includeStateMemory ? memoryKey(stateMemory) : null
  };
}

async function trackQueriesAndHydration(fn) {
  let queryCount = 0;
  let hydrateCalls = 0;

  const origPrepare = db.prepare.bind(db);
  const origHydrate = repo._hydrateSession.bind(repo);

  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    return {
      ...stmt,
      get: async (...args) => {
        queryCount++;
        return await stmt.get(...args);
      },
      all: async (...args) => {
        queryCount++;
        return await stmt.all(...args);
      },
      run: async (...args) => {
        queryCount++;
        return await stmt.run(...args);
      }
    };
  };

  repo._hydrateSession = async (...args) => {
    hydrateCalls++;
    return await origHydrate(...args);
  };

  try {
    const result = await fn();
    return { result, queryCount, hydrateCalls };
  } finally {
    db.prepare = origPrepare;
    repo._hydrateSession = origHydrate;
  }
}

test('ChatSessionRepository exposes lightweight read helpers that never call _hydrateSession', async () => {
  const { userId, session } = await seedSessionWithMessages(20);
  const targetMsg = session.messages[10];
  const lastMsg = session.messages.at(-1);

  const metaScoped = await trackQueriesAndHydration(() => repo.findMetaById(session.id, userId));
  assert.equal(metaScoped.hydrateCalls, 0);
  assert.equal(metaScoped.queryCount, 1);
  assert.equal(metaScoped.result.id, session.id);
  assert.equal(metaScoped.result.messages.length, 0);
  assert.equal(metaScoped.result.affinity, 20);

  // Cross-user isolation
  assert.equal(await repo.findMetaById(session.id, 'wrong_user'), null);
  assert.equal(await repo.findMetaById(session.id, null), null);

  // Admin metadata read
  const metaAdmin = await trackQueriesAndHydration(() => repo.findMetaByIdAdmin(session.id));
  assert.equal(metaAdmin.hydrateCalls, 0);
  assert.equal(metaAdmin.queryCount, 1);
  assert.equal(metaAdmin.result.id, session.id);
  assert.equal(metaAdmin.result.messages.length, 0);

  // Single-message read with variants
  const singleMsg = await trackQueriesAndHydration(() => repo.findMessageById(session.id, targetMsg.id));
  assert.equal(singleMsg.hydrateCalls, 0);
  assert.equal(singleMsg.queryCount, 2);
  assert.equal(singleMsg.result.id, targetMsg.id);
  assert.equal(singleMsg.result.position, 10);
  assert.equal(singleMsg.result.variants.length, 2);

  // Cross-session message isolation
  assert.equal(await repo.findMessageById('other_session', targetMsg.id), null);

  // Last message position lookup
  const lastPos = await trackQueriesAndHydration(() => repo.findLastMessagePosition(session.id));
  assert.equal(lastPos.hydrateCalls, 0);
  assert.equal(lastPos.queryCount, 1);
  assert.deepEqual(lastPos.result, { position: 19, messageId: lastMsg.id });

  // Empty session fallback
  const emptyPos = await repo.findLastMessagePosition('nonexistent_session');
  assert.deepEqual(emptyPos, { position: -1, messageId: null });
});

test('All seven endpoints maintain O(1) query counts, 0 hydrations, and < 5 KB delta responses across 20, 100, and 300 messages', async () => {
  const sizes = [20, 100, 300];
  const metricsBySize = new Map();

  for (const count of sizes) {
    const f = await seedSessionWithMessages(count, { includeStateMemory: true });
    const targetModelMsg = f.session.messages[Math.floor(count / 2) * 2 - 2]; // even index => model message
    const lastMsg = f.session.messages.at(-1);

    const charObj = new Character({ id: f.charId, name: 'Kana', voiceId: 'voice_model_abc' });
    const mockCharRepo = { findById: async (id) => (id === f.charId ? charObj : null) };
    const chatCtrl = new ChatController(
      repo,
      mockCharRepo,
      { findDefault: async () => null, findById: async () => null },
      { getMemories: async () => [], getSessionStorySummary: async () => '' },
      {},
      relationshipService,
      {}
    );

    // 1. PUT /api/chats/:sessionId/messages/:messageId (pin)
    const pinRes = mockResponse();
    const pinTrack = await trackQueriesAndHydration(() =>
      chatCtrl.updateChatMessage(
        { user: { id: f.userId }, params: { sessionId: f.session.id, messageId: targetModelMsg.id }, body: { isPinned: true } },
        pinRes
      )
    );
    assert.equal(pinRes.statusCode, 200);
    assert.equal(pinTrack.hydrateCalls, 0);
    assert.equal(pinRes.body.session, undefined, 'pin response must omit full session');
    assert.equal(pinRes.body.messages, undefined, 'pin response must omit full messages array');
    assert.equal(pinRes.body.message.isPinned, true);
    const pinBytes = Buffer.byteLength(JSON.stringify(pinRes.body), 'utf8');
    assert.ok(pinBytes < 5120, `pin response too large (${pinBytes} bytes) at ${count} messages`);

    // 2. PUT /api/chats/:sessionId/messages/:messageId (content edit)
    const editRes = mockResponse();
    const editTrack = await trackQueriesAndHydration(() =>
      chatCtrl.updateChatMessage(
        { user: { id: f.userId }, params: { sessionId: f.session.id, messageId: targetModelMsg.id }, body: { content: 'Edited take.' } },
        editRes
      )
    );
    assert.equal(editRes.statusCode, 200);
    assert.equal(editTrack.hydrateCalls, 0);
    assert.equal(editRes.body.session, undefined);
    assert.equal(editRes.body.message.content, 'Edited take.');
    assert.ok(editRes.body.relationship, 'content edit must return restored relationship state');
    assert.ok(editRes.body.narrativeState, 'content edit must return restored narrativeState');
    assert.equal(typeof editRes.body.revision, 'number');
    assert.equal(typeof editRes.body.updatedAt, 'string');
    const editBytes = Buffer.byteLength(JSON.stringify(editRes.body), 'utf8');
    assert.ok(editBytes < 5120, `edit response too large (${editBytes} bytes) at ${count} messages`);

    // 3. PUT /api/chats/:sessionId/relationship
    const relRes = mockResponse();
    const relTrack = await trackQueriesAndHydration(() =>
      chatCtrl.updateSessionRelationship(
        {
          user: { id: f.userId },
          params: { sessionId: f.session.id },
          body: { affinity: 55, trust: 50, strain: 5, relationshipStage: 'Close Friend / Confidant', relationshipMood: 'Warm' }
        },
        relRes
      )
    );
    assert.equal(relRes.statusCode, 200);
    assert.equal(relTrack.hydrateCalls, 0);
    assert.equal(relRes.body.session, undefined);
    assert.equal(relRes.body.messages, undefined);
    assert.equal(relRes.body.relationship.affinity, 55);
    const relBytes = Buffer.byteLength(JSON.stringify(relRes.body), 'utf8');
    assert.ok(relBytes < 5120, `relationship response too large (${relBytes} bytes) at ${count} messages`);

    // Verify director state event recorded exact last message position & messageId
    const eventsAfterDirector = await repo.listStateEvents(f.session.id);
    const directorEvent = eventsAfterDirector.find((e) => e.kind === 'director');
    assert.ok(directorEvent, 'director event must be recorded');
    assert.equal(directorEvent.position, count - 1);
    assert.equal(directorEvent.message_id, lastMsg.id);

    // 4. PUT /api/chats/:sessionId/voice
    const voiceRes = mockResponse();
    const voiceTrack = await trackQueriesAndHydration(() =>
      chatCtrl.updateSessionVoice(
        { user: { id: f.userId }, params: { sessionId: f.session.id }, body: { voiceIdOverride: 'voice_custom_99', voiceNameOverride: 'Custom Voice' } },
        voiceRes
      )
    );
    assert.equal(voiceRes.statusCode, 200);
    assert.equal(voiceTrack.hydrateCalls, 0);
    assert.equal(voiceRes.body.session, undefined);
    assert.equal(voiceRes.body.messages, undefined);
    assert.equal(voiceRes.body.voiceIdOverride, 'voice_custom_99');
    const voiceBytes = Buffer.byteLength(JSON.stringify(voiceRes.body), 'utf8');
    assert.ok(voiceBytes < 5120, `voice response too large (${voiceBytes} bytes) at ${count} messages`);

    // 5. GET /api/memories (owner & admin fallback)
    const memCtrl = new MemoryController(
      {
        getMemories: async () => [],
        getSessionStorySummary: async () => '',
        repository: {
          findById: async (id) => (id === 'db_mem_1' ? { id: 'db_mem_1', sessionId: f.session.id, characterId: f.charId } : null)
        },
        deleteMemory: async () => true
      },
      mockCharRepo,
      repo
    );

    const memOwnerRes = mockResponse();
    const memOwnerTrack = await trackQueriesAndHydration(() =>
      memCtrl.getMemories({ user: { id: f.userId }, query: { characterId: f.charId, sessionId: f.session.id } }, memOwnerRes)
    );
    assert.equal(memOwnerRes.statusCode, 200);
    assert.equal(memOwnerTrack.hydrateCalls, 0);
    assert.equal(memOwnerRes.body.memories.length, 1);

    const memAdminRes = mockResponse();
    const memAdminTrack = await trackQueriesAndHydration(() =>
      memCtrl.getMemories(
        { user: { id: 'admin_other', role: 'admin', isAdmin: () => true }, query: { characterId: f.charId, sessionId: f.session.id } },
        memAdminRes
      )
    );
    assert.equal(memAdminRes.statusCode, 200);
    assert.equal(memAdminTrack.hydrateCalls, 0);
    assert.equal(memAdminRes.body.memories.length, 1);

    // 6. DELETE /api/memories/:id (DB memory + state memory forgetting)
    const delDbMemRes = mockResponse();
    const delDbMemTrack = await trackQueriesAndHydration(() =>
      memCtrl.deleteMemory({ user: { id: f.userId }, params: { id: 'db_mem_1' } }, delDbMemRes)
    );
    assert.equal(delDbMemRes.statusCode, 200);
    assert.equal(delDbMemTrack.hydrateCalls, 0);

    const delStateMemRes = mockResponse();
    const delStateMemTrack = await trackQueriesAndHydration(() =>
      memCtrl.deleteMemory({ user: { id: f.userId }, params: { id: `state:${f.session.id}:${f.stateMemoryKey}` } }, delStateMemRes)
    );
    assert.equal(delStateMemRes.statusCode, 200);
    assert.equal(delStateMemTrack.hydrateCalls, 0);

    const eventsAfterForget = await repo.listStateEvents(f.session.id);
    const forgetEvent = eventsAfterForget.find((e) => e.kind === 'forget');
    assert.ok(forgetEvent, 'forget event must be recorded');
    assert.equal(forgetEvent.position, count - 1);
    assert.equal(forgetEvent.message_id, lastMsg.id);

    // 7. POST /api/voice/synthesize (VoiceService.synthesizeMessageVoice)
    process.env.FISH_AUDIO_API_KEY = 'test_fish_key';
    const voiceSvc = new VoiceService(
      { getCachedVoiceAudio: async () => ({ buffer: Buffer.from('mp3'), mimeType: 'audio/mpeg' }) },
      repo,
      mockCharRepo
    );
    await assert.rejects(
      () => voiceSvc.synthesizeMessageVoice({ userId: 'intruder', sessionId: f.session.id, messageId: targetModelMsg.id }),
      NotFoundError
    );
    const ttsTrack = await trackQueriesAndHydration(() =>
      voiceSvc.synthesizeMessageVoice({ userId: f.userId, sessionId: f.session.id, messageId: targetModelMsg.id })
    );
    assert.equal(ttsTrack.hydrateCalls, 0);
    assert.equal(ttsTrack.result.cacheHit, true);

    // 8. DELETE /api/chats/:sessionId
    const delChatRes = mockResponse();
    const delChatTrack = await trackQueriesAndHydration(() =>
      chatCtrl.deleteChatSession({ user: { id: f.userId }, params: { sessionId: f.session.id } }, delChatRes)
    );
    assert.equal(delChatRes.statusCode, 200);
    assert.equal(delChatTrack.hydrateCalls, 0);

    metricsBySize.set(count, {
      pinQueries: pinTrack.queryCount,
      relQueries: relTrack.queryCount,
      voiceQueries: voiceTrack.queryCount,
      memOwnerQueries: memOwnerTrack.queryCount,
      ttsQueries: ttsTrack.queryCount,
      deleteQueries: delChatTrack.queryCount
    });
  }

  // Assert constant O(1) query counts across 20, 100, and 300 messages
  assert.deepEqual(metricsBySize.get(20), metricsBySize.get(100));
  assert.deepEqual(metricsBySize.get(100), metricsBySize.get(300));
});

test('Content edit on lightweight story session invalidates later story_memories via SQL cutoff fallback', async () => {
  const f = await seedSessionWithMessages(4, { mode: 'story' });
  const lastMsg = f.session.messages.at(-1); // position 3, createdAt = +3s

  // Insert story memories before and after the last message (no messages or events exist at position >= 4)
  await db
    .prepare('INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES (?,?,?,?,?,?)')
    .run('sm_keep', f.storyId, f.session.id, 'event', 'Earlier scene event', '2026-01-01T00:00:02.500Z');
  await db
    .prepare('INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES (?,?,?,?,?,?)')
    .run('sm_drop', f.storyId, f.session.id, 'event', 'Later scene event after last message', '2026-01-01T00:00:10.000Z');

  // Edit the last message (role === 'user' at position 3 => restoreStateAt(2) => invalidateEventsFrom = 3, OR model at position 2)
  // Let's edit a model message at the very end so invalidateEventsFrom = position + 1 has no later messages or events!
  const appendedModel = f.session.addMessage({
    role: 'model',
    content: 'Final narrative beat',
    createdAt: '2026-01-01T00:00:05.000Z'
  });
  await repo.appendMessages(f.session, [appendedModel]);

  const chatCtrl = new ChatController(repo);
  const res = mockResponse();
  const track = await trackQueriesAndHydration(() =>
    chatCtrl.updateChatMessage(
      { user: { id: f.userId }, params: { sessionId: f.session.id, messageId: appendedModel.id }, body: { content: 'Revised final beat' } },
      res
    )
  );
  assert.equal(res.statusCode, 200);
  assert.equal(track.hydrateCalls, 0);

  const remaining = await db.prepare('SELECT id FROM story_memories WHERE session_id = ? ORDER BY created_at ASC').all(f.session.id);
  assert.deepEqual(
    remaining.map((r) => r.id),
    ['sm_keep'],
    'story_memories created after the edited last message must be invalidated even on lightweight sessions'
  );
  assert.ok(lastMsg.id);
});

test('ChatSessionModel merges slim delta responses for editMessage, togglePinMessage, rateMessage, and updateRelationship', async () => {
  const fakeClient = {
    updateChatMessage: async (sessionId, messageId, payload) => {
      if (payload.content) {
        return {
          sessionId,
          message: { id: messageId, role: 'model', content: payload.content, isPinned: false, rating: 0, selectedVariantIndex: 0, variants: [{ id: 'v1', text: payload.content }] },
          revision: 5,
          updatedAt: '2026-02-01T00:00:00.000Z',
          relationship: { affinity: 40, trust: 38, strain: 0, relationshipStage: 'Close Friend / Confidant', relationshipMood: 'Warm' },
          narrativeState: { lastChange: 'Restored', story: { sceneTitle: 'Restored Scene', presentCastNames: ['Kana'] } }
        };
      }
      if (typeof payload.isPinned === 'boolean') {
        return {
          sessionId,
          message: { id: messageId, role: 'model', content: 'Hello', isPinned: payload.isPinned, rating: 0, selectedVariantIndex: 0, variants: [{ id: 'v1', text: 'Hello' }] },
          revision: 6,
          updatedAt: '2026-02-01T00:00:01.000Z'
        };
      }
      return {
        sessionId,
        message: { id: messageId, role: 'model', content: 'Hello', isPinned: true, rating: payload.rating, selectedVariantIndex: 0, variants: [{ id: 'v1', text: 'Hello' }] },
        revision: 7,
        updatedAt: '2026-02-01T00:00:02.000Z'
      };
    },
    updateSessionRelationship: async (sessionId, payload) => ({
      success: true,
      sessionId,
      relationship: { affinity: payload.affinity, trust: payload.trust, strain: 0, relationshipStage: 'Crush / Infatuated', relationshipMood: 'Warm' },
      narrativeState: { lastChange: 'Relationship adjusted by Director.' },
      revision: 8,
      updatedAt: '2026-02-01T00:00:03.000Z'
    })
  };

  const model = new ChatSessionModel({
    client: fakeClient,
    setActiveSession: () => {},
    clearActiveSession: () => {}
  });

  model.setSession({
    id: 'sess_story_1',
    mode: 'story',
    storyId: 'story_1',
    revision: 4,
    affinity: 10,
    messages: [
      { id: 'm1', role: 'model', content: 'Hello', isPinned: false, rating: 0, selectedVariantIndex: 0, variants: [{ id: 'v1', text: 'Hello' }] },
      { id: 'm2', role: 'user', content: 'World', isPinned: false, rating: 0, selectedVariantIndex: 0, variants: [{ id: 'v2', text: 'World' }] }
    ]
  });

  await model.editMessage('m1', 'Edited Hello');
  let st = model.getState();
  assert.equal(st.session.messages.length, 2, 'must preserve full local transcript');
  assert.equal(st.session.messages[0].content, 'Edited Hello');
  assert.equal(st.session.revision, 5);
  assert.equal(st.session.affinity, 40);
  assert.equal(st.storyState?.sceneTitle, 'Restored Scene');

  await model.togglePinMessage('m1');
  st = model.getState();
  assert.equal(st.session.messages[0].isPinned, true);
  assert.equal(st.session.revision, 6);

  await model.rateMessage('m1', 4);
  st = model.getState();
  assert.equal(st.session.messages[0].rating, 4);
  assert.equal(st.session.revision, 7);

  await model.updateRelationship({ affinity: 80, trust: 75 });
  st = model.getState();
  assert.equal(st.session.affinity, 80);
  assert.equal(st.session.revision, 8);
  assert.equal(st.session.narrativeState?.lastChange, 'Relationship adjusted by Director.');
  model.destroy();
});
