import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (
  process.env.NODE_ENV !== 'test' ||
  !process.env.SQLITE_PATH ||
  process.env.TURSO_DATABASE_URL?.trim() ||
  !process.env.DOTENV_CONFIG_PATH ||
  path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR
) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}

writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { applyMemoryPrivacyMigration } = await import('../backend/db/migrations/20261027-memory-privacy.js');
const { applyTurnStateMigration } = await import('../backend/db/migrations/20261028-turn-state.js');
const { applyCharacterVoiceMigration } = await import('../backend/db/migrations/20261030-character-voice.js');
const { applyResponseLabMigration } = await import('../backend/db/migrations/20261102-response-lab.js');
const { applyStoryModeMigration } = await import('../backend/db/migrations/20261127-story-mode.js');
const { applyOshiNoKoStoryMigration } = await import('../backend/db/migrations/20261204-oshi-no-ko-story.js');
const { applyRestoreOshiNoKoStoryMigration } = await import('../backend/db/migrations/20261218-restore-oshi-no-ko-story.js');
const tursoSyncMod = await import('../scripts/migrate-to-turso.js');

const tempDirs = [];
function makeTempClient(filename) {
  const dir = mkdtempSync(path.join(process.env.DATA_DIR, 'story-mig-'));
  tempDirs.push(dir);
  const filePath = path.join(dir, filename);
  return {
    filePath,
    client: createClient({ url: `file:${filePath}` })
  };
}

const LEGACY_PRE_STORY_SQL = `
PRAGMA foreign_keys = ON;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  email TEXT UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '👤',
  role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
  auth_provider TEXT NOT NULL DEFAULT 'local',
  provider_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE user_personas (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🌟',
  description TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  greeting TEXT NOT NULL DEFAULT '',
  personality TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '',
  abilities TEXT NOT NULL DEFAULT '',
  background TEXT NOT NULL DEFAULT '',
  speaking_style TEXT NOT NULL DEFAULT '',
  example_dialogues TEXT NOT NULL DEFAULT '',
  initial_memory TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL,
  wiki TEXT NOT NULL DEFAULT '',
  wiki_url TEXT NOT NULL DEFAULT '',
  categories_json TEXT NOT NULL DEFAULT '["Roleplay"]',
  creator TEXT NOT NULL DEFAULT '@you',
  owner_user_id TEXT,
  interactions INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  is_liked INTEGER NOT NULL DEFAULT 0,
  initial_affinity INTEGER NOT NULL DEFAULT 0,
  initial_relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral',
  relationship_dynamic TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  character_id TEXT NOT NULL,
  persona_id TEXT,
  title TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'gemini',
  affinity INTEGER NOT NULL DEFAULT 0,
  trust INTEGER NOT NULL DEFAULT 0,
  strain INTEGER NOT NULL DEFAULT 0,
  relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral',
  relationship_mood TEXT NOT NULL DEFAULT 'Calm',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
  FOREIGN KEY (persona_id) REFERENCES user_personas(id) ON DELETE SET NULL
);
CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'model', 'system')),
  content TEXT NOT NULL,
  selected_variant_index INTEGER NOT NULL DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  rating INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);
CREATE TABLE message_variants (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  variant_index INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
);
CREATE TABLE character_memories (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL,
  session_id TEXT,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'conversation',
  created_at TEXT NOT NULL,
  FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE SET NULL
);
`;

const db = getDatabase();

after(() => {
  closeDatabase();
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // scripts/run-tests.js removes the parent DATA_DIR once the child process exits
    }
  }
});

test('Oshi no Ko content upgrades an existing database once and preserves same-title user stories', async () => {
  const { client } = makeTempClient('oshi-no-ko-upgrade.sqlite');
  const timestamp = '2026-11-30T00:00:00.000Z';
  try {
    await client.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyStoryModeMigration(client);
    await client.execute({
      sql: 'INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: ['owner', 'player', 'placeholder', 'Player', timestamp, timestamp]
    });
    await client.execute({
      sql: 'INSERT INTO stories (id, title, owner_user_id, world_premise, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: ['player-story', 'Oshi no Ko', 'owner', 'An existing custom world.', timestamp, timestamp]
    });
    await client.execute("INSERT INTO story_cast (id, story_id, name) VALUES ('player-cast', 'player-story', 'Existing Character')");

    await client.execute(`CREATE TRIGGER fail_seed_asset BEFORE INSERT ON story_lorebooks
      WHEN NEW.story_id = 'oshi-no-ko' BEGIN SELECT RAISE(ABORT, 'Injected lorebook failure'); END`);
    await assert.rejects(applyOshiNoKoStoryMigration(client), /Injected lorebook failure/);
    assert.equal((await client.execute("SELECT id FROM stories WHERE id = 'oshi-no-ko'")).rows.length, 0);
    assert.equal((await client.execute("SELECT id FROM story_cast WHERE story_id = 'oshi-no-ko'")).rows.length, 0);
    assert.equal((await client.execute("SELECT name FROM schema_migrations WHERE name = '20261204-oshi-no-ko-story'")).rows.length, 0);
    await client.execute('DROP TRIGGER fail_seed_asset');

    await applyOshiNoKoStoryMigration(client);

    const stories = (await client.execute('SELECT id, title, owner_user_id, visibility, creator, world_premise FROM stories ORDER BY id')).rows;
    assert.equal(stories.length, 2);
    assert.equal(stories[0].id, 'oshi-no-ko');
    assert.equal(stories[0].visibility, 'public');
    assert.equal(stories[0].creator, '@universe');
    assert.equal(stories[0].owner_user_id, null);
    assert.equal(stories[1].title, 'Oshi no Ko');
    assert.equal(stories[1].owner_user_id, 'owner');
    assert.equal(stories[1].world_premise, 'An existing custom world.');
    const cast = (await client.execute("SELECT id, is_playable_canon FROM story_cast WHERE story_id = 'oshi-no-ko' ORDER BY sort_order")).rows;
    assert.deepEqual(cast.map(member => member.id), [
      'oshi-no-ko-ruby', 'oshi-no-ko-kana', 'oshi-no-ko-memcho', 'oshi-no-ko-aqua'
    ]);
    assert.ok(cast.every(member => member.is_playable_canon === 1));

    await client.execute("UPDATE stories SET interactions = 9 WHERE id = 'oshi-no-ko'");
    await client.execute("UPDATE story_cast SET motivation = 'Editorial update' WHERE id = 'oshi-no-ko-ruby'");
    await applyOshiNoKoStoryMigration(client);

    assert.equal((await client.execute("SELECT interactions FROM stories WHERE id = 'oshi-no-ko'")).rows[0].interactions, 9);
    assert.equal((await client.execute("SELECT motivation FROM story_cast WHERE id = 'oshi-no-ko-ruby'")).rows[0].motivation, 'Editorial update');
    assert.equal((await client.execute("SELECT name FROM story_cast WHERE id = 'player-cast'")).rows[0].name, 'Existing Character');
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_cast WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_lorebooks WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM schema_migrations WHERE name = '20261204-oshi-no-ko-story'")).rows[0].count, 1);
    assert.deepEqual((await client.execute('PRAGMA foreign_key_check')).rows, []);
  } finally {
    client.close();
  }
});

test('Oshi no Ko recovery migration restores missing story even when 20261204 marker already exists', async () => {
  const { client } = makeTempClient('oshi-no-ko-restore.sqlite');
  try {
    await client.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyStoryModeMigration(client);
    await applyOshiNoKoStoryMigration(client);

    // Simulate production Turso state: 20261204 marker exists, but oshi-no-ko row was removed
    await client.execute("DELETE FROM stories WHERE id = 'oshi-no-ko'");
    assert.equal((await client.execute("SELECT id FROM stories WHERE id = 'oshi-no-ko'")).rows.length, 0);

    // Old migration skips because marker exists
    await applyOshiNoKoStoryMigration(client);
    assert.equal((await client.execute("SELECT id FROM stories WHERE id = 'oshi-no-ko'")).rows.length, 0);

    // Recovery migration restores story, 4 cast, and 4 lorebooks idempotently
    await applyRestoreOshiNoKoStoryMigration(client);
    const restored = (await client.execute("SELECT id, visibility, creator FROM stories WHERE id = 'oshi-no-ko'")).rows;
    assert.equal(restored.length, 1);
    assert.equal(restored[0].visibility, 'public');
    assert.equal(restored[0].creator, '@universe');
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_cast WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_lorebooks WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);

    // Idempotent second run
    await applyRestoreOshiNoKoStoryMigration(client);
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM schema_migrations WHERE name = '20261218-restore-oshi-no-ko-story'")).rows[0].count, 1);
  } finally {
    client.close();
  }
});

test('Oshi no Ko recovery migration republishes unpublished system story and restores partial missing children', async () => {
  const { client } = makeTempClient('oshi-no-ko-restore-partial.sqlite');
  try {
    await client.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyStoryModeMigration(client);
    await applyOshiNoKoStoryMigration(client);

    await client.execute("UPDATE stories SET visibility = 'draft' WHERE id = 'oshi-no-ko'");
    await client.execute("DELETE FROM story_cast WHERE id = 'oshi-no-ko-kana'");
    await client.execute("DELETE FROM story_lorebooks WHERE id = 'oshi-no-ko-lore-world'");

    await applyRestoreOshiNoKoStoryMigration(client);
    assert.equal((await client.execute("SELECT visibility FROM stories WHERE id = 'oshi-no-ko'")).rows[0].visibility, 'public');
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_cast WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);
    assert.equal((await client.execute("SELECT COUNT(*) AS count FROM story_lorebooks WHERE story_id = 'oshi-no-ko'")).rows[0].count, 4);
  } finally {
    client.close();
  }
});

test('Oshi no Ko recovery migration leaves user-owned story untouched and rolls back on cross-story child collision', async () => {
  const { client: ownedClient } = makeTempClient('oshi-no-ko-restore-user-owned.sqlite');
  try {
    await ownedClient.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyStoryModeMigration(ownedClient);
    await ownedClient.execute({
      sql: `INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at)
            VALUES ('u_custom', 'custom_author', 'hash', 'Author', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await ownedClient.execute({
      sql: `INSERT INTO stories (id, title, origin_type, visibility, owner_user_id, creator, created_at, updated_at)
            VALUES ('oshi-no-ko', 'My Custom Fan Story', 'original', 'draft', 'u_custom', '@custom_author', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });

    await applyRestoreOshiNoKoStoryMigration(ownedClient);
    const row = (await ownedClient.execute("SELECT title, visibility, owner_user_id FROM stories WHERE id = 'oshi-no-ko'")).rows[0];
    assert.equal(row.title, 'My Custom Fan Story');
    assert.equal(row.visibility, 'draft');
    assert.equal(row.owner_user_id, 'u_custom');
    assert.equal((await ownedClient.execute("SELECT COUNT(*) AS count FROM story_cast WHERE story_id = 'oshi-no-ko'")).rows[0].count, 0);
    assert.equal((await ownedClient.execute("SELECT COUNT(*) AS count FROM story_lorebooks WHERE story_id = 'oshi-no-ko'")).rows[0].count, 0);
  } finally {
    ownedClient.close();
  }

  const { client: conflictClient } = makeTempClient('oshi-no-ko-restore-child-collision.sqlite');
  try {
    await conflictClient.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyStoryModeMigration(conflictClient);
    await conflictClient.execute({
      sql: `INSERT INTO stories (id, title, origin_type, visibility, created_at, updated_at)
            VALUES ('other-story', 'Other Story', 'original', 'public', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await conflictClient.execute({
      sql: `INSERT INTO story_cast (id, story_id, name, created_at, updated_at)
            VALUES ('oshi-no-ko-ruby', 'other-story', 'Conflicting Cast', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });

    await assert.rejects(() => applyRestoreOshiNoKoStoryMigration(conflictClient), /recovery aborted/i);
    assert.equal((await conflictClient.execute("SELECT COUNT(*) AS count FROM schema_migrations WHERE name = '20261218-restore-oshi-no-ko-story'")).rows[0].count, 0);
    assert.equal((await conflictClient.execute("SELECT COUNT(*) AS count FROM stories WHERE id = 'oshi-no-ko'")).rows[0].count, 0);
  } finally {
    conflictClient.close();
  }
});

test('Slice A1: legacy DB upgrades via applyStoryModeMigration idempotently with zero data loss and intact triggers', async () => {
  const { client } = makeTempClient('legacy.sqlite');
  try {
    await client.executeMultiple(LEGACY_PRE_STORY_SQL);
    await applyMemoryPrivacyMigration(client);
    await applyTurnStateMigration(client);
    await applyCharacterVoiceMigration(client);
    await applyResponseLabMigration(client);

    await client.execute({
      sql: `INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at)
            VALUES ('u_leg', 'leg_user', 'hash', 'Legacy User', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO user_personas (id, user_id, name, created_at, updated_at)
            VALUES ('p_leg', 'u_leg', 'Default', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO characters (id, name, system_prompt, created_at, updated_at)
            VALUES ('c_leg', 'Kana', 'You are Kana.', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO chat_sessions (id, user_id, character_id, persona_id, title, created_at, updated_at)
            VALUES ('s_leg', 'u_leg', 'c_leg', 'p_leg', 'Kana Chat', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO chat_messages (id, session_id, role, content, position, created_at)
            VALUES ('m_leg', 's_leg', 'model', 'Hello there.', 0, '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO message_variants (id, message_id, variant_index, text, created_at)
            VALUES ('v_leg', 'm_leg', 0, 'Hello there.', '2026-01-01T00:00:00Z')`,
      args: []
    });
    await client.execute({
      sql: `INSERT INTO character_memories (id, character_id, session_id, visibility, content, source, created_at)
            VALUES ('cm_leg', 'c_leg', 's_leg', 'session', 'Met at rehearsal', 'conversation', '2026-01-01T00:00:00Z')`,
      args: []
    });

    await applyStoryModeMigration(client);
    await applyStoryModeMigration(client);

    const sess = (await client.execute("SELECT * FROM chat_sessions WHERE id = 's_leg'")).rows[0];
    assert.equal(sess.mode, 'character');
    assert.equal(sess.character_id, 'c_leg');
    assert.equal(sess.story_id, null);
    assert.equal((await client.execute('SELECT COUNT(*) AS n FROM chat_messages')).rows[0].n, 1);
    assert.equal((await client.execute('SELECT COUNT(*) AS n FROM message_variants')).rows[0].n, 1);
    assert.equal((await client.execute('SELECT COUNT(*) AS n FROM character_memories')).rows[0].n, 1);

    const fkCheck = (await client.execute('PRAGMA foreign_key_check')).rows;
    assert.deepEqual(fkCheck, []);

    const triggers = new Set(
      (await client.execute("SELECT name FROM sqlite_master WHERE type = 'trigger'")).rows.map(r => r.name)
    );
    assert.ok(triggers.has('memory_privacy_insert'));
    assert.ok(triggers.has('memory_privacy_update'));
    assert.ok(triggers.has('memory_privacy_delete_session'));
    assert.ok(triggers.has('story_memories_delete_session'));

    // Also verify schema.sql can be executed on a legacy pre-Story DB without failing before applyStoryModeMigration runs
    const schemaSql = readFileSync(path.resolve('backend/db/schema.sql'), 'utf8');
    const { client: legacyBeforeUpgrade } = makeTempClient('legacy-pre-schema.sqlite');
    try {
      await legacyBeforeUpgrade.executeMultiple(LEGACY_PRE_STORY_SQL);
      await legacyBeforeUpgrade.executeMultiple(schemaSql);
      await applyMemoryPrivacyMigration(legacyBeforeUpgrade);
      await applyTurnStateMigration(legacyBeforeUpgrade);
      await applyCharacterVoiceMigration(legacyBeforeUpgrade);
      await applyResponseLabMigration(legacyBeforeUpgrade);
      await applyStoryModeMigration(legacyBeforeUpgrade);
    } finally {
      legacyBeforeUpgrade.close();
    }
  } finally {
    client.close();
  }
});

test('Slice A2: schema.sql parity, SQL CHECK/CASCADE constraints, and Turso sync script', async () => {
  const schemaSql = readFileSync(path.resolve('backend/db/schema.sql'), 'utf8');
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS stories/i);
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS story_cast/i);
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS story_lorebooks/i);
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS story_memories/i);
  assert.match(schemaSql, /metadata_json TEXT NOT NULL DEFAULT '\{\}'/i);

  const tables = new Set(
    (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).map(r => r.name)
  );
  for (const name of ['stories', 'story_cast', 'story_lorebooks', 'story_memories', 'chat_state_events', 'chat_summary_checkpoints', 'schema_migrations']) {
    assert.ok(tables.has(name), `Expected table ${name} to exist`);
  }

  // CHECK constraint checks
  await db.prepare(
    "INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_chk', 'chk_user', 'h', 'Check', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_chk', 'Char', 'Sys', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT INTO stories (id, origin_type, title, visibility, created_at, updated_at) VALUES ('st_chk', 'original', 'Story One', 'public', 'now', 'now')"
  ).run();

  await assert.rejects(
    db.prepare(
      "INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, title, created_at, updated_at) VALUES ('bad_char', 'u_chk', NULL, 'character', NULL, 'Bad', 'now', 'now')"
    ).run()
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, title, created_at, updated_at) VALUES ('bad_story', 'u_chk', NULL, 'story', NULL, 'Bad', 'now', 'now')"
    ).run()
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO stories (id, origin_type, title, visibility, created_at, updated_at) VALUES ('st_bad_o', 'invalid', 'Bad', 'public', 'now', 'now')"
    ).run()
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO story_cast (id, story_id, name, role_tier) VALUES ('sc_bad', 'st_chk', 'NPC', 'godmode')"
    ).run()
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO story_lorebooks (id, story_id, title, category) VALUES ('sl_bad', 'st_chk', 'Lore', 'invalid_cat')"
    ).run()
  );
  await assert.rejects(
    db.prepare(
      "INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_bad', 'st_chk', 'missing', 'invalid_kind', 'x', 'now')"
    ).run()
  );

  // CASCADE check: deleting story deletes story_cast, story_lorebooks, story_memories, story chat_sessions, while preserving character chat_sessions
  await db.prepare(
    "INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, title, created_at, updated_at) VALUES ('s_char_keep', 'u_chk', 'c_chk', 'character', NULL, 'Keep', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, title, created_at, updated_at) VALUES ('s_story_del', 'u_chk', NULL, 'story', 'st_chk', 'Del', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT INTO story_cast (id, story_id, name) VALUES ('cast_del', 'st_chk', 'Hero')"
  ).run();
  await db.prepare(
    "INSERT INTO story_lorebooks (id, story_id, title) VALUES ('lore_del', 'st_chk', 'Castle')"
  ).run();
  await db.prepare(
    "INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_del', 'st_chk', 's_story_del', 'event', 'Boom', 'now')"
  ).run();

  await db.prepare("DELETE FROM stories WHERE id = 'st_chk'").run();
  assert.equal(await db.prepare("SELECT id FROM story_cast WHERE id = 'cast_del'").get(), null);
  assert.equal(await db.prepare("SELECT id FROM story_lorebooks WHERE id = 'lore_del'").get(), null);
  assert.equal(await db.prepare("SELECT id FROM story_memories WHERE id = 'sm_del'").get(), null);
  assert.equal(await db.prepare("SELECT id FROM chat_sessions WHERE id = 's_story_del'").get(), null);
  assert.ok(await db.prepare("SELECT id FROM chat_sessions WHERE id = 's_char_keep'").get());

  // Verify migrate-to-turso syncs all Story + TurnState + MemoryPrivacy tables cleanly without FK or PK errors
  assert.equal(typeof tursoSyncMod.syncDatabaseToTurso, 'function');
  const { client: localSrc } = makeTempClient('turso-src.sqlite');
  const { client: remoteDst } = makeTempClient('turso-dst.sqlite');
  try {
    await localSrc.executeMultiple(schemaSql);
    await applyMemoryPrivacyMigration(localSrc);
    await applyTurnStateMigration(localSrc);
    await applyCharacterVoiceMigration(localSrc);
    await applyResponseLabMigration(localSrc);
    await applyStoryModeMigration(localSrc);

    await localSrc.execute("INSERT INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_t', 'turso_u', 'h', 'T', 'now', 'now')");
    await localSrc.execute("INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_t', 'CharT', 'Sys', 'now', 'now')");
    await localSrc.execute("INSERT INTO stories (id, origin_type, title, visibility, owner_user_id, created_at, updated_at) VALUES ('st_t', 'wiki', 'Oshi', 'public', 'u_t', 'now', 'now')");
    await localSrc.execute("INSERT INTO story_cast (id, story_id, name, role_tier) VALUES ('sc_t', 'st_t', 'Kana', 'lead')");
    await localSrc.execute("INSERT INTO story_lorebooks (id, story_id, title, category) VALUES ('sl_t', 'st_t', 'B-Komachi', 'faction')");
    await localSrc.execute("INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, title, created_at, updated_at) VALUES ('s_ct', 'u_t', 'c_t', 'character', NULL, 'C', 'now', 'now')");
    await localSrc.execute("INSERT INTO chat_sessions (id, user_id, character_id, mode, story_id, story_config_json, title, created_at, updated_at) VALUES ('s_st', 'u_t', NULL, 'story', 'st_t', '{\"canonStrictness\":\"butterfly\"}', 'S', 'now', 'now')");
    await localSrc.execute("INSERT INTO chat_messages (id, session_id, role, content, position, metadata_json, created_at) VALUES ('m_st', 's_st', 'model', 'Hi', 0, '{\"speakers\":[\"Kana\"]}', 'now')");
    await localSrc.execute("INSERT INTO character_memories (id, character_id, session_id, visibility, content, source, created_at) VALUES ('cm_t', 'c_t', 's_ct', 'session', 'Secret', 'conversation', 'now')");
    await localSrc.execute("INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at) VALUES ('sm_t', 'st_t', 's_st', 'divergence', 'Saved Ai', 'now')");
    await localSrc.execute("INSERT INTO chat_summary_checkpoints (session_id, message_count, revision) VALUES ('s_ct', 1, 0)");

    await tursoSyncMod.syncDatabaseToTurso(localSrc, remoteDst);

    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM stories")).rows[0].n, 2);
    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM story_cast")).rows[0].n, 5);
    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM story_lorebooks")).rows[0].n, 5);
    assert.equal((await remoteDst.execute("SELECT title FROM stories WHERE id = 'oshi-no-ko'")).rows[0].title, 'Oshi no Ko');
    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM character_memories")).rows[0].n, 1);
    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM story_memories")).rows[0].n, 1);
    assert.equal((await remoteDst.execute("SELECT COUNT(*) AS n FROM chat_summary_checkpoints")).rows[0].n, 1);
    assert.equal((await remoteDst.execute("SELECT metadata_json FROM chat_messages WHERE id = 'm_st'")).rows[0].metadata_json, '{"speakers":["Kana"]}');
  } finally {
    localSrc.close();
    remoteDst.close();
  }
});

test('Slice B: Story domain models, StoryRepository atomic assets, visibility, likes & memories', async () => {
  const { Story, StoryCastMember, StoryLorebookEntry, StoryMemory } = await import('../backend/models/Story.js');
  const { storyRepository } = await import('../backend/repositories/index.js');

  assert.equal(Story.isSafeImageRef('🎭'), true);
  assert.equal(Story.isSafeImageRef('https://cdn.example.com/cover.png'), true);
  assert.equal(Story.isSafeImageRef('/assets/avatars/x.webp'), true);
  assert.equal(Story.isSafeImageRef('data:image/png;base64,AAAA'), true);
  assert.equal(Story.isSafeImageRef('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(Story.isSafeImageRef('javascript:alert(1)'), false);
  assert.equal(Story.isSafeImageRef('//evil.com/x.png'), false);

  const badCast = new StoryCastMember({ storyId: 's1', name: 'Bad', avatar: 'data:image/svg+xml;base64,PHN2Zz4=' });
  assert.throws(() => badCast.validate(), /avatar/i);
  const badCastWiki = new StoryCastMember({ storyId: 's1', name: 'Bad', wikiUrl: 'javascript:alert(1)' });
  assert.throws(() => badCastWiki.validate(), /wiki/i);

  const owner = { id: 'u_owner', username: 'alice', role: 'user' };
  const other = { id: 'u_other', username: 'bob', role: 'user' };
  const admin = { id: 'u_admin', username: 'root', role: 'admin' };

  await db.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_owner', 'alice', 'h', 'Alice', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_other', 'bob', 'h', 'Bob', 'now', 'now')"
  ).run();

  const story = new Story({
    originType: 'wiki',
    title: 'Oshi no Ko AU',
    tagline: 'Idol industry reimagined',
    coverImage: 'https://cdn.example.com/cover.jpg',
    wikiSourceUrl: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko_Wiki',
    genreTags: ['Drama', 'Showbiz'],
    worldPremise: 'Ai survives and Kana refuses the idol offer.',
    worldRules: 'No supernatural spoilers.',
    toneStyle: 'Emotional light-novel ensemble.',
    arcs: [{ id: 'arc_1', title: 'B-Komachi Revival', summary: 'New idol group', startingScene: 'Backstage at Dome.', canonMilestones: ['Audition'], activeCastNames: ['Kana Arima', 'Ruby Hoshino'] }],
    eventDeck: [{ id: 'ev_1', title: 'Surprise Audition', description: 'Producer visits.', weight: 1 }],
    canonOverrides: [{ id: 'ov_1', type: 'delete_event', target: 'Ai Hoshino death', replacement: 'Ai survives the attack', note: 'Main AU change' }],
    startingHooks: [{ id: 'hk_1', title: 'Stage Door', summary: 'Meet Kana', openingScene: 'Rain falls outside.', activeCastNames: ['Kana Arima'] }],
    visibility: 'draft',
    creator: '@alice',
    ownerUserId: 'u_owner'
  });

  assert.equal(story.canModify(owner), true);
  assert.equal(story.canModify(other), false);
  assert.equal(story.canModify(admin), true);
  assert.equal(new Story({ creator: '@you', ownerUserId: null }).canModify(owner), false);

  const saved = await storyRepository.saveStoryWithAssets(
    story,
    [
      new StoryCastMember({ storyId: story.id, sourceCharacterId: 'nonexistent_char_id', name: 'Kana Arima', roleTier: 'lead', isPlayableCanon: true, keywords: ['kana', 'baking soda'] }),
      new StoryCastMember({ storyId: story.id, name: 'Aqua Hoshino', roleTier: 'supporting', keywords: ['aqua'] })
    ],
    [
      new StoryLorebookEntry({ storyId: story.id, title: 'Strawberry Productions', category: 'faction', keywords: ['strawberry', 'agency'], content: 'Talent agency.', priority: 8 }),
      new StoryLorebookEntry({ storyId: story.id, title: 'Dome Stage', category: 'location', keywords: ['dome'], content: 'Concert venue.', priority: 6 })
    ]
  );

  assert.equal(saved.cast.length, 2);
  assert.equal(saved.cast[0].sourceCharacterId, null);
  assert.equal(saved.lorebooks.length, 2);

  // Update removing 1 cast and editing 1 lorebook; orphan row deleted atomically
  await storyRepository.saveStoryWithAssets(
    saved,
    [saved.cast[0]],
    [new StoryLorebookEntry({ ...saved.lorebooks[0].toJSON(), content: 'Updated agency lore.' })]
  );
  const reloaded = await storyRepository.findById(saved.id);
  assert.equal(reloaded.cast.length, 1);
  assert.equal(reloaded.cast[0].name, 'Kana Arima');
  assert.equal(reloaded.lorebooks.length, 1);
  assert.equal(reloaded.lorebooks[0].content, 'Updated agency lore.');

  // Visibility & filtering checks
  assert.equal((await storyRepository.findAllFiltered({ viewerUserId: null })).some(s => s.id === saved.id), false);
  assert.equal((await storyRepository.findAllFiltered({ viewerUserId: 'u_other' })).some(s => s.id === saved.id), false);
  assert.equal((await storyRepository.findAllFiltered({ mine: true, viewerUserId: 'u_owner' })).some(s => s.id === saved.id), true);
  assert.equal((await storyRepository.findAllFiltered({ mine: true, viewerUserId: null })).length, 0);

  // Public story filtering
  reloaded.visibility = 'public';
  await storyRepository.save(reloaded);
  assert.equal((await storyRepository.findAllFiltered({ origin: 'wiki', q: 'Oshi' })).some(s => s.id === saved.id), true);
  assert.equal((await storyRepository.findAllFiltered({ origin: 'original', q: 'Oshi' })).some(s => s.id === saved.id), false);

  // Interactions & Likes
  await storyRepository.incrementInteractions(saved.id);
  const liked1 = await storyRepository.toggleLikeAtomic(saved.id, true);
  assert.equal(liked1.likes, 1);
  assert.equal(liked1.liked, true);
  const liked0 = await storyRepository.toggleLikeAtomic(saved.id, false);
  assert.equal(liked0.likes, 0);
  assert.equal(liked0.liked, false);
  const likedFloor = await storyRepository.toggleLikeAtomic(saved.id, false);
  assert.equal(likedFloor.likes, 0);

  // StoryMemory validation check
  assert.throws(() => new StoryMemory({ storyId: saved.id, sessionId: 's1', kind: 'bad', content: 'x' }).validate());
});

test('Slice C: ChatSession & ChatMessage Story persistence, findAllLean, findAllByStory & rewind story_memories cleanup', async () => {
  const { ChatSession, ChatMessage } = await import('../backend/models/ChatSession.js');
  const { Story } = await import('../backend/models/Story.js');
  const { storyRepository, chatSessionRepository } = await import('../backend/repositories/index.js');

  await db.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_sess', 'sess_u', 'h', 'SessUser', 'now', 'now')"
  ).run();
  await db.prepare(
    "INSERT OR IGNORE INTO characters (id, name, system_prompt, created_at, updated_at) VALUES ('c_sess', 'CharSess', 'Sys', 'now', 'now')"
  ).run();

  const story = await storyRepository.save(new Story({
    originType: 'wiki',
    title: 'Story Session World',
    coverImage: 'https://cdn.example.com/world.png',
    visibility: 'public',
    ownerUserId: 'u_sess',
    creator: '@sess_u'
  }));

  // Validation invariants
  assert.throws(() => new ChatSession({ mode: 'invalid', characterId: 'c_sess' }).validate());
  assert.throws(() => new ChatSession({ mode: 'character', characterId: null }).validate());
  assert.throws(() => new ChatSession({ mode: 'story', storyId: null }).validate());

  // 1:1 Character session alongside Story session
  const charSession = new ChatSession({
    userId: 'u_sess',
    characterId: 'c_sess',
    mode: 'character',
    title: 'Char Chat'
  });
  await chatSessionRepository.save(charSession);

  const storySession = new ChatSession({
    userId: 'u_sess',
    characterId: null,
    mode: 'story',
    storyId: story.id,
    storyConfig: {
      startingArcId: 'arc_1',
      playerRoleType: 'oc',
      canonStrictness: 'butterfly',
      sessionOverrides: [{ id: 'ov_s1', type: 'add_fact', target: 'Global', replacement: 'Player knows Kana.' }]
    },
    title: 'Story Session World',
    narrativeState: {
      story: {
        turnIndex: 0,
        location: 'Backstage',
        presentCastNames: ['Kana Arima'],
        canonDivergence: 10
      }
    }
  });

  const openingMsg = storySession.addMessage(new ChatMessage({
    role: 'model',
    content: '*The stage lights hum.*',
    metadata: { speakers: ['Kana Arima'], directorBeat: { beatType: 'opening', label: 'Stage Door' } }
  }));
  await chatSessionRepository.save(storySession, null, {
    events: [{ kind: 'initial', position: 0, messageId: openingMsg.id, before: storySession.snapshotState(), after: storySession.snapshotState() }]
  });

  // Turn 1
  const t1User = storySession.addMessage({ role: 'user', content: 'Knock on the dressing room.' });
  const t1Model = storySession.addMessage({
    role: 'model',
    content: 'Kana: "Who is it?"',
    metadata: { speakers: ['Kana Arima'], directorBeat: { beatType: 'dialogue', label: 'Doorway' } }
  });
  const t1Before = storySession.snapshotState();
  storySession.narrativeState.story.turnIndex = 1;
  await chatSessionRepository.appendMessages(storySession, [t1User, t1Model], {
    events: [{ kind: 'turn', position: t1Model.position, messageId: t1Model.id, before: t1Before, after: storySession.snapshotState() }]
  });
  await storyRepository.addStoryMemory({
    storyId: story.id,
    sessionId: storySession.id,
    kind: 'event',
    content: 'Player knocked on dressing room.',
    createdAt: '2026-12-01T10:00:01.000Z'
  });

  // Turn 2
  const t2User = storySession.addMessage({ role: 'user', content: 'Reveal the secret!', createdAt: '2026-12-01T10:00:02.000Z' });
  const t2Model = storySession.addMessage({
    role: 'model',
    content: 'Kana gasps!',
    metadata: { speakers: ['Kana Arima'], directorBeat: { beatType: 'canon_divergence', label: 'Reveal' } },
    createdAt: '2026-12-01T10:00:03.000Z'
  });
  const t2Before = storySession.snapshotState();
  storySession.narrativeState.story.turnIndex = 2;
  await chatSessionRepository.appendMessages(storySession, [t2User, t2Model], {
    events: [{ kind: 'turn', position: t2Model.position, messageId: t2Model.id, before: t2Before, after: storySession.snapshotState() }]
  });
  await storyRepository.addStoryMemory({
    storyId: story.id,
    sessionId: storySession.id,
    kind: 'divergence',
    content: 'Secret revealed at Turn 2.',
    createdAt: '2026-12-01T10:00:04.000Z'
  });

  // Reload & verify metadata + lean listings
  const reloaded = await chatSessionRepository.findById(storySession.id, 'u_sess');
  assert.equal(reloaded.mode, 'story');
  assert.equal(reloaded.characterId, null);
  assert.equal(reloaded.storyId, story.id);
  assert.equal(reloaded.storyConfig.canonStrictness, 'butterfly');
  assert.deepEqual(reloaded.messages[2].metadata, { speakers: ['Kana Arima'], directorBeat: { beatType: 'dialogue', label: 'Doorway' } });

  const allLean = await chatSessionRepository.findAllLean(null, 'u_sess');
  const leanStory = allLean.find(r => r.id === storySession.id);
  assert.ok(leanStory);
  assert.equal(leanStory.mode, 'story');
  assert.equal(leanStory.story_id, story.id);
  assert.equal(leanStory.story_title, 'Story Session World');
  assert.equal(leanStory.story_cover_image, 'https://cdn.example.com/world.png');
  assert.equal(leanStory.story_origin_type, 'wiki');

  const charOnlyLean = await chatSessionRepository.findAllLean('c_sess', 'u_sess');
  assert.equal(charOnlyLean.some(r => r.id === storySession.id), false);
  assert.equal(charOnlyLean.some(r => r.id === charSession.id), true);

  const byStory = await chatSessionRepository.findAllByStory(story.id, 'u_sess');
  assert.equal(byStory.length, 1);
  assert.equal(byStory[0].id, storySession.id);

  // Rewind to Turn 1 (t1Model) -> preserves Turn 1 memory, removes Turn 2 memory & state event
  const rewindOpts = await chatSessionRepository.restoreStateAt(reloaded, t1Model.position);
  assert.equal(reloaded.rewindToMessage(t1Model.id), true);
  await chatSessionRepository.save(reloaded, null, rewindOpts);

  const remainingMemories = await storyRepository.getStoryMemories(storySession.id);
  assert.equal(remainingMemories.length, 1);
  assert.equal(remainingMemories[0].content, 'Player knocked on dressing room.');
  const remainingEvents = await chatSessionRepository.listStateEvents(storySession.id);
  assert.equal(remainingEvents.some(e => e.position > t1Model.position), false);
});

test('StoryRepository.deleteStoryMemoriesAfter exclusive mode and transactional rollback of story_memories on rewind', async () => {
  const { ChatSession, ChatMessage } = await import('../backend/models/ChatSession.js');
  const { Story } = await import('../backend/models/Story.js');
  const { storyRepository, chatSessionRepository } = await import('../backend/repositories/index.js');

  await db.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, display_name, created_at, updated_at) VALUES ('u_sm_tx', 'sm_tx_u', 'h', 'SmTx', 'now', 'now')"
  ).run();

  const story = await storyRepository.save(new Story({
    originType: 'original',
    title: 'Rollback Story',
    visibility: 'public',
    ownerUserId: 'u_sm_tx',
    creator: '@sm_tx_u'
  }));

  const session = new ChatSession({
    userId: 'u_sm_tx',
    characterId: null,
    mode: 'story',
    storyId: story.id,
    title: 'Rollback Session'
  });
  const m0 = session.addMessage(new ChatMessage({ role: 'model', content: 'Opening.', createdAt: '2026-12-02T10:00:00.000Z' }));
  await chatSessionRepository.save(session);

  // Direct test of deleteStoryMemoriesAfter inclusive (>=) vs exclusive (>)
  await storyRepository.addStoryMemory({ storyId: story.id, sessionId: session.id, kind: 'event', content: 'At T0', createdAt: '2026-12-02T10:00:00.000Z' });
  await storyRepository.addStoryMemory({ storyId: story.id, sessionId: session.id, kind: 'event', content: 'At T1', createdAt: '2026-12-02T10:00:01.000Z' });
  await storyRepository.addStoryMemory({ storyId: story.id, sessionId: session.id, kind: 'event', content: 'At T2', createdAt: '2026-12-02T10:00:02.000Z' });

  const deletedExclusive = await storyRepository.deleteStoryMemoriesAfter(session.id, '2026-12-02T10:00:01.000Z', null, { exclusive: true });
  assert.equal(deletedExclusive, 1);
  assert.deepEqual(
    (await storyRepository.getStoryMemories(session.id)).map(m => m.content).sort(),
    ['At T0', 'At T1']
  );

  const deletedInclusive = await storyRepository.deleteStoryMemoriesAfter(session.id, '2026-12-02T10:00:01.000Z');
  assert.equal(deletedInclusive, 1);
  assert.deepEqual(
    (await storyRepository.getStoryMemories(session.id)).map(m => m.content),
    ['At T0']
  );

  // Rewind fallback (no events/messages at invalidateEventsFrom) uses exclusive '>' so memory at lastKeptMsg.createdAt survives
  await storyRepository.addStoryMemory({ storyId: story.id, sessionId: session.id, kind: 'event', content: 'After T0', createdAt: '2026-12-02T10:00:05.000Z' });

  // First, verify a failing transaction rolls back the delegated story_memories deletion
  const loadedFail = await chatSessionRepository.findById(session.id, 'u_sm_tx');
  await assert.rejects(
    chatSessionRepository.save(loadedFail, null, { invalidateEventsFrom: 1, events: [{ kind: null, position: 0 }] })
  );
  assert.deepEqual(
    (await storyRepository.getStoryMemories(session.id)).map(m => m.content).sort(),
    ['After T0', 'At T0']
  );

  // Next, verify successful rewind fallback deletes only > m0.createdAt and keeps 'At T0'
  const loadedOk = await chatSessionRepository.findById(session.id, 'u_sm_tx');
  assert.equal(loadedOk.messages[0].id, m0.id);
  await chatSessionRepository.save(loadedOk, null, { invalidateEventsFrom: 1 });
  assert.deepEqual(
    (await storyRepository.getStoryMemories(session.id)).map(m => m.content),
    ['At T0']
  );
});

test('Slice D: StoryRepository.findAllFiltered SQL search, wildcard escaping, sorting, pagination, malformed JSON & summary projection', async () => {
  const { Story, StoryCastMember } = await import('../backend/models/Story.js');
  const { storyRepository } = await import('../backend/repositories/index.js');

  const s1 = new Story({
    id: 'story_sql_1',
    originType: 'wiki',
    title: 'Alpha 100% Real_World\\Chronicle',
    tagline: 'A crisp tagline with orbital intrigue',
    worldPremise: 'Deep space syndicate secrets hidden on Station Nine.',
    worldRules: 'Never break canon rules.',
    genreTags: ['Sci-Fi', 'Noir_Mystery'],
    arcs: [{ id: 'a1', title: 'Arc 1' }, { id: 'a2', title: 'Arc 2' }],
    startingHooks: [{ id: 'h1', title: 'Hook 1' }],
    canonOverrides: [{ type: 'add_fact', target: 'Station', replacement: 'Destroyed' }],
    visibility: 'public',
    interactions: 500,
    likes: 20,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  });
  const s1Cast = Array.from({ length: 6 }, (_, idx) => new StoryCastMember({
    id: `cast_sql_1_${idx}`,
    storyId: s1.id,
    name: `Cast Member ${idx}`,
    roleTier: idx === 0 ? 'lead' : 'supporting',
    avatar: `https://cdn.example.com/cast_${idx}.png`,
    personality: `Secret biography ${idx}`,
    sortOrder: idx
  }));
  await storyRepository.saveStoryWithAssets(s1, s1Cast, []);

  const s2 = new Story({
    id: 'story_sql_2',
    originType: 'original',
    title: 'Beta Fantasy Realm',
    tagline: 'Dragons and forgotten citadels',
    worldPremise: 'An ancient guild guards the twilight gate.',
    genreTags: ['Fantasy', 'Adventure'],
    arcs: [],
    startingHooks: [{ id: 'h2a', title: 'Hook A' }, { id: 'h2b', title: 'Hook B' }, { id: 'h2c', title: 'Hook C' }],
    canonOverrides: [],
    visibility: 'public',
    interactions: 250,
    likes: 90,
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z'
  });
  await storyRepository.saveStoryWithAssets(s2, [], []);

  const s3 = new Story({
    id: 'story_sql_3',
    originType: 'original',
    title: 'Gamma Slice of Life',
    tagline: 'Coffee shop mornings',
    worldPremise: 'Quiet neighborhood tales.',
    genreTags: ['Cozy'],
    visibility: 'public',
    interactions: 100,
    likes: 50,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z'
  });
  await storyRepository.saveStoryWithAssets(s3, [], []);

  // Corrupt JSON columns on s3 to verify json_valid / json_type guards do not throw
  await db.prepare(`
    UPDATE stories
    SET genre_tags_json = '{not-valid-json',
        arcs_json = '{"not":"an-array"}',
        starting_hooks_json = 'broken',
        canon_overrides_json = '123'
    WHERE id = ?
  `).run(s3.id);

  // Summary projection & cast preview window (max 4 previews + accurate castCount)
  const [summary1] = await storyRepository.findAllFiltered({ q: 'syndicate secrets' });
  assert.ok(summary1);
  assert.equal(summary1.id, s1.id);
  assert.equal(summary1.castCount, 6);
  assert.equal(summary1.arcCount, 2);
  assert.equal(summary1.hookCount, 1);
  assert.equal(summary1.canonOverridesCount, 1);
  assert.equal(summary1.cast.length, 4);
  assert.deepEqual(summary1.cast.map(c => c.sortOrder), [0, 1, 2, 3]);
  assert.equal('worldPremise' in summary1, false);
  assert.equal('worldRules' in summary1, false);
  assert.equal('arcs' in summary1, false);
  assert.equal('eventDeck' in summary1, false);
  assert.equal('startingHooks' in summary1, false);
  assert.equal('canonOverrides' in summary1, false);
  assert.equal('personality' in summary1.cast[0], false);
  assert.equal(summary1.cast[0].name, 'Cast Member 0');
  assert.equal(summary1.cast[0].roleTier, 'lead');

  // Search across tagline, world_premise, and genre_tags_json
  assert.deepEqual((await storyRepository.findAllFiltered({ q: 'orbital intrigue' })).map(s => s.id), [s1.id]);
  assert.deepEqual((await storyRepository.findAllFiltered({ q: 'twilight gate' })).map(s => s.id), [s2.id]);
  assert.deepEqual((await storyRepository.findAllFiltered({ q: 'noir_mystery' })).map(s => s.id), [s1.id]);

  // Wildcard escaping: %, _, and \ must match literally, not as SQL wildcards
  assert.deepEqual((await storyRepository.findAllFiltered({ q: '100%' })).map(s => s.id), [s1.id]);
  assert.deepEqual((await storyRepository.findAllFiltered({ q: 'real_world\\chronicle' })).map(s => s.id), [s1.id]);
  assert.equal((await storyRepository.findAllFiltered({ q: 'Beta%Realm' })).length, 0);
  assert.equal((await storyRepository.findAllFiltered({ q: 'Beta_Fantasy' })).length, 0);

  // Malformed JSON row falls back cleanly to ['Roleplay'] and 0 counts
  const [summary3] = await storyRepository.findAllFiltered({ q: 'Coffee shop mornings' });
  assert.ok(summary3);
  assert.equal(summary3.id, s3.id);
  assert.deepEqual(summary3.genreTags, ['Roleplay']);
  assert.equal(summary3.arcCount, 0);
  assert.equal(summary3.hookCount, 0);
  assert.equal(summary3.canonOverridesCount, 0);
  assert.equal(summary3.castCount, 0);
  assert.deepEqual(summary3.cast, []);

  // Sorting & pagination (scoped to our three stories via common creator '@you' and origin/interactions)
  const byLikes = (await storyRepository.findAllFiltered({ sort: 'likes', limit: 2, offset: 0 }))
    .filter(s => s.id.startsWith('story_sql_'));
  assert.equal(byLikes[0].id, s2.id);

  const page1 = await storyRepository.findAllFiltered({ origin: 'original', sort: 'likes', limit: 1, offset: 0 });
  const page2 = await storyRepository.findAllFiltered({ origin: 'original', sort: 'likes', limit: 1, offset: 1 });
  assert.equal(page1.length, 1);
  assert.equal(page2.length, 1);
  assert.equal(page1[0].id, s2.id);
  assert.equal(page2[0].id, s3.id);

  // Invalid limit/offset clamping falls back safely to defaults (200 / 0)
  const clamped = await storyRepository.findAllFiltered({ origin: 'original', limit: -10, offset: -5 });
  assert.ok(clamped.some(s => s.id === s2.id));
  assert.ok(clamped.some(s => s.id === s3.id));
});
