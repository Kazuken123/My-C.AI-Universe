import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { createTestEnvironment } from '../scripts/run-tests.js';

const baseTempDir = process.env.DATA_DIR || tmpdir();
const directory = mkdtempSync(path.join(baseTempDir, 'p1-chronicle-cursor-'));
Object.assign(process.env, createTestEnvironment(directory));
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { closeDatabase, getDatabase } = await import('../backend/db/database.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { StoryRepository } = await import('../backend/repositories/StoryRepository.js');
const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
const db = getDatabase();

after(async (t) => {
  await closeDatabase();
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
    t.diagnostic(`Temporary SQLite file still locked during teardown: ${directory}`);
  }
});

function tag(index) {
  return `MSG_${String(index).padStart(2, '0')}`;
}

function addMessages(session, total) {
  for (let index = session.messages.length; index < total; index++) {
    session.addMessage({ role: index % 2 === 0 ? 'user' : 'model', content: tag(index) });
  }
}

async function fixture(total = 24) {
  const storyRepo = new StoryRepository();
  const sessionRepo = new ChatSessionRepository({ storyRepository: storyRepo });
  const memory = new SemanticMemoryService(undefined, undefined, sessionRepo);
  const story = await storyRepo.saveStoryWithAssets({ title: 'Lighthouse Chronicle' });
  const session = new ChatSession({ mode: 'story', storyId: story.id, title: story.title });
  addMessages(session, total);
  await sessionRepo.save(session);

  const prompts = [];
  const recap = (options = {}) => memory.updateRollingStoryChronicle(session, story, {
    storyRepo,
    generate: async (prompt) => {
      prompts.push(prompt);
      return `Chronicle batch ${prompts.length}`;
    },
    ...options
  });
  return { story, session, sessionRepo, storyRepo, memory, prompts, recap };
}

function assertWindow(prompt, start, count) {
  assert.deepEqual(prompt.match(/MSG_\d+/g), Array.from({ length: count }, (_, index) => tag(start + index)));
}

async function assertCheckpoint(sessionRepo, session, count) {
  const checkpoint = await sessionRepo.getChronicleCheckpoint(session.id);
  assert.equal(checkpoint.session_id, session.id);
  assert.equal(checkpoint.summarized_count, count);
  assert.equal(checkpoint.last_message_id, session.messages[count - 1].id);
  assert.equal(checkpoint.revision, session.revision);
  assert.ok(Number.isFinite(Date.parse(checkpoint.updated_at)));
  return checkpoint;
}

test('chronicle advances across two unseen windows and preserves the recent tail', async () => {
  const { session, sessionRepo, storyRepo, prompts, recap } = await fixture();
  assert.equal((await recap()).content, 'Chronicle batch 1');
  assertWindow(prompts[0], 0, 14);
  const firstCheckpoint = await assertCheckpoint(sessionRepo, session, 14);
  assert.equal(await recap(), null);
  assert.equal(prompts.length, 1);
  assert.deepEqual(await sessionRepo.getChronicleCheckpoint(session.id), firstCheckpoint);

  addMessages(session, 36);
  await sessionRepo.save(session);
  assert.ok(session.revision > firstCheckpoint.revision);
  assert.equal((await recap()).content, 'Chronicle batch 2');
  assert.match(prompts[1], /Previous Chronicle:\nChronicle batch 1/);
  assertWindow(prompts[1], 14, 12);
  await assertCheckpoint(sessionRepo, session, 26);
  assert.equal((await storyRepo.findChronicleSummary(session.id)).content, 'Chronicle batch 2');
});

test('a 60-message backlog advances in batches of 12 without including the tail', async () => {
  const { session, sessionRepo, prompts, recap } = await fixture(70);
  for (let batch = 0; batch < 5; batch++) {
    assert.ok(await recap({ maxBatchMessages: 12 }));
    assertWindow(prompts[batch], batch * 12, 12);
    await assertCheckpoint(sessionRepo, session, (batch + 1) * 12);
  }
  assert.equal(await recap({ maxBatchMessages: 12 }), null);
  assert.equal(prompts.length, 5);
});

test('short and mismatched histories do not replay or rewind the cursor', async () => {
  const { session, sessionRepo, prompts, recap } = await fixture();
  await recap();
  const checkpoint = await assertCheckpoint(sessionRepo, session, 14);

  addMessages(session, 35);
  await sessionRepo.save(session);
  assert.equal(await recap(), null, '11 unseen messages are below the interval');

  addMessages(session, 36);
  session.messages[13].id = 'different-anchor';
  assert.equal(await recap(), null, 'a mismatched anchor cannot start another batch');

  session.messages.length = 23;
  assert.equal(await recap(), null, 'an older view cannot rewind the cursor');
  assert.equal(prompts.length, 1);
  assert.deepEqual(await sessionRepo.getChronicleCheckpoint(session.id), checkpoint);
});

test('the commit rejects expired revisions, superseded cursors, replays and rewinds before writing', async () => {
  const { session, sessionRepo, storyRepo, recap } = await fixture();
  await recap();
  const checkpoint = await assertCheckpoint(sessionRepo, session, 14);
  const chronicle = await storyRepo.findChronicleSummary(session.id);

  addMessages(session, 36);
  await sessionRepo.save(session);
  let stalePrompt;
  assert.equal(await recap({
    generate: async (prompt) => {
      stalePrompt = prompt;
      addMessages(session, 38);
      await sessionRepo.save(session);
      return 'An expired generation';
    }
  }), null);
  assertWindow(stalePrompt, 14, 12);
  assert.equal(session.messages.length, 38);

  const expectedRevision = session.revision;
  let writes = 0;
  const write = async () => { writes++; };
  for (const [expectedCursor, nextCursor] of [[0, 26], [14, 14], [14, 12]]) {
    assert.equal(await sessionRepo.commitChronicleCheckpoint(session.id, {
      expectedCursor, nextCursor, expectedRevision
    }, write), null);
  }
  assert.equal(writes, 0);
  assert.deepEqual(await sessionRepo.getChronicleCheckpoint(session.id), checkpoint);
  const saved = await storyRepo.findChronicleSummary(session.id);
  assert.equal(saved.id, chronicle.id);
  assert.equal(saved.content, chronicle.content);
});

test('faults writing either the chronicle or its checkpoint roll the whole batch back', async () => {
  const { session, sessionRepo, storyRepo, prompts, recap } = await fixture();
  await recap();
  const checkpoint = await assertCheckpoint(sessionRepo, session, 14);
  const chronicle = await storyRepo.findChronicleSummary(session.id);
  addMessages(session, 36);
  await sessionRepo.save(session);

  for (const [operation, table, predicate] of [
    ['INSERT', 'story_memories', "WHEN NEW.kind = 'chronicle'"],
    ['UPDATE', 'story_chronicle_checkpoints', '']
  ]) {
    await db.exec(`CREATE TRIGGER reject_chronicle_batch BEFORE ${operation} ON ${table} ${predicate}
      BEGIN SELECT RAISE(ABORT, 'injected chronicle batch failure'); END;`);
    try {
      assert.equal(await recap(), null);
      assert.deepEqual(await sessionRepo.getChronicleCheckpoint(session.id), checkpoint);
      const saved = await storyRepo.findChronicleSummary(session.id);
      assert.equal(saved.id, chronicle.id);
      assert.equal(saved.content, chronicle.content);
    } finally {
      await db.exec('DROP TRIGGER reject_chronicle_batch');
    }
  }

  assert.equal((await recap()).content, 'Chronicle batch 4');
  for (const prompt of prompts.slice(1)) assertWindow(prompt, 14, 12);
  await assertCheckpoint(sessionRepo, session, 26);
});

test('the story summary and chronicle maintain independent checkpoints', async () => {
  const { story, session, sessionRepo, memory, recap } = await fixture();
  const summarize = () => memory.updateRollingStorySummary(session, story, '', async () => 'Standard rolling summary');

  assert.equal((await summarize()).content, 'Standard rolling summary');
  assert.equal((await recap()).content, 'Chronicle batch 1');
  const checkpoint = await assertCheckpoint(sessionRepo, session, 14);
  assert.equal((await sessionRepo.getSummaryCheckpoint(session.id)).message_count, 24);

  addMessages(session, 36);
  await sessionRepo.save(session);
  assert.equal((await summarize()).content, 'Standard rolling summary');
  assert.deepEqual(await sessionRepo.getChronicleCheckpoint(session.id), checkpoint);
  assert.equal((await recap()).content, 'Chronicle batch 2');
  await assertCheckpoint(sessionRepo, session, 26);
  assert.equal((await sessionRepo.getSummaryCheckpoint(session.id)).message_count, 36);
});

test('session invalidation clears the chronicle checkpoint for both rewinds and edits', async () => {
  for (const stateOptions of [{ invalidateEventsFrom: 0 }, { invalidateSummary: true }]) {
    const { session, sessionRepo, recap } = await fixture();
    assert.ok(await recap());
    await assertCheckpoint(sessionRepo, session, 14);
    await sessionRepo.save(session, stateOptions);
    assert.equal(await sessionRepo.getChronicleCheckpoint(session.id), null);
  }
});

test('cursor migration is idempotent and session deletion cleans up chronicle rows', async (t) => {
  const { applyStoryChronicleCursorMigration } = await import('../backend/db/migrations/20261229-story-chronicle-cursor.js');
  const { applyStoryChronicleMemoryMigration } = await import('../backend/db/migrations/20261211-story-chronicle-memory.js');
  const client = createClient({ url: 'file::memory:' });
  t.after(() => client.close());
  await client.executeMultiple(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE stories (id TEXT PRIMARY KEY);
    CREATE TABLE chat_sessions (id TEXT PRIMARY KEY);
    CREATE TABLE story_memories (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('event', 'fact', 'npc_update', 'divergence')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER story_memories_delete_session BEFORE DELETE ON chat_sessions
      BEGIN DELETE FROM story_memories WHERE session_id = OLD.id; END;
    INSERT INTO stories VALUES ('story');
    INSERT INTO chat_sessions VALUES ('session');
    INSERT INTO story_memories VALUES ('event', 'story', 'session', 'event', 'Legacy event', 'then');
  `);

  await applyStoryChronicleMemoryMigration(client);
  await applyStoryChronicleCursorMigration(client);
  await client.executeMultiple(`
    INSERT INTO story_memories VALUES ('memory', 'story', 'session', 'chronicle', 'Recap', 'now');
    INSERT INTO story_chronicle_checkpoints VALUES ('session', 14, 'message-13', 1, 'now');
  `);
  const priorRows = (await client.execute('SELECT * FROM story_chronicle_checkpoints')).rows;
  await applyStoryChronicleMemoryMigration(client);
  await applyStoryChronicleCursorMigration(client);
  assert.equal(priorRows.length, 1);
  assert.deepEqual((await client.execute('SELECT * FROM story_chronicle_checkpoints')).rows, priorRows);
  assert.deepEqual((await client.execute('SELECT id FROM story_memories ORDER BY id')).rows.map((row) => row.id), ['event', 'memory']);

  await client.execute("DELETE FROM chat_sessions WHERE id = 'session'");
  assert.deepEqual((await client.execute('SELECT * FROM story_chronicle_checkpoints')).rows, []);
  assert.deepEqual((await client.execute('SELECT * FROM story_memories')).rows, []);
  assert.deepEqual((await client.execute('PRAGMA foreign_key_check')).rows, []);
});

test('first post-upgrade batch with legacy chronicle omits stale Previous Chronicle to prevent duplication', async () => {
  const { story, session, storyRepo, sessionRepo, prompts, recap } = await fixture(24);
  // Simulate pre-cursor legacy chronicle without a story_chronicle_checkpoints row
  await storyRepo.upsertChronicleSummary(story.id, session.id, 'LEGACY_RECAP_OF_TURNS_0_TO_13');
  assert.equal(await sessionRepo.getChronicleCheckpoint(session.id), null);

  assert.equal((await recap()).content, 'Chronicle batch 1');
  assert.equal(prompts[0].includes('Previous Chronicle:'), false, 'cursor-0 rebuild must not double-feed legacy recap');
  assert.equal(prompts[0].includes('LEGACY_RECAP_OF_TURNS_0_TO_13'), false);
  assertWindow(prompts[0], 0, 14);
  await assertCheckpoint(sessionRepo, session, 14);
});

test('swiping a variant inside the summarized prefix invalidates the chronicle checkpoint while tail swipes preserve it', async () => {
  const { session, sessionRepo, prompts, recap } = await fixture(24);
  session.messages[5].addVariant('MSG_05_ALT_TAKE');
  session.messages[5].selectVariant(0);
  session.messages[15].addVariant('MSG_15_TAIL_ALT');
  session.messages[15].selectVariant(0);
  await sessionRepo.save(session);

  assert.equal((await recap()).content, 'Chronicle batch 1');
  await assertCheckpoint(sessionRepo, session, 14);

  // Swiping in the preserved recent tail (pos 15 >= 14) keeps checkpoint intact
  await sessionRepo.updateMessageFields(session.id, session.messages[15].id, {
    selectedVariantIndex: 1,
    content: 'MSG_15_TAIL_ALT'
  }, session, { syncVariantText: false });
  assert.equal((await sessionRepo.getChronicleCheckpoint(session.id))?.summarized_count, 14);

  // Swiping inside the summarized prefix (pos 5 < 14) clears the stale checkpoint
  await sessionRepo.updateMessageFields(session.id, session.messages[5].id, {
    selectedVariantIndex: 1,
    content: 'MSG_05_ALT_TAKE'
  }, session, { syncVariantText: false });
  assert.equal(await sessionRepo.getChronicleCheckpoint(session.id), null);

  // Reloading fresh session and running chronicle rebuilds cleanly with the new variant text
  const reloaded = await sessionRepo.findByIdAdmin(session.id);
  const { memory, story, storyRepo } = await fixture(0);
  const rebuildPrompts = [];
  const rebuilt = await memory.updateRollingStoryChronicle(reloaded, { ...story, id: reloaded.storyId }, {
    storyRepo,
    generate: async (prompt) => {
      rebuildPrompts.push(prompt);
      return 'Rebuilt chronicle with alt take';
    }
  });
  assert.equal(rebuilt?.content, 'Rebuilt chronicle with alt take');
  assert.equal(rebuildPrompts.length, 1);
  assert.ok(rebuildPrompts[0].includes('MSG_05_ALT_TAKE'), 'rebuilt prompt must include newly selected variant');
  assert.equal(rebuildPrompts[0].includes('Previous Chronicle:'), false, 'rebuild after invalidation must not reuse stale summary');
  assert.equal(prompts.length, 1);
});
