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

  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-latest-sess-'));
  const raw = createClient({ url: `file:${path.join(dir, 'latest-session.sqlite')}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  });

  await runSchemaMigrations(raw, { skipContentMigrations: true });
  const db = new LibsqlConnectionWrapper(raw, null);
  return { db, raw };
}

function createCountingDb(db) {
  const queries = [];
  const countingDb = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'prepare') {
        return (sql) => {
          const stmt = target.prepare(sql);
          return new Proxy(stmt, {
            get(stmtTarget, stmtProp, stmtReceiver) {
              if (stmtProp === 'get' || stmtProp === 'all' || stmtProp === 'run') {
                return (...args) => {
                  queries.push(sql);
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
  return { countingDb, queries };
}

async function seedSessionWithMessages(db, {
  id,
  userId = null,
  characterId = null,
  mode = 'character',
  storyId = null,
  title = 'Session',
  updatedAt,
  messageCount = 2
}) {
  await db.prepare(`
    INSERT INTO chat_sessions (
      id, user_id, character_id, mode, story_id, persona_id, title, provider,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, 'gemini', ?, ?)
  `).run(id, userId, characterId, mode, storyId, title, updatedAt, updatedAt);

  for (let i = 0; i < messageCount; i++) {
    const msgId = `${id}_msg_${i}`;
    const role = i % 2 === 0 ? 'user' : 'model';
    const content = `${title} message ${i}`;
    await db.prepare(`
      INSERT INTO chat_messages (id, session_id, role, content, position, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(msgId, id, role, content, i, updatedAt);

    if (role === 'model') {
      await db.prepare(`
        INSERT INTO message_variants (id, message_id, variant_index, text, created_at)
        VALUES (?, ?, 0, ?, ?)
      `).run(`${msgId}_v0`, msgId, content, updatedAt);
    }
  }
}

test('ChatSessionRepository.findLatestForCharacter returns newest session, respects userId scoping, and handles falsy/missing inputs', async (t) => {
  const { db } = await createIsolatedDb(t);
  const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const repo = new ChatSessionRepository();

  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_1', 'user1', 'h', 'User 1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_2', 'user2', 'h', 'User 2', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_1', 'Frieren', 'Sys', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();

  // Falsy characterId returns null with 0 SQL queries
  const { countingDb: emptyCountDb, queries: emptyQueries } = createCountingDb(db);
  assert.equal(await repo.findLatestForCharacter(null, 'u_1', emptyCountDb), null);
  assert.equal(await repo.findLatestForCharacter('', 'u_1', emptyCountDb), null);
  assert.equal(emptyQueries.length, 0);

  // Missing session returns null with 1 SQL query
  const { countingDb: missCountDb, queries: missQueries } = createCountingDb(db);
  assert.equal(await repo.findLatestForCharacter('c_1', 'u_1', missCountDb), null);
  assert.equal(missQueries.length, 1);

  // Seed sessions across u_1, u_2, and anonymous (user_id IS NULL)
  await seedSessionWithMessages(db, {
    id: 's_u1_old',
    userId: 'u_1',
    characterId: 'c_1',
    title: 'U1 Old',
    updatedAt: '2026-01-01T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 's_u1_new',
    userId: 'u_1',
    characterId: 'c_1',
    title: 'U1 New',
    updatedAt: '2026-01-05T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 's_u2_newest',
    userId: 'u_2',
    characterId: 'c_1',
    title: 'U2 Newest',
    updatedAt: '2026-01-09T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 's_anon_old',
    userId: null,
    characterId: 'c_1',
    title: 'Anon Old',
    updatedAt: '2026-01-02T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 's_anon_new',
    userId: null,
    characterId: 'c_1',
    title: 'Anon New',
    updatedAt: '2026-01-08T10:00:00.000Z'
  });

  const latestU1 = await repo.findLatestForCharacter('c_1', 'u_1', db);
  assert.ok(latestU1);
  assert.equal(latestU1.id, 's_u1_new');
  assert.equal(latestU1.messages.length, 2);
  assert.equal(latestU1.messages[1].variants.length, 1);

  const latestU2 = await repo.findLatestForCharacter('c_1', 'u_2', db);
  assert.ok(latestU2);
  assert.equal(latestU2.id, 's_u2_newest');

  const latestAnon = await repo.findLatestForCharacter('c_1', null, db);
  assert.ok(latestAnon);
  assert.equal(latestAnon.id, 's_anon_new');
});

test('ChatSessionRepository.findLatestForStory returns newest story session, respects userId scoping, and handles falsy/missing inputs', async (t) => {
  const { db } = await createIsolatedDb(t);
  const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const repo = new ChatSessionRepository();

  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_1', 'user1', 'h', 'User 1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_2', 'user2', 'h', 'User 2', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO stories (id, origin_type, title, created_at, updated_at) VALUES ('st_1', 'wiki', 'Story One', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();

  // Falsy storyId returns null with 0 SQL queries
  const { countingDb: emptyCountDb, queries: emptyQueries } = createCountingDb(db);
  assert.equal(await repo.findLatestForStory(null, 'u_1', emptyCountDb), null);
  assert.equal(await repo.findLatestForStory('', 'u_1', emptyCountDb), null);
  assert.equal(emptyQueries.length, 0);

  // Missing session returns null with 1 SQL query
  const { countingDb: missCountDb, queries: missQueries } = createCountingDb(db);
  assert.equal(await repo.findLatestForStory('st_1', 'u_1', missCountDb), null);
  assert.equal(missQueries.length, 1);

  await seedSessionWithMessages(db, {
    id: 'st_u1_old',
    userId: 'u_1',
    mode: 'story',
    storyId: 'st_1',
    title: 'Story U1 Old',
    updatedAt: '2026-02-01T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 'st_u1_new',
    userId: 'u_1',
    mode: 'story',
    storyId: 'st_1',
    title: 'Story U1 New',
    updatedAt: '2026-02-05T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 'st_u2_newest',
    userId: 'u_2',
    mode: 'story',
    storyId: 'st_1',
    title: 'Story U2 Newest',
    updatedAt: '2026-02-09T10:00:00.000Z'
  });
  await seedSessionWithMessages(db, {
    id: 'st_anon_new',
    userId: null,
    mode: 'story',
    storyId: 'st_1',
    title: 'Story Anon New',
    updatedAt: '2026-02-07T10:00:00.000Z'
  });

  const latestU1 = await repo.findLatestForStory('st_1', 'u_1', db);
  assert.ok(latestU1);
  assert.equal(latestU1.id, 'st_u1_new');
  assert.equal(latestU1.mode, 'story');
  assert.equal(latestU1.messages.length, 2);

  const latestU2 = await repo.findLatestForStory('st_1', 'u_2', db);
  assert.ok(latestU2);
  assert.equal(latestU2.id, 'st_u2_newest');

  const latestAnon = await repo.findLatestForStory('st_1', null, db);
  assert.ok(latestAnon);
  assert.equal(latestAnon.id, 'st_anon_new');
});

test('findLatestForCharacter and findLatestForStory execute exactly 3 SQL queries across 20 non-empty sessions', async (t) => {
  const { db } = await createIsolatedDb(t);
  const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const repo = new ChatSessionRepository();

  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_bench', 'bench_u', 'h', 'Bench User', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_bench', 'Bench Char', 'Sys', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();
  await db.prepare(
    "INSERT INTO stories (id, origin_type, title, created_at, updated_at) VALUES ('st_bench', 'wiki', 'Bench Story', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')"
  ).run();

  const SESSION_COUNT = 20;
  for (let i = 1; i <= SESSION_COUNT; i++) {
    const day = String(i).padStart(2, '0');
    const ts = `2026-03-${day}T12:00:00.000Z`;
    await seedSessionWithMessages(db, {
      id: `char_sess_${day}`,
      userId: 'u_bench',
      characterId: 'c_bench',
      mode: 'character',
      title: `Char Session ${day}`,
      updatedAt: ts,
      messageCount: 4
    });
    await seedSessionWithMessages(db, {
      id: `story_sess_${day}`,
      userId: 'u_bench',
      mode: 'story',
      storyId: 'st_bench',
      title: `Story Session ${day}`,
      updatedAt: ts,
      messageCount: 4
    });
  }

  // Character mode: findLatestForCharacter runs 3 queries vs 41 for findAll
  const charLatestCounter = createCountingDb(db);
  const latestChar = await repo.findLatestForCharacter('c_bench', 'u_bench', charLatestCounter.countingDb);
  assert.ok(latestChar);
  assert.equal(latestChar.id, 'char_sess_20');
  assert.equal(latestChar.messages.length, 4);
  assert.equal(charLatestCounter.queries.length, 3);

  const charAllCounter = createCountingDb(db);
  const allChar = await repo.findAll('c_bench', 'u_bench', charAllCounter.countingDb);
  assert.equal(allChar.length, SESSION_COUNT);
  assert.equal(allChar[0].id, latestChar.id);
  assert.equal(charAllCounter.queries.length, 1 + 2 * SESSION_COUNT);

  // Story mode: findLatestForStory runs 3 queries vs 41 for findAllByStory
  const storyLatestCounter = createCountingDb(db);
  const latestStory = await repo.findLatestForStory('st_bench', 'u_bench', storyLatestCounter.countingDb);
  assert.ok(latestStory);
  assert.equal(latestStory.id, 'story_sess_20');
  assert.equal(latestStory.messages.length, 4);
  assert.equal(storyLatestCounter.queries.length, 3);

  const storyAllCounter = createCountingDb(db);
  const allStory = await repo.findAllByStory('st_bench', 'u_bench', storyAllCounter.countingDb);
  assert.equal(allStory.length, SESSION_COUNT);
  assert.equal(allStory[0].id, latestStory.id);
  assert.equal(storyAllCounter.queries.length, 1 + 2 * SESSION_COUNT);
});

test('Sessionless turns in direct and story executors call findLatestForCharacter / findLatestForStory instead of findAll / findAllByStory', async () => {
  const { ChatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
  const { Character } = await import('../backend/models/Character.js');
  const { Story } = await import('../backend/models/Story.js');
  const { ChatSession } = await import('../backend/models/ChatSession.js');
  const { relationshipService } = await import('../backend/services/relationship.service.js');

  const character = new Character({ id: 'c_exec', name: 'Frieren', personality: 'Calm mage.' });
  const charSession = new ChatSession({ id: 's_char_latest', userId: 'u_exec', characterId: 'c_exec' });
  charSession.addMessage({ role: 'model', content: 'Hello.' });

  let charLatestCalls = 0;
  let charFindAllCalls = 0;

  const charPipeline = new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => null,
      findAll: async () => {
        charFindAllCalls++;
        throw new Error('findAll should not be called on sessionless character turn');
      },
      findLatestForCharacter: async (charId, userId) => {
        charLatestCalls++;
        assert.equal(charId, 'c_exec');
        assert.equal(userId, 'u_exec');
        return charSession;
      },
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
      updateRollingStorySummary: async () => null
    },
    ai: {
      chat: async () => 'Greetings, traveler.'
    },
    relationshipService,
    appraisalService: { appraise: async () => null }
  });

  const charResult = await charPipeline.executeTurn({
    user: { id: 'u_exec', role: 'user' },
    userId: 'u_exec',
    charId: 'c_exec',
    message: 'Hello again!'
  });
  assert.equal(charResult.sessionId, 's_char_latest');
  assert.equal(charLatestCalls, 1);
  assert.equal(charFindAllCalls, 0);

  const story = new Story({
    id: 'st_exec',
    originType: 'wiki',
    title: 'Story Exec',
    cast: [{ id: 'cast_1', name: 'Kana', role: 'actor' }],
    arcs: [{ id: 'arc_1', title: 'Arc 1', startingScene: 'Backstage' }]
  });
  const storySession = new ChatSession({
    id: 's_story_latest',
    userId: 'u_exec',
    characterId: null,
    mode: 'story',
    storyId: 'st_exec',
    narrativeState: { story: { turnIndex: 0, location: 'Backstage', presentCastNames: ['Kana'], canonDivergence: 0 } }
  });
  storySession.addMessage({ role: 'model', content: 'The curtains rise.' });

  let storyLatestCalls = 0;
  let storyFindAllCalls = 0;

  const storyPipeline = new ChatTurnPipeline({
    sessionsRepo: {
      findById: async () => null,
      findAllByStory: async () => {
        storyFindAllCalls++;
        throw new Error('findAllByStory should not be called on sessionless story turn');
      },
      findLatestForStory: async (storyId, userId) => {
        storyLatestCalls++;
        assert.equal(storyId, 'st_exec');
        assert.equal(userId, 'u_exec');
        return storySession;
      },
      appendMessages: async () => {}
    },
    storiesRepo: {
      findById: async () => story,
      findMemoriesBySession: async () => [],
      incrementInteractions: async () => {}
    },
    personasRepo: {
      findById: async () => null,
      findDefault: async () => null
    },
    ai: {
      chat: async () => 'Kana smiles from the wings.'
    },
    storyDirector: {
      parseStoryCommand: () => null,
      initStoryState: () => storySession.narrativeState.story,
      evaluateStoryBeat: async ({ storyState }) => ({ storyState, directorBeat: null, deterministicRecap: null }),
      applyStoryTurnState: async ({ storyState, rawReply }) => ({ nextState: storyState, cleanText: rawReply, messageMetadata: {} })
    }
  });

  const storyResult = await storyPipeline.executeTurn({
    user: { id: 'u_exec', role: 'user' },
    userId: 'u_exec',
    storyId: 'st_exec',
    message: 'Step onto the stage.'
  });
  assert.equal(storyResult.sessionId, 's_story_latest');
  assert.equal(storyLatestCalls, 1);
  assert.equal(storyFindAllCalls, 0);
});
