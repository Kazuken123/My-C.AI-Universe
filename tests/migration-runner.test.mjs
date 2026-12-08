import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

function makeTempClient(t, name) {
  const baseDir = process.env.DATA_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(baseDir, 'cai-mig-runner-'));
  const dbPath = path.join(dir, name);
  const client = createClient({ url: `file:${dbPath}` });
  t.after(() => {
    try { client.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  });
  return client;
}

test('runSchemaMigrations applies schema + all migrations idempotently and fail-fast on error', async (t) => {
  const { runSchemaMigrations, SCHEMA_MIGRATION_VERSIONS } = await import('../backend/db/migration-runner.js');
  const client = makeTempClient(t, 'idempotent.sqlite');

  await runSchemaMigrations(client);
  const firstRun = (await client.execute('SELECT name, applied_at FROM schema_migrations ORDER BY name')).rows;
  assert.ok(firstRun.length >= 10);
  for (const version of SCHEMA_MIGRATION_VERSIONS) {
    assert.ok(
      firstRun.some((r) => r.name === version),
      `Expected schema_migrations to contain ${version}`
    );
  }

  // Idempotent second run must not fail or alter applied_at timestamps
  await runSchemaMigrations(client);
  const secondRun = (await client.execute('SELECT name, applied_at FROM schema_migrations ORDER BY name')).rows;
  assert.deepEqual(secondRun, firstRun);

  // Fail-fast guarantee: throwing migration rejects immediately without suppression
  const brokenClient = makeTempClient(t, 'failfast.sqlite');
  await assert.rejects(
    () => runSchemaMigrations(brokenClient, {
      migrations: [
        {
          name: '99999999-broken',
          apply: async () => {
            throw new Error('Injected migration failure');
          }
        }
      ]
    }),
    /Injected migration failure/
  );
});

test('20261026-legacy-columns upgrades stripped legacy tables and creates high-capacity indexes', async (t) => {
  const { applyLegacyColumnsMigration } = await import('../backend/db/migrations/20261026-legacy-columns.js');
  const client = makeTempClient(t, 'legacy-cols.sqlite');

  await client.executeMultiple(`
    CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, password_hash TEXT NOT NULL, display_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE characters (id TEXT PRIMARY KEY, name TEXT NOT NULL, system_prompt TEXT NOT NULL, interactions INTEGER DEFAULT 0, likes INTEGER DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE chat_sessions (id TEXT PRIMARY KEY, user_id TEXT, character_id TEXT, title TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);

  await applyLegacyColumnsMigration(client);

  const userCols = new Set((await client.execute('PRAGMA table_info(users)')).rows.map((r) => r.name));
  assert.ok(userCols.has('role'));

  const charCols = new Set((await client.execute('PRAGMA table_info(characters)')).rows.map((r) => r.name));
  for (const col of ['owner_user_id', 'initial_affinity', 'initial_relationship_stage', 'relationship_dynamic']) {
    assert.ok(charCols.has(col), `Expected characters.${col}`);
  }

  const sessCols = new Set((await client.execute('PRAGMA table_info(chat_sessions)')).rows.map((r) => r.name));
  for (const col of ['affinity', 'trust', 'strain', 'relationship_stage', 'relationship_mood']) {
    assert.ok(sessCols.has(col), `Expected chat_sessions.${col}`);
  }

  const indexes = new Set((await client.execute("SELECT name FROM sqlite_master WHERE type = 'index'")).rows.map((r) => r.name));
  assert.ok(indexes.has('idx_characters_created_at'));
  assert.ok(indexes.has('idx_characters_name'));
  assert.ok(indexes.has('idx_chat_sessions_user_updated'));
});

test('seedInitialCharactersIfEmpty seeds once with compiled system prompts and skips non-empty DBs', async (t) => {
  const { runSchemaMigrations } = await import('../backend/db/migration-runner.js');
  const { seedInitialCharactersIfEmpty } = await import('../backend/db/seed.js');
  const client = makeTempClient(t, 'seed.sqlite');

  await runSchemaMigrations(client);
  const firstSeed = await seedInitialCharactersIfEmpty(client);
  assert.ok(firstSeed.seeded > 0);

  const seededRows = (await client.execute('SELECT id, system_prompt FROM characters')).rows;
  assert.equal(seededRows.length, firstSeed.seeded);
  assert.ok(seededRows.every((r) => typeof r.system_prompt === 'string' && r.system_prompt.includes('You are ')));

  const secondSeed = await seedInitialCharactersIfEmpty(client);
  assert.equal(secondSeed.seeded, 0);
});

test('migrate-to-turso MIGRATION_TABLES includes runtime_settings and story_cast.expressions_json', async () => {
  const { MIGRATION_TABLES } = await import('../scripts/migrate-to-turso.js');
  const storyCast = MIGRATION_TABLES.find((t) => t.name === 'story_cast');
  assert.ok(storyCast?.cols.includes('expressions_json'));
  const runtimeSettings = MIGRATION_TABLES.find((t) => t.name === 'runtime_settings');
  assert.ok(runtimeSettings);
  assert.equal(runtimeSettings.pk, 'key');
  assert.deepEqual(runtimeSettings.cols, ['key', 'value_json', 'updated_at']);
});
