import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestEnvironment } from '../scripts/run-tests.js';

const baseTempDir = process.env.DATA_DIR || tmpdir();
const directory = mkdtempSync(path.join(baseTempDir, 'p1-story-episode-'));
Object.assign(process.env, createTestEnvironment(directory));
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { closeDatabase, getDatabase } = await import('../backend/db/database.js');
const { backgroundTaskRegistry } = await import('../backend/core/background-tasks.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { StoryRepository } = await import('../backend/repositories/StoryRepository.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { StoryDirectorService } = await import('../backend/services/story-director.service.js');
const { executeStoryTurn } = await import('../backend/services/chat-turn/story-turn-executor.js');
const db = getDatabase();

after(async (t) => {
  await backgroundTaskRegistry.drain();
  await closeDatabase();
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
  } catch (error) {
    // libSQL can hold the SQLite file open until the test process exits on Windows.
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
    t.diagnostic(`Temporary SQLite file still locked during teardown: ${directory}`);
  }
});

const opening = 'You arrive at the lighthouse.';
const reply = 'The keeper hands you a sealed letter.';
const event = 'The lighthouse keeper reveals a sealed letter';
const note = 'Trusted the player with the missing shipping records';
const npcMemory = `Keeper: ${note}`;
const faultError = /injected story memory insert failure/;

async function fixture(title) {
  const storiesRepo = new StoryRepository();
  const sessionsRepo = new ChatSessionRepository({ storyRepository: storiesRepo });
  const story = await storiesRepo.saveStoryWithAssets({
    title,
    worldPremise: opening,
    cast: [{ id: `keeper-${title}`, name: 'Keeper', roleTier: 'lead' }]
  });
  const ai = {
    async chat() {
      const state = {
        eventUpdate: event,
        location: 'Beacon Room',
        npcDeltas: { Keeper: { trust: 3, note } }
      };
      return `${reply}\n[[STORY_STATE:${JSON.stringify(state)}]]`;
    }
  };
  const pipeline = {
    storiesRepo,
    sessionsRepo,
    storyDirector: new StoryDirectorService({ ai, storyRepo: storiesRepo }),
    personasRepo: { findDefault: async () => null, findById: async () => null },
    ai
  };
  const input = { storyId: story.id, message: 'Show me what you found.', directorEffort: 'off' };
  return { story, storiesRepo, sessionsRepo, pipeline, input };
}

async function episodeRows(storyId) {
  const sessions = await db.prepare('SELECT * FROM chat_sessions WHERE story_id = ?').all(storyId);
  const sessionIds = 'SELECT id FROM chat_sessions WHERE story_id = ?';
  const messageIds = `SELECT id FROM chat_messages WHERE session_id IN (${sessionIds})`;
  const messages = await db.prepare(
    `SELECT * FROM chat_messages WHERE session_id IN (${sessionIds}) ORDER BY position`
  ).all(storyId);
  const variants = await db.prepare(
    `SELECT * FROM message_variants WHERE message_id IN (${messageIds}) ORDER BY message_id, variant_index`
  ).all(storyId);
  const events = await db.prepare(
    `SELECT * FROM chat_state_events WHERE session_id IN (${sessionIds}) ORDER BY position, rowid`
  ).all(storyId);
  const memories = await db.prepare('SELECT * FROM story_memories WHERE story_id = ? ORDER BY rowid').all(storyId);
  return { sessions, messages, variants, events, memories };
}

async function failMemoryInsert(t, content) {
  const sqlContent = content.replaceAll("'", "''");
  await db.exec(`
    CREATE TRIGGER fail_story_memory_insert BEFORE INSERT ON story_memories
    WHEN NEW.content = '${sqlContent}'
    BEGIN SELECT RAISE(ABORT, 'injected story memory insert failure'); END;
  `);
  const clearFault = () => db.exec('DROP TRIGGER IF EXISTS fail_story_memory_insert');
  t.after(clearFault);
  return clearFault;
}

function assertCommittedTurn(rows, sessionId, messageText, priorRoles = ['model']) {
  assert.equal(rows.sessions.length, 1);
  assert.equal(rows.sessions[0].id, sessionId);
  assert.deepEqual(rows.messages.map(m => m.role), [...priorRoles, 'user', 'model']);
  assert.deepEqual(rows.messages.slice(-2).map(m => m.content), [messageText, reply]);
  for (const message of rows.messages.slice(-2)) {
    const variants = rows.variants.filter(v => v.message_id === message.id);
    assert.deepEqual(variants.map(v => [v.variant_index, v.text]), [[0, message.content]]);
  }
  assert.deepEqual(rows.memories.map(m => [m.session_id, m.kind, m.content]), [
    [sessionId, 'event', event],
    [sessionId, 'npc_update', npcMemory]
  ]);
  const turnEvent = rows.events.at(-1);
  assert.equal(turnEvent.kind, 'turn');
  assert.equal(turnEvent.message_id, rows.messages.at(-1).id);
  assert.equal(turnEvent.position, rows.messages.length - 1);
  assert.equal(JSON.parse(turnEvent.after_state).narrativeState.story.location, 'Beacon Room');
}

test('new Story session rolls back every episode row and commits a complete retry', async (t) => {
  const { story, pipeline, input } = await fixture('New episode');
  const clearFault = await failMemoryInsert(t, npcMemory);
  await assert.rejects(executeStoryTurn(pipeline, input), faultError);
  for (const table of ['chat_sessions', 'chat_messages', 'message_variants', 'chat_state_events', 'story_memories']) {
    const row = await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
    assert.equal(row.count, 0, `unexpected rows in ${table}`);
  }

  await clearFault();
  const result = await executeStoryTurn(pipeline, input);
  const rows = await episodeRows(story.id);
  assertCommittedTurn(rows, result.sessionId, input.message);
  assert.equal(rows.sessions[0].revision, 0);
  assert.equal(rows.messages[0].content, opening);
  assert.equal(rows.variants.length, 3);
  assert.ok(rows.variants.some(v => v.message_id === rows.messages[0].id && v.text === opening));
  assert.deepEqual(rows.events.map(e => [e.kind, e.position, e.message_id]), [
    ['initial', 0, rows.messages[0].id],
    ['turn', 2, rows.messages[2].id]
  ]);
  await backgroundTaskRegistry.drain();
});

test('existing Story session and caller state survive failure and can retry the same turn', async (t) => {
  const { story, sessionsRepo, pipeline, input } = await fixture('Existing episode');
  const session = new ChatSession({
    mode: 'story',
    storyId: story.id,
    storyConfig: { directorEffort: 'off' },
    narrativeState: { story: { location: 'Outside the lighthouse' } }
  });
  const greeting = session.addMessage({ role: 'model', content: opening });
  greeting.addVariant('The lighthouse door opens.');
  const previousUser = session.addMessage({ role: 'user', content: 'I knock.' });
  const previousReply = session.addMessage({ role: 'model', content: 'The keeper beckons.' });
  previousReply.addVariant('The keeper waves you inside.');
  await sessionsRepo.save(session, {
    events: [
      { kind: 'initial', position: 0, messageId: greeting.id },
      { kind: 'turn', position: 2, messageId: previousReply.id }
    ]
  });
  const existing = await sessionsRepo.findByIdAdmin(session.id);
  const before = await episodeRows(story.id);
  const originalSession = structuredClone(existing.toJSON());
  const originalRevision = existing.revision;
  const clearFault = await failMemoryInsert(t, npcMemory);

  await assert.rejects(executeStoryTurn(pipeline, input, existing), faultError);
  assert.deepEqual(await episodeRows(story.id), before);
  assert.deepEqual(existing.toJSON(), originalSession);
  assert.equal(existing.revision, originalRevision);

  await clearFault();
  await executeStoryTurn(pipeline, input, existing);
  const rows = await episodeRows(story.id);
  assertCommittedTurn(rows, session.id, input.message, ['model', 'user', 'model']);
  assert.equal(rows.sessions[0].revision, originalRevision + 1);
  assert.equal(existing.revision, originalRevision + 1);
  assert.equal(rows.messages[2].rating, 4);
  assert.equal(rows.messages[1].id, previousUser.id);
  assert.deepEqual(rows.events.slice(0, 2), before.events);
  assert.equal(rows.events.length, 3);
  assert.equal(rows.variants.length, before.variants.length + 2);
  await backgroundTaskRegistry.drain();
});

test('chronicle replacement restores the original row when its insert fails', async (t) => {
  const { story, storiesRepo, sessionsRepo } = await fixture('Chronicle');
  const session = await sessionsRepo.save(new ChatSession({ mode: 'story', storyId: story.id }));
  await storiesRepo.upsertChronicleSummary(story.id, session.id, 'The keeper opens the door.');
  const before = (await episodeRows(story.id)).memories;
  assert.equal(before.length, 1);
  const replacement = 'The keeper walks up the stairs.';
  const clearFault = await failMemoryInsert(t, replacement);
  await assert.rejects(storiesRepo.upsertChronicleSummary(story.id, session.id, replacement), faultError);
  assert.deepEqual((await episodeRows(story.id)).memories, before);

  await clearFault();
  await storiesRepo.upsertChronicleSummary(story.id, session.id, replacement);
  const rows = (await episodeRows(story.id)).memories;
  assert.deepEqual(rows.map(m => [m.kind, m.content]), [['chronicle', replacement]]);
});

test('full session save commits Story memories with the session and opening event', async (t) => {
  const { story, sessionsRepo } = await fixture('Full save');
  const session = new ChatSession({ mode: 'story', storyId: story.id });
  const greeting = session.addMessage({ role: 'model', content: opening });
  const stateOptions = {
    events: [{ kind: 'initial', position: 0, messageId: greeting.id }],
    storyMemories: [{ storyId: story.id, sessionId: session.id, kind: 'fact', content: event }]
  };
  const clearFault = await failMemoryInsert(t, event);
  await assert.rejects(sessionsRepo.save(session, stateOptions), faultError);
  assert.equal(session.revision, null);
  assert.deepEqual(await episodeRows(story.id), {
    sessions: [], messages: [], variants: [], events: [], memories: []
  });

  await clearFault();
  await sessionsRepo.save(session, stateOptions);
  const rows = await episodeRows(story.id);
  assert.equal(session.revision, 0);
  assert.deepEqual(rows.sessions.map(row => row.id), [session.id]);
  assert.deepEqual(rows.messages.map(row => row.id), [greeting.id]);
  assert.deepEqual(rows.variants.map(row => row.message_id), [greeting.id]);
  assert.deepEqual(rows.events.map(row => row.message_id), [greeting.id]);
  assert.deepEqual(rows.memories.map(row => [row.session_id, row.content]), [[session.id, event]]);
});

test('story like updates surface an ambiguous commit without replaying the write', async () => {
  const { story, storiesRepo } = await fixture('Story likes');
  const connectionError = Object.assign(new Error('lost write response'), { code: 'ECONNRESET' });
  const connection = {
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!sql.includes('RETURNING likes')) return statement;
      return {
        async get(...args) {
          await statement.get(...args);
          throw connectionError;
        }
      };
    }
  };

  await assert.rejects(storiesRepo.toggleLikeAtomic(story.id, true, connection), error => error === connectionError);
  assert.equal((await storiesRepo.findById(story.id)).likes, 1);
  assert.deepEqual(await storiesRepo.toggleLikeAtomic(story.id, false), { likes: 0, liked: false, isLiked: false });
  assert.equal(await storiesRepo.toggleLikeAtomic('missing-story'), null);
});
