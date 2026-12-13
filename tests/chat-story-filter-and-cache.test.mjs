import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = process.env.DATA_DIR || mkdtempSync(path.join(os.tmpdir(), 'chat-story-filter-'));
const ownsTempDir = !process.env.DATA_DIR;
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';
if (!process.env.DATA_DIR) process.env.DATA_DIR = tempDir;
if (!process.env.SQLITE_PATH) process.env.SQLITE_PATH = path.join(tempDir, 'universe.sqlite');

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
const { ChatController } = await import('../backend/controllers/chat.controller.js');

after(async () => {
  await closeDatabase();
  if (ownsTempDir) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function createMockRes() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.payload = data;
      return this;
    },
  };
}

test('GET /api/chats?storyId=<id> filters sessions by authenticated userId and story_id', async () => {
  const db = await getDatabase();
  const now = '2026-12-10T12:00:00.000Z';

  // Seed two users, one character, and two stories
  await db.prepare(
    'INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('user_story_a', 'story_user_a', 'story_a@example.com', 'hash_a', 'Story User A', 'user', now, now);
  await db.prepare(
    'INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('user_story_b', 'story_user_b', 'story_b@example.com', 'hash_b', 'Story User B', 'user', now, now);

  const seededChar = await db.prepare('SELECT id FROM characters LIMIT 1').get();
  assert.ok(seededChar?.id, 'Expected at least one seeded character');
  const charId = seededChar.id;

  await db.prepare(
    'INSERT INTO stories (id, origin_type, title, tagline, cover_image, visibility, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('story_filter_1', 'original', 'Starlight Ruin', 'Tag 1', 'https://cdn.example.com/s1.png', 'public', 'user_story_a', now, now);
  await db.prepare(
    'INSERT INTO stories (id, origin_type, title, tagline, cover_image, visibility, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('story_filter_2', 'wiki', 'Neon Harbor', 'Tag 2', 'https://cdn.example.com/s2.png', 'public', 'user_story_a', now, now);

  const insertSession = db.prepare(`
    INSERT INTO chat_sessions (
      id, user_id, character_id, mode, story_id, persona_id, title, provider, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // User A: story 1 (two sessions), story 2 (one session), character chat (one session)
  await insertSession.run('sess_a_s1_old', 'user_story_a', null, 'story', 'story_filter_1', 'persona_default', 'Starlight Old', 'gemini', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z');
  await insertSession.run('sess_a_s1_new', 'user_story_a', null, 'story', 'story_filter_1', 'persona_default', 'Starlight New', 'gemini', '2026-12-10T11:00:00.000Z', '2026-12-10T11:00:00.000Z');
  await insertSession.run('sess_a_s2', 'user_story_a', null, 'story', 'story_filter_2', 'persona_default', 'Neon Session', 'gemini', '2026-12-10T12:00:00.000Z', '2026-12-10T12:00:00.000Z');
  await insertSession.run('sess_a_char', 'user_story_a', charId, 'character', null, 'persona_default', 'Chat with Seeded', 'gemini', '2026-12-10T12:05:00.000Z', '2026-12-10T12:05:00.000Z');

  // User B: story 1 (must NOT be returned to User A)
  await insertSession.run('sess_b_s1', 'user_story_b', null, 'story', 'story_filter_1', 'persona_default', 'Bob Starlight', 'gemini', '2026-12-10T12:10:00.000Z', '2026-12-10T12:10:00.000Z');

  const repo = new ChatSessionRepository();

  // Repository-level check
  const story1Rows = await repo.findAllLean(null, 'user_story_a', 'story_filter_1');
  assert.deepEqual(
    story1Rows.map((r) => r.id),
    ['sess_a_s1_new', 'sess_a_s1_old']
  );
  assert.equal(story1Rows.every((r) => r.user_id === 'user_story_a' && r.story_id === 'story_filter_1'), true);

  // Unfiltered returns all 4 of User A's sessions
  const allRows = await repo.findAllLean(null, 'user_story_a');
  assert.equal(allRows.length, 4);

  // Controller-level check: GET /api/chats?storyId=story_filter_1
  const controller = new ChatController(repo);
  const res = createMockRes();
  await controller.getChatSessions(
    { query: { storyId: 'story_filter_1' }, user: { id: 'user_story_a' } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(Array.isArray(res.payload), true);
  assert.deepEqual(
    res.payload.map((s) => s.id),
    ['sess_a_s1_new', 'sess_a_s1_old']
  );
  assert.equal(res.payload.every((s) => s.mode === 'story' && s.storyId === 'story_filter_1' && s.userId === 'user_story_a'), true);

  // Unauthenticated request returns empty array
  const anonRes = createMockRes();
  await controller.getChatSessions({ query: { storyId: 'story_filter_1' }, user: null }, anonRes);
  assert.deepEqual(anonRes.payload, []);
});
