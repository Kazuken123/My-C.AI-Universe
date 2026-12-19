import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

async function createIsolatedDb(t) {
  const { runSchemaMigrations } = await import('../backend/db/migration-runner.js');
  const { LibsqlConnectionWrapper } = await import('../backend/db/database.js');

  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-lean-sess-'));
  const raw = createClient({ url: `file:${path.join(dir, 'lean-session.sqlite')}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  });

  await runSchemaMigrations(raw, { skipContentMigrations: true });
  const db = new LibsqlConnectionWrapper(raw, null);
  return { db, raw };
}

function createCapturingDb(db) {
  const captured = [];
  const capturingDb = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'prepare') {
        return (sql) => {
          const stmt = target.prepare(sql);
          return new Proxy(stmt, {
            get(stmtTarget, stmtProp, stmtReceiver) {
              if (stmtProp === 'all' || stmtProp === 'get' || stmtProp === 'run') {
                return (...args) => {
                  captured.push({ sql, args });
                  return stmtTarget[stmtProp](...args);
                };
              }
              return Reflect.get(stmtTarget, stmtProp, stmtReceiver);
            }
          });
        };
      }
      return Reflect.get(target, prop, receiver);
    }
  });
  return { capturingDb, captured };
}

async function seedBaseEntities(db) {
  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_1', 'user1', 'h', 'User 1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_2', 'user2', 'h', 'User 2', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_1', 'Frieren', 'Sys', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_2', 'Fern', 'Sys', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
}

test('ChatSessionRepository.findAllLean EXPLAIN QUERY PLAN has zero TEMP B-TREE and uses covering/composite indexes', async (t) => {
  const { db, raw } = await createIsolatedDb(t);
  const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const repo = new ChatSessionRepository();

  await seedBaseEntities(db);
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, title, provider, created_at, updated_at)
    VALUES ('s_plan_1', 'u_1', 'c_1', 'character', 'Plan Session', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
  `).run();
  await db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, position, created_at)
    VALUES ('m_plan_1', 's_plan_1', 'user', 'Hello', 0, '2026-01-02T00:00:00.000Z')
  `).run();

  const cases = [
    { label: 'unfiltered userId', characterId: null, userId: 'u_1', expectedSessionIndex: 'idx_chat_sessions_user_updated' },
    { label: 'characterId-filtered userId', characterId: 'c_1', userId: 'u_1', expectedSessionIndex: 'idx_chat_sessions_user_character_updated' },
    { label: 'anonymous userId === null', characterId: null, userId: null, expectedSessionIndex: 'idx_chat_sessions_user_updated' }
  ];

  for (const tc of cases) {
    const { capturingDb, captured } = createCapturingDb(db);
    await repo.findAllLean(tc.characterId, tc.userId, {}, capturingDb);
    assert.equal(captured.length, 1, `${tc.label} should run 1 SQL query`);

    const planRes = await raw.execute({
      sql: `EXPLAIN QUERY PLAN ${captured[0].sql}`,
      args: captured[0].args
    });
    const details = planRes.rows.map((r) => String(r.detail || ''));
    const joined = details.join('\n');

    assert.equal(
      details.some((d) => /TEMP B-TREE/i.test(d)),
      false,
      `Expected zero TEMP B-TREE steps for ${tc.label}, got:\n${joined}`
    );
    assert.ok(
      details.some((d) => /COVERING INDEX/i.test(d) && /cm_cnt/i.test(d)),
      `Expected COVERING INDEX scan for message_count (cm_cnt) in ${tc.label}, got:\n${joined}`
    );
    assert.ok(
      details.some((d) => d.includes('idx_chat_messages_session_latest')),
      `Expected idx_chat_messages_session_latest for last_message in ${tc.label}, got:\n${joined}`
    );
    assert.ok(
      details.some((d) => d.includes(tc.expectedSessionIndex)),
      `Expected ${tc.expectedSessionIndex} for ${tc.label}, got:\n${joined}`
    );
  }
});

test('ChatSessionRepository.findAllLean verifies counts, last_message ordering/truncation, user scoping, and pagination', async (t) => {
  const { db } = await createIsolatedDb(t);
  const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const repo = new ChatSessionRepository();

  await seedBaseEntities(db);

  // s_empty: 0 messages
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, story_config_json, title, provider, created_at, updated_at)
    VALUES ('s_empty', 'u_1', 'c_1', 'character', '{"secret":"unused"}', 'Empty Session', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
  `).run();

  // s_long: 3 messages including >200 char latest message & tie-breaker on same position
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, title, provider, created_at, updated_at)
    VALUES ('s_long', 'u_1', 'c_1', 'character', 'Long Session', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-03T00:00:00.000Z')
  `).run();
  const longContent = 'A'.repeat(250) + 'TAIL_SHOULD_BE_TRUNCATED';
  await db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, position, created_at)
    VALUES
      ('m_long_0', 's_long', 'user', 'First message', 0, '2026-01-03T00:00:01.000Z'),
      ('m_long_1a', 's_long', 'model', 'Older tie at pos 1', 1, '2026-01-03T00:00:02.000Z'),
      ('m_long_1b', 's_long', 'model', ?, 1, '2026-01-03T00:00:03.000Z')
  `).run(longContent);

  // s_char2: different character for u_1, newest updated_at
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, title, provider, created_at, updated_at)
    VALUES ('s_char2', 'u_1', 'c_2', 'character', 'Char 2 Session', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-05T00:00:00.000Z')
  `).run();
  await db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, position, created_at)
    VALUES ('m_c2_0', 's_char2', 'user', 'Short reply', 0, '2026-01-05T00:00:00.000Z')
  `).run();

  // s_other_user: belongs to u_2
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, title, provider, created_at, updated_at)
    VALUES ('s_other_user', 'u_2', 'c_1', 'character', 'Other User', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-06T00:00:00.000Z')
  `).run();

  // s_anon: user_id IS NULL
  await db.prepare(`
    INSERT INTO chat_sessions (id, user_id, character_id, mode, title, provider, created_at, updated_at)
    VALUES ('s_anon', NULL, 'c_1', 'character', 'Anon Session', 'gemini', '2026-01-01T00:00:00.000Z', '2026-01-04T00:00:00.000Z')
  `).run();

  // Unfiltered for u_1: returns all 3 sessions ordered by updated_at DESC
  const allU1 = await repo.findAllLean(null, 'u_1', {}, db);
  assert.deepEqual(allU1.map((r) => r.id), ['s_char2', 's_long', 's_empty']);

  // Verify unused story_config_json is omitted
  assert.equal('story_config_json' in allU1[2], false);

  // Verify counts & last_message truncation/ordering
  assert.equal(Number(allU1[0].message_count), 1);
  assert.equal(allU1[0].last_message, 'Short reply');

  assert.equal(Number(allU1[1].message_count), 3);
  assert.equal(allU1[1].last_message.length, 200);
  assert.equal(allU1[1].last_message, 'A'.repeat(200));

  assert.equal(Number(allU1[2].message_count), 0);
  assert.equal(allU1[2].last_message, null);

  // characterId filter for u_1
  const c1Only = await repo.findAllLean('c_1', 'u_1', {}, db);
  assert.deepEqual(c1Only.map((r) => r.id), ['s_long', 's_empty']);

  // userId === null preserves s.user_id IS NULL scoping
  const anonRows = await repo.findAllLean(null, null, {}, db);
  assert.deepEqual(anonRows.map((r) => r.id), ['s_anon']);

  // Optional limit & offset pagination
  const page1 = await repo.findAllLean(null, 'u_1', { limit: 2, offset: 0 }, db);
  assert.deepEqual(page1.map((r) => r.id), ['s_char2', 's_long']);

  const page2 = await repo.findAllLean(null, 'u_1', { limit: 2, offset: 2 }, db);
  assert.deepEqual(page2.map((r) => r.id), ['s_empty']);

  // Invalid/negative limit or offset without limit falls back safely to all rows
  const invalidLimit = await repo.findAllLean(null, 'u_1', { limit: -5, offset: -2 }, db);
  assert.deepEqual(invalidLimit.map((r) => r.id), ['s_char2', 's_long', 's_empty']);

  const offsetWithoutLimit = await repo.findAllLean(null, 'u_1', { offset: 1 }, db);
  assert.deepEqual(offsetWithoutLimit.map((r) => r.id), ['s_char2', 's_long', 's_empty']);
});

test('ChatController.getChatSessions parses/clamps limit and offset and handles 0-message sessions safely', async () => {
  const { ChatController } = await import('../backend/controllers/chat.controller.js');

  const receivedCalls = [];
  const controller = new ChatController(
    {
      findAllLean: async (characterId, userId, pagination) => {
        receivedCalls.push({ characterId, userId, pagination });
        return [
          {
            id: 's_zero',
            user_id: userId,
            character_id: 'c_1',
            mode: 'character',
            story_id: null,
            persona_id: null,
            title: 'Zero Msg Chat',
            provider: 'gemini',
            message_count: 0,
            last_message: null,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z'
          }
        ];
      }
    },
    {
      findSummaryByIds: async () => [{ id: 'c_1', name: 'Frieren', avatar: '/f.png', tagline: 'Mage' }]
    },
    {},
    {},
    {},
    {},
    {}
  );

  let body = null;
  const res = {
    setHeader() {},
    status() { return this; },
    json(payload) { body = payload; return this; }
  };

  // Default call (no pagination)
  await controller.getChatSessions({ query: {}, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: null, userId: 'u_1', pagination: {} });
  assert.ok(Array.isArray(body));
  assert.equal(body[0].messageCount, 0);
  assert.equal(body[0].lastMessage, '');

  // Valid limit & offset
  await controller.getChatSessions({ query: { characterId: 'c_1', limit: '25', offset: '5' }, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: 'c_1', userId: 'u_1', pagination: { limit: 25, offset: 5 } });

  // Clamping limit > 200 to 200
  await controller.getChatSessions({ query: { limit: '999', offset: '0' }, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: null, userId: 'u_1', pagination: { limit: 200, offset: 0 } });

  // Invalid / negative limit & offset fall back safely
  await controller.getChatSessions({ query: { limit: '-10', offset: '-3' }, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: null, userId: 'u_1', pagination: {} });

  await controller.getChatSessions({ query: { limit: '0', offset: 'abc' }, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: null, userId: 'u_1', pagination: {} });

  await controller.getChatSessions({ query: { limit: 'not-a-number', offset: '10' }, user: { id: 'u_1' } }, res);
  assert.deepEqual(receivedCalls.at(-1), { characterId: null, userId: 'u_1', pagination: { offset: 10 } });
});

test('20261213-lean-session-indexes migration upgrades existing DBs missing composite indexes idempotently', async (t) => {
  const { applyLeanSessionIndexesMigration } = await import('../backend/db/migrations/20261213-lean-session-indexes.js');

  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-lean-mig-'));
  const raw = createClient({ url: `file:${path.join(dir, 'legacy.sqlite')}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  });

  await raw.executeMultiple(`
    CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, user_id TEXT, character_id TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE chat_messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, position INTEGER NOT NULL, created_at TEXT NOT NULL);
  `);

  await applyLeanSessionIndexesMigration(raw);
  // Second run must be idempotent
  await applyLeanSessionIndexesMigration(raw);

  const indexes = new Set(
    (await raw.execute("SELECT name FROM sqlite_master WHERE type = 'index'")).rows.map((r) => r.name)
  );
  assert.ok(indexes.has('idx_chat_sessions_user_character_updated'));
  assert.ok(indexes.has('idx_chat_messages_session_latest'));
});
