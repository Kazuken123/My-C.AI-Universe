import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

import { compileStorySystemPrompt } from '../backend/ai/prompt/ensemble-prompt.js';
import { AIGateway } from '../backend/ai/ai-gateway.js';
import { ChatTurnPipeline } from '../backend/services/chat-turn.pipeline.js';
import { StoryDirectorService } from '../backend/services/story-director.service.js';
import { ChatSessionRepository } from '../backend/repositories/ChatSessionRepository.js';
import { StoryRepository } from '../backend/repositories/StoryRepository.js';
import { ChatSession, ChatMessage } from '../backend/models/ChatSession.js';
import { Story } from '../backend/models/Story.js';
import { runSchemaMigrations } from '../backend/db/migration-runner.js';
import { applyStoryVariantSnapshotsMigration } from '../backend/db/migrations/20261212-story-variant-snapshots.js';
import { ChatSessionModel } from '../shared/client/chat-session-model.js';

function createSqliteAdapter(rawClient) {
  const wrap = (executor) => ({
    prepare(sql) {
      return {
        async get(...params) {
          const args = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
          const res = await executor.execute({ sql, args });
          return res.rows[0] || undefined;
        },
        async all(...params) {
          const args = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
          const res = await executor.execute({ sql, args });
          return res.rows;
        },
        async run(...params) {
          const args = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
          const res = await executor.execute({ sql, args });
          return {
            changes: res.rowsAffected ?? 0,
            lastInsertRowid: res.lastInsertRowid ?? 0
          };
        }
      };
    },
    async transaction(fn) {
      const tx = await rawClient.transaction('write');
      try {
        const result = await fn(wrap(tx));
        await tx.commit();
        return result;
      } catch (err) {
        await tx.rollback().catch(() => {});
        throw err;
      }
    }
  });
  return wrap(rawClient);
}

function makeTempDb(t, name = 'story-variants.sqlite') {
  const baseDir = process.env.DATA_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(baseDir, 'cai-story-var-'));
  const dbPath = path.join(dir, name);
  const raw = createClient({ url: `file:${dbPath}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  });
  return { raw, db: createSqliteAdapter(raw) };
}

function bindRepoToDb(repo, db) {
  Object.defineProperty(repo, 'db', { get: () => db });
  repo.runInTransaction = (fn) => db.transaction(fn);
  return repo;
}

function makeTestStory() {
  return new Story({
    id: 'story_var_test',
    title: 'Backstage Starlight',
    originType: 'original',
    worldPremise: 'An idol troupe prepares for opening night in Tokyo.',
    startingHooks: [{
      title: 'Opening Night',
      summary: 'Five minutes to curtain.',
      openingScene: 'Backstage Corridor',
      activeCastNames: ['Kana Arima', 'Ruby Hoshino']
    }],
    cast: [
      { id: 'cast_kana', name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued perfectionist.' },
      { id: 'cast_ruby', name: 'Ruby Hoshino', roleTier: 'lead', personality: 'Bright and fearless.' }
    ],
    visibility: 'public',
    creator: '@tester'
  });
}

test('1. compileStorySystemPrompt injects [ALTERNATIVE TAKE DIRECTIVE] with up to 3 excluded variants when regenerating', () => {
  const story = makeTestStory().toJSON();
  const session = {
    storyConfig: { playerRoleType: 'oc', canonStrictness: 'butterfly' },
    narrativeState: {
      story: {
        location: 'Old Location',
        presentCastIds: ['cast_kana'],
        presentCastNames: ['Kana Arima']
      }
    }
  };

  const normalPrompt = compileStorySystemPrompt(story, session, {
    isRegenerate: false,
    excludeVariants: ['Rejected take 1']
  });
  assert.doesNotMatch(normalPrompt, /\[ALTERNATIVE TAKE DIRECTIVE\]/);

  const regenPrompt = compileStorySystemPrompt(story, session, {
    isRegenerate: true,
    storyState: {
      location: 'Fresh Stage',
      presentCastIds: ['cast_ruby'],
      presentCastNames: ['Ruby Hoshino']
    },
    excludeVariants: [
      'Take 1 should be dropped when more than 3 exist',
      'Take 2 kept excerpt',
      'Take 3 kept excerpt',
      'Take 4 kept excerpt'
    ]
  });

  assert.match(regenPrompt, /\[ALTERNATIVE TAKE DIRECTIVE\]/);
  assert.doesNotMatch(regenPrompt, /Take 1 should be dropped/);
  assert.match(regenPrompt, /Take 2 kept excerpt/);
  assert.match(regenPrompt, /Take 3 kept excerpt/);
  assert.match(regenPrompt, /Take 4 kept excerpt/);
  // Explicit context.storyState should be preferred over stale session.narrativeState.story
  assert.match(regenPrompt, /\[ACTIVE CAST IN SCENE\][\s\S]*### Ruby Hoshino/);
});

test('2. 20261212-story-variant-snapshots migration upgrades legacy message_variants idempotently', async (t) => {
  const { raw } = makeTempDb(t, 'legacy-variants.sqlite');

  await raw.executeMultiple(`
    CREATE TABLE chat_messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE message_variants (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      variant_index INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES ('m1', 's1', 'model', 'Legacy text', '2026-10-01T00:00:00Z');
    INSERT INTO message_variants (id, message_id, variant_index, text, created_at) VALUES ('v1', 'm1', 0, 'Legacy text', '2026-10-01T00:00:00Z');
  `);

  await applyStoryVariantSnapshotsMigration(raw);
  await applyStoryVariantSnapshotsMigration(raw);

  const cols = new Set((await raw.execute('PRAGMA table_info(message_variants)')).rows.map(r => r.name));
  assert.ok(cols.has('metadata_json'));
  assert.ok(cols.has('story_state_json'));
  assert.ok(cols.has('story_memories_json'));

  const row = (await raw.execute("SELECT * FROM message_variants WHERE id = 'v1'")).rows[0];
  assert.equal(row.text, 'Legacy text');
  assert.equal(row.metadata_json, '{}');
  assert.equal(row.story_state_json, null);
  assert.equal(row.story_memories_json, '[]');
});

test('3. End-to-end Story Mode turn -> regenerate -> swipe back -> follow-up turn preserves per-variant state, metadata, and memories in SQLite', async (t) => {
  const { raw, db } = makeTempDb(t, 'e2e-variants.sqlite');
  await runSchemaMigrations(raw, { skipContentMigrations: true });

  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at)
    VALUES ('user_1', 'tester', 'hash', 'Tester', 'user', ?, ?)
  `).run(now, now);

  const sessionsRepo = bindRepoToDb(new ChatSessionRepository(), db);
  const storiesRepo = bindRepoToDb(new StoryRepository(), db);

  await db.prepare(`
    INSERT INTO user_personas (id, user_id, name, description, is_default, created_at, updated_at)
    VALUES ('p1', 'user_1', 'Tony', 'Player persona', 1, ?, ?)
  `).run(now, now);

  const story = makeTestStory();
  await storiesRepo.saveStoryWithAssets(story, story.cast, []);

  const director = new StoryDirectorService({
    ai: {
      async generateStructuredJson() {
        return { beatType: 'none', activatedCastIds: [], directorDirective: '' };
      }
    }
  });

  const capturedAiCalls = [];
  let replyIndex = 0;
  const scriptedReplies = [
    // Turn 1 — Variant 0
    `**Kana Arima**: "Come into the Green Room, quick!"\n[[STORY_STATE:{"location":"Green Room","time":"Before Curtain","presentCast":["Kana Arima"],"npcDeltas":{"Kana Arima":{"trust":4,"affinity":3,"disposition":"Confiding","note":"Shared a backstage secret"}},"eventUpdate":"Kana shared a backstage secret","divergenceDelta":0,"tensionDelta":5}]]`,
    // Turn 1 — Regenerated Variant 1
    `**Ruby Hoshino**: "Look up on the Rooftop Terrace—a rival scout!"\n[[STORY_STATE:{"location":"Rooftop Terrace","time":"Twilight","presentCast":["Ruby Hoshino"],"npcDeltas":{"Ruby Hoshino":{"trust":5,"affinity":4,"disposition":"Excited","note":"Spotted a rival scout together"}},"eventUpdate":"Ruby spotted a rival scout","divergenceDelta":0,"tensionDelta":10}]]`,
    // Turn 2 — Follow-up after swiping back to Variant 0
    `**Kana Arima**: "Glad you stayed in the Green Room with me."\n[[STORY_STATE:{"location":"Green Room","time":"Curtain Call","presentCast":["Kana Arima"],"npcDeltas":{"Kana Arima":{"trust":1,"affinity":1,"disposition":"Warm","note":"Confirmed secret alliance"}},"eventUpdate":"Alliance sealed in Green Room","divergenceDelta":0,"tensionDelta":2}]]`
  ];

  const mockGateway = new AIGateway({
    ports: {
      gemini: {
        providerName: 'gemini',
        async generateChat(_subject, userMsg, history, opts) {
          capturedAiCalls.push({ userMsg, history, opts });
          return scriptedReplies[replyIndex++];
        }
      }
    }
  });

  const pipeline = new ChatTurnPipeline({
    sessionsRepo,
    storiesRepo,
    personasRepo: {
      findById: async () => ({ id: 'p1', toJSON: () => ({ id: 'p1', name: 'Tony' }) }),
      findDefault: async () => ({ id: 'p1', toJSON: () => ({ id: 'p1', name: 'Tony' }) })
    },
    storyDirector: director,
    ai: mockGateway
  });

  // 1) Standard Story Mode turn (creates variant 0 snapshot)
  const turn1 = await pipeline.executeTurn({
    user: { id: 'user_1', role: 'user' },
    userId: 'user_1',
    storyId: story.id,
    message: 'I step backstage to check on everyone.',
    provider: 'gemini'
  });

  assert.equal(turn1.storyState.location, 'Green Room');
  assert.deepEqual(turn1.storyState.presentCastNames, ['Kana Arima']);
  assert.equal(turn1.storyState.npcRelations.cast_kana.trust, 4);
  assert.deepEqual(turn1.messageMetadata.speakers, ['Kana Arima']);

  const sessionId = turn1.sessionId;
  const turn1MsgId = turn1.aiMessage.id;

  const v0Row = await db.prepare('SELECT * FROM message_variants WHERE message_id = ? AND variant_index = 0').get(turn1MsgId);
  assert.ok(v0Row.story_state_json, 'Variant 0 must persist story_state_json');
  assert.equal(JSON.parse(v0Row.story_state_json).location, 'Green Room');
  assert.deepEqual(JSON.parse(v0Row.metadata_json).speakers, ['Kana Arima']);
  assert.ok(JSON.parse(v0Row.story_memories_json).some(m => m.content.includes('Kana shared a backstage secret')));

  let memRows = await db.prepare('SELECT * FROM story_memories WHERE session_id = ?').all(sessionId);
  assert.ok(memRows.some(m => m.content.includes('Kana shared a backstage secret')));

  // 2) Regenerate Turn 1 (creates variant 1 snapshot from pre-turn state)
  const regen = await pipeline.executeTurn({
    user: { id: 'user_1', role: 'user' },
    userId: 'user_1',
    storyId: story.id,
    sessionId,
    messageId: turn1MsgId,
    regenerate: true,
    provider: 'gemini'
  });

  assert.equal(regen.regenerated, true);
  assert.equal(regen.storyState.location, 'Rooftop Terrace');
  assert.deepEqual(regen.storyState.presentCastNames, ['Ruby Hoshino']);
  // Pre-turn state was restored: Kana's trust must NOT have been mutated by Variant 0!
  assert.equal(regen.storyState.npcRelations.cast_kana.trust, 0);
  assert.equal(regen.storyState.npcRelations.cast_ruby.trust, 5);
  assert.deepEqual(regen.message.metadata.speakers, ['Ruby Hoshino']);

  // Verify regenerate call received isRegenerate + excludeVariants + pre-turn memories
  const regenCall = capturedAiCalls[1];
  assert.equal(regenCall.opts.isRegenerate, true);
  assert.ok(regenCall.opts.excludeVariants.some(t => t.includes('Green Room')));
  assert.ok(!regenCall.opts.storyMemories.some(m => String(m.content).includes('Kana shared a backstage secret')));

  // Verify SQLite state after regenerate
  const v1Row = await db.prepare('SELECT * FROM message_variants WHERE message_id = ? AND variant_index = 1').get(turn1MsgId);
  assert.equal(JSON.parse(v1Row.story_state_json).location, 'Rooftop Terrace');
  assert.deepEqual(JSON.parse(v1Row.metadata_json).speakers, ['Ruby Hoshino']);

  const msgRowAfterRegen = await db.prepare('SELECT metadata_json, selected_variant_index FROM chat_messages WHERE id = ?').get(turn1MsgId);
  assert.equal(msgRowAfterRegen.selected_variant_index, 1);
  assert.deepEqual(JSON.parse(msgRowAfterRegen.metadata_json).speakers, ['Ruby Hoshino']);

  memRows = await db.prepare('SELECT * FROM story_memories WHERE session_id = ?').all(sessionId);
  assert.ok(memRows.some(m => m.content.includes('Ruby spotted a rival scout')));
  assert.ok(!memRows.some(m => m.content.includes('Kana shared a backstage secret')));

  const evAfterRegen = await db.prepare('SELECT after_state FROM chat_state_events WHERE session_id = ? AND message_id = ?').get(sessionId, turn1MsgId);
  assert.equal(JSON.parse(evAfterRegen.after_state).narrativeState.story.location, 'Rooftop Terrace');

  // 3) Swipe back from Variant 1 to Variant 0
  const swipeRes = await pipeline.updateMessage({
    userId: 'user_1',
    sessionId,
    messageId: turn1MsgId,
    selectedVariantIndex: 0
  });

  assert.equal(swipeRes.message.selectedVariantIndex, 0);
  assert.deepEqual(swipeRes.message.metadata.speakers, ['Kana Arima']);
  assert.equal(swipeRes.session.narrativeState.story.location, 'Green Room');
  assert.equal(swipeRes.session.narrativeState.story.npcRelations.cast_kana.trust, 4);
  assert.equal(swipeRes.session.narrativeState.story.npcRelations.cast_ruby.trust, 0);

  // Verify SQLite rows atomically restored to Variant 0
  const msgRowAfterSwipe = await db.prepare('SELECT metadata_json, selected_variant_index FROM chat_messages WHERE id = ?').get(turn1MsgId);
  assert.equal(msgRowAfterSwipe.selected_variant_index, 0);
  assert.deepEqual(JSON.parse(msgRowAfterSwipe.metadata_json).speakers, ['Kana Arima']);

  const sessRowAfterSwipe = await db.prepare('SELECT narrative_state FROM chat_sessions WHERE id = ?').get(sessionId);
  assert.equal(JSON.parse(sessRowAfterSwipe.narrative_state).story.location, 'Green Room');

  memRows = await db.prepare('SELECT * FROM story_memories WHERE session_id = ?').all(sessionId);
  assert.ok(memRows.some(m => m.content.includes('Kana shared a backstage secret')));
  assert.ok(!memRows.some(m => m.content.includes('Ruby spotted a rival scout')));

  const evAfterSwipe = await db.prepare('SELECT after_state FROM chat_state_events WHERE session_id = ? AND message_id = ?').get(sessionId, turn1MsgId);
  assert.equal(JSON.parse(evAfterSwipe.after_state).narrativeState.story.location, 'Green Room');

  // 4) Follow-up turn builds on Variant 0's restored state & memories
  const turn2 = await pipeline.executeTurn({
    user: { id: 'user_1', role: 'user' },
    userId: 'user_1',
    storyId: story.id,
    sessionId,
    message: 'I close the Green Room door behind us.',
    provider: 'gemini'
  });

  const turn2Call = capturedAiCalls[2];
  assert.equal(turn2Call.opts.storyState.location, 'Green Room');
  assert.deepEqual(turn2Call.opts.storyState.presentCastNames, ['Kana Arima']);
  assert.equal(turn2Call.opts.storyState.npcRelations.cast_kana.trust, 4);
  assert.ok(turn2Call.opts.storyMemories.some(m => String(m.content).includes('Kana shared a backstage secret')));
  assert.ok(!turn2Call.opts.storyMemories.some(m => String(m.content).includes('Ruby spotted a rival scout')));
  // Turn 2 adds +1 trust on top of Variant 0's trust 4 -> 5
  assert.equal(turn2.storyState.npcRelations.cast_kana.trust, 5);
  assert.equal(turn2.storyState.npcRelations.cast_ruby.trust, 0);
});

test('4. Legacy Story Mode session without variant snapshots loads and swipes cleanly without errors', async (t) => {
  const { raw, db } = makeTempDb(t, 'legacy-swipe.sqlite');
  await runSchemaMigrations(raw, { skipContentMigrations: true });

  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO users (id, username, password_hash, display_name, role, created_at, updated_at)
    VALUES ('user_leg', 'legacy', 'hash', 'Legacy', 'user', ?, ?)
  `).run(now, now);

  const sessionsRepo = bindRepoToDb(new ChatSessionRepository(), db);
  const storiesRepo = bindRepoToDb(new StoryRepository(), db);

  await db.prepare(`
    INSERT INTO user_personas (id, user_id, name, description, is_default, created_at, updated_at)
    VALUES ('p_leg', 'user_leg', 'Legacy', 'Player persona', 1, ?, ?)
  `).run(now, now);

  const story = makeTestStory();
  await storiesRepo.saveStoryWithAssets(story, story.cast, []);

  const legacySession = new ChatSession({
    id: 'sess_legacy_story',
    userId: 'user_leg',
    mode: 'story',
    storyId: story.id,
    personaId: 'p_leg',
    title: story.title,
    narrativeState: {
      story: {
        location: 'Legacy Stage',
        presentCastIds: ['cast_kana'],
        presentCastNames: ['Kana Arima'],
        npcRelations: {}
      }
    }
  });
  const msg = legacySession.addMessage(new ChatMessage({
    id: 'msg_legacy_1',
    sessionId: legacySession.id,
    role: 'model',
    content: 'Legacy take 0',
    position: 0,
    metadata: { speakers: ['Kana Arima'] },
    variants: [
      { id: 'v_leg_0', text: 'Legacy take 0', metadata: {}, storyState: null, storyMemories: [] },
      { id: 'v_leg_1', text: 'Legacy take 1', metadata: {}, storyState: null, storyMemories: [] }
    ]
  }));
  await sessionsRepo.save(legacySession);

  const pipeline = new ChatTurnPipeline({ sessionsRepo, storiesRepo });
  const swipeRes = await pipeline.updateMessage({
    userId: 'user_leg',
    sessionId: legacySession.id,
    messageId: msg.id,
    selectedVariantIndex: 1
  });

  assert.equal(swipeRes.message.content, 'Legacy take 1');
  assert.equal(swipeRes.message.selectedVariantIndex, 1);
  // Legacy text-only fallback preserves existing session state and message metadata
  assert.equal(swipeRes.session.narrativeState.story.location, 'Legacy Stage');
  assert.deepEqual(swipeRes.message.metadata, { speakers: ['Kana Arima'] });
});

test('5. ChatSessionModel.queueVariantSync applies returned storyState and metadata when active session & variant match, and ignores stale responses', async () => {
  const pendingResolvers = [];
  const client = {
    updateChatMessage(sessionId, msgId, payload) {
      return new Promise((resolve) => {
        pendingResolvers.push({ sessionId, msgId, payload, resolve });
      });
    }
  };

  const model = new ChatSessionModel({
    client,
    debounceMs: 0,
    setActiveSession: () => {},
    clearActiveSession: () => {}
  });

  model.setStory({ id: 'story_1', title: 'Test Story' });
  model.setSession({
    id: 'sess_1',
    mode: 'story',
    storyId: 'story_1',
    narrativeState: { story: { location: 'Rooftop Terrace', presentCastNames: ['Ruby Hoshino'] } },
    messages: [{
      id: 'm1',
      role: 'model',
      content: 'Take 1',
      selectedVariantIndex: 1,
      metadata: { speakers: ['Ruby Hoshino'] },
      variants: [
        { id: 'v0', text: 'Take 0' },
        { id: 'v1', text: 'Take 1' }
      ]
    }]
  });

  // Swipe from variant 1 -> variant 0
  model.swipeVariant('m1', 0, { isIndex: true });
  const flushPromise = model.flushVariantSync('m1');
  assert.equal(pendingResolvers.length, 1);

  pendingResolvers[0].resolve({
    message: { id: 'm1', selectedVariantIndex: 0, metadata: { speakers: ['Kana Arima'] } },
    session: { id: 'sess_1', narrativeState: { story: { location: 'Green Room', presentCastNames: ['Kana Arima'] } } }
  });
  await flushPromise;

  assert.equal(model.getState().storyState.location, 'Green Room');
  assert.equal(model.getState().session.narrativeState.story.location, 'Green Room');
  assert.deepEqual(model.getState().session.messages[0].metadata, { speakers: ['Kana Arima'] });

  // Stale response guard: swipe to 1, trigger request, swipe back to 0 before response arrives
  model.swipeVariant('m1', 1, { isIndex: true });
  const staleFlush = model.flushVariantSync('m1');
  assert.equal(pendingResolvers.length, 2);

  // User swipes back to 0 immediately
  model.swipeVariant('m1', 0, { isIndex: true });

  // Stale response for variant 1 arrives late
  pendingResolvers[1].resolve({
    message: { id: 'm1', selectedVariantIndex: 1, metadata: { speakers: ['Ruby Hoshino'] } },
    session: { id: 'sess_1', narrativeState: { story: { location: 'Rooftop Terrace', presentCastNames: ['Ruby Hoshino'] } } }
  });
  await staleFlush;

  // State must remain at variant 0 (Green Room / Kana Arima)
  assert.equal(model.getState().storyState.location, 'Green Room');
  assert.deepEqual(model.getState().session.messages[0].metadata, { speakers: ['Kana Arima'] });

  // Clean up the queued swipe-back sync
  const finalFlush = model.flushVariantSync();
  if (pendingResolvers[2]) {
    pendingResolvers[2].resolve({
      message: { id: 'm1', selectedVariantIndex: 0, metadata: { speakers: ['Kana Arima'] } },
      session: { id: 'sess_1', narrativeState: { story: { location: 'Green Room', presentCastNames: ['Kana Arima'] } } }
    });
  }
  await finalFlush;
});
