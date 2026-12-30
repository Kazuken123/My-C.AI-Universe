import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (
  process.env.NODE_ENV !== 'test' ||
  !process.env.DOTENV_CONFIG_PATH ||
  process.env.TURSO_DATABASE_URL?.trim()
) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

const {
  DatabaseConnection,
  LibsqlConnectionWrapper,
  LibsqlStatementWrapper
} = await import('../backend/db/database.js');
const { runSchemaMigrations } = await import('../backend/db/migration-runner.js');
const { applyStoryMediaAssetsMigration } = await import('../backend/db/migrations/20261204-story-media-assets.js');
const { seedInitialCharactersIfEmpty } = await import('../backend/db/seed.js');
const { CharacterRepository } = await import('../backend/repositories/CharacterRepository.js');

const OSHI_FILES = ['cover.webp', 'ruby.webp', 'kana.webp', 'memcho.webp', 'aqua.webp'];

function makeTempDir(t, prefix = 'cai-db-persist-') {
  const baseDir = process.env.DATA_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(baseDir, prefix));
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  });
  return dir;
}

function makeTempClient(t, name = 'test.sqlite') {
  const dir = makeTempDir(t);
  const dbPath = path.join(dir, name);
  const client = createClient({ url: `file:${dbPath}` });
  t.after(() => {
    try { client.close(); } catch {}
  });
  return { client, dir, dbPath };
}

function makeTransientError(kind) {
  if (kind === 'fetch') return new TypeError('fetch failed');
  const err = new Error(`socket failure: ${kind}`);
  err.code = kind;
  return err;
}

function populateAssetFiles(dir, { omit = [], empty = [] } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of OSHI_FILES) {
    if (omit.includes(file)) continue;
    const content = empty.includes(file) ? Buffer.alloc(0) : Buffer.from(`RIFF-fake-webp-${file}`);
    fs.writeFileSync(path.join(dir, file), content);
  }
}

async function setupMediaAssetsSchema(client) {
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      filename TEXT UNIQUE NOT NULL,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

for (const operation of ['incrementInteractions', 'toggleLikeAtomic']) {
  test(`${operation} runs once when the database response is lost after commit`, async (t) => {
    const repository = new CharacterRepository();
    const { client } = makeTempClient(t);
    await client.executeMultiple(`
      CREATE TABLE characters (id TEXT PRIMARY KEY, interactions INTEGER, likes INTEGER, is_liked INTEGER, updated_at TEXT);
      INSERT INTO characters VALUES ('fixture', 0, 0, 0, 'before');
    `);
    const error = makeTransientError('ECONNRESET');
    let writes = 0;
    const conn = new LibsqlConnectionWrapper({
      async execute(statement) {
        const result = await client.execute(statement);
        if (/^\s*UPDATE\b/i.test(statement.sql) && ++writes === 1) throw error;
        return result;
      }
    }, null, { retryDelayMs: 0 });
    const update = operation === 'incrementInteractions'
      ? repository.incrementInteractions('fixture', 'after', conn)
      : repository.toggleLikeAtomic('fixture', conn);
    const outcome = await update.then(() => null, reason => reason);
    const [row] = (await client.execute('SELECT interactions, likes, is_liked FROM characters')).rows;
    assert.equal(writes, 1, `${operation} sent more than one update`);
    assert.equal(outcome, error, 'Caller must see that the outcome could not be confirmed');
    assert.deepEqual(
      { ...row },
      operation === 'incrementInteractions'
        ? { interactions: 1, likes: 0, is_liked: 0 }
        : { interactions: 0, likes: 1, is_liked: 1 }
    );

    const healthy = new LibsqlConnectionWrapper(client);
    if (operation === 'incrementInteractions') {
      assert.equal(await repository.incrementInteractions('fixture', 'next', healthy), true);
      assert.equal(await repository.incrementInteractions('missing', 'next', healthy), false);
    } else {
      assert.deepEqual(await repository.toggleLikeAtomic('fixture', healthy), { likes: 0, isLiked: false });
      assert.equal(await repository.toggleLikeAtomic('missing', healthy), null);
    }
  });
}

test('standalone SELECTs recover from transient network errors', async () => {
  const scenarios = [
    {
      name: 'all',
      errKind: 'fetch',
      failTimes: 1,
      invoke: (conn) => conn.prepare('SELECT 1 AS n').all(),
      verify: (res) => assert.deepEqual(res, [{ n: 1 }])
    },
    {
      name: 'get',
      errKind: 'ECONNRESET',
      failTimes: 2,
      invoke: (conn) => conn.prepare('SELECT 1 AS n').get(),
      verify: (res) => assert.deepEqual(res, { n: 1 })
    },
    {
      name: 'execute',
      errKind: 'fetch',
      failTimes: 1,
      invoke: (conn) => conn.execute({ sql: 'SELECT ? AS n;', args: [1] }),
      verify: (res) => assert.deepEqual(res, { rows: [{ n: 1 }], rowsAffected: 1, lastInsertRowid: 42 })
    }
  ];

  for (const scenario of scenarios) {
    let attempts = 0;
    const mockClient = {
      async execute() {
        attempts += 1;
        if (attempts <= scenario.failTimes) {
          throw makeTransientError(scenario.errKind);
        }
        return { rows: [{ n: 1 }], rowsAffected: 1, lastInsertRowid: 42 };
      },
      async executeMultiple() {
        attempts += 1;
        if (attempts <= scenario.failTimes) {
          throw makeTransientError(scenario.errKind);
        }
        return { ok: true };
      }
    };

    const conn = new LibsqlConnectionWrapper(mockClient, null, { retryDelayMs: 0, maxRetries: 2 });
    const result = await scenario.invoke(conn);
    scenario.verify(result);
    assert.equal(attempts, scenario.failTimes + 1, `Expected ${scenario.name} to recover after retries`);
  }

  // Also verify non-zero retryDelayMs works on direct LibsqlStatementWrapper
  let directAttempts = 0;
  const stmt = new LibsqlStatementWrapper(
    {
      async execute() {
        directAttempts += 1;
        if (directAttempts === 1) throw makeTransientError('ETIMEDOUT');
        return { rows: [], rowsAffected: 3, lastInsertRowid: 7 };
      }
    },
    'SELECT 1',
    null,
    { retryDelayMs: 1, maxRetries: 2 }
  );
  assert.deepEqual(await stmt.all(), []);
  assert.equal(directAttempts, 2);
});

test('only standalone reads retry network errors and all operations surface other errors immediately', async () => {
  const operations = [
    { name: 'all', retries: true, invoke: (conn) => conn.prepare('SELECT 1').all() },
    { name: 'get', retries: true, invoke: (conn) => conn.prepare('SELECT 1').get() },
    { name: 'execute read', retries: true, invoke: (conn) => conn.execute('SELECT 1') },
    { name: 'all with RETURNING', invoke: (conn) => conn.prepare('DELETE FROM t RETURNING id').all() },
    { name: 'get with a CTE write', invoke: (conn) => conn.prepare('WITH v(n) AS (SELECT 1) INSERT INTO t SELECT n FROM v RETURNING id').get() },
    { name: 'run', invoke: (conn) => conn.prepare('INSERT INTO t VALUES (1)').run() },
    { name: 'exec batch', invoke: (conn) => conn.exec('SELECT 1; DELETE FROM t;') },
    { name: 'execute', invoke: (conn) => conn.execute('UPDATE t SET x = 1') }
  ];

  for (const op of operations) {
    // Reads exhaust their retry budget. Writes and batches run once.
    let transientCalls = 0;
    const flakyClient = {
      async execute() {
        transientCalls += 1;
        throw makeTransientError('ECONNRESET');
      },
      async executeMultiple() {
        transientCalls += 1;
        throw makeTransientError('ETIMEDOUT');
      }
    };
    const flakyConn = new LibsqlConnectionWrapper(flakyClient, null, { retryDelayMs: 0, maxRetries: 2 });
    await assert.rejects(() => op.invoke(flakyConn), /socket failure/);
    assert.equal(transientCalls, op.retries ? 3 : 1, `Unexpected attempt count for ${op.name}`);

    // 2. Non-network error passes through immediately with 0 retries
    let nonNetworkCalls = 0;
    const constraintClient = {
      async execute() {
        nonNetworkCalls += 1;
        const err = new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed');
        err.code = 'SQLITE_CONSTRAINT';
        throw err;
      },
      async executeMultiple() {
        nonNetworkCalls += 1;
        const err = new Error('SQLITE_ERROR: syntax error');
        err.code = 'SQLITE_ERROR';
        throw err;
      }
    };
    const constraintConn = new LibsqlConnectionWrapper(constraintClient, null, { retryDelayMs: 0, maxRetries: 2 });
    await assert.rejects(() => op.invoke(constraintConn), /SQLITE_/);
    assert.equal(nonNetworkCalls, 1, `Expected ${op.name} not to retry non-network errors`);
  }
});

test('DatabaseConnection.runTransaction skips per-statement retries and rolls back cleanly on network errors', async () => {
  const txOps = [
    { name: 'all', run: (tx) => tx.prepare('SELECT 1').all() },
    { name: 'get', run: (tx) => tx.prepare('SELECT 1').get() },
    { name: 'run', run: (tx) => tx.prepare('INSERT INTO t VALUES (1)').run() },
    { name: 'exec', run: (tx) => tx.exec('INSERT INTO t VALUES (1);') },
    { name: 'execute', run: (tx) => tx.execute('INSERT INTO t VALUES (1)') }
  ];

  for (const op of txOps) {
    let calls = 0;
    let committed = false;
    let rolledBack = false;
    const mockRawClient = {
      async transaction() {
        return {
          async execute() {
            calls += 1;
            throw makeTransientError('ECONNRESET');
          },
          async executeMultiple() {
            calls += 1;
            throw makeTransientError('fetch');
          },
          async commit() {
            committed = true;
          },
          async rollback() {
            rolledBack = true;
          }
        };
      },
      close() {}
    };

    const dbConn = new DatabaseConnection({
      env: { TURSO_DATABASE_URL: 'libsql://tx-test.turso.io', TURSO_AUTH_TOKEN: 'tok' },
      createClient: () => mockRawClient,
      retryDelayMs: 0,
      maxRetries: 2,
      runSchemaMigrations: async () => {},
      seedInitialCharactersIfEmpty: async () => ({ seeded: 0 })
    });

    await assert.rejects(() => dbConn.runTransaction((tx) => op.run(tx)));
    assert.equal(calls, 1, `Expected transaction ${op.name} to bypass retries`);
    assert.equal(committed, false);
    assert.equal(rolledBack, true);
    dbConn.close();
  }
});

test('DatabaseConnection.connect passes Turso credentials and handles SQLite fallback paths and default copy', (t) => {
  const dir = makeTempDir(t, 'cai-db-connect-');

  // 1. Turso Cloud with URL and auth token
  const tursoCalls = [];
  const tursoConn = new DatabaseConnection({
    env: {
      TURSO_DATABASE_URL: '  libsql://universe-prod.turso.io  ',
      TURSO_AUTH_TOKEN: '  secret-token-123  '
    },
    createClient: (cfg) => {
      tursoCalls.push(cfg);
      return { close() {} };
    }
  });
  tursoConn.connect();
  assert.equal(tursoConn.isTurso, true);
  assert.equal(tursoConn.engineName, 'Turso Cloud libSQL (libsql://universe-prod.turso.io)');
  assert.deepEqual(tursoCalls, [{ url: 'libsql://universe-prod.turso.io', authToken: 'secret-token-123' }]);
  tursoConn.close();

  // 2. Turso Cloud with blank token passes undefined
  const blankTokenCalls = [];
  const tursoNoTok = new DatabaseConnection({
    env: { TURSO_DATABASE_URL: 'libsql://no-token.turso.io', TURSO_AUTH_TOKEN: '   ' },
    createClient: (cfg) => {
      blankTokenCalls.push(cfg);
      return { close() {} };
    }
  });
  tursoNoTok.connect();
  assert.deepEqual(blankTokenCalls, [{ url: 'libsql://no-token.turso.io', authToken: undefined }]);
  tursoNoTok.close();

  // 3. DATA_DIR fallback creates missing directory and copies defaultSqlitePath
  const defaultSeedFile = path.join(dir, 'default-universe.sqlite');
  fs.writeFileSync(defaultSeedFile, 'DEFAULT-SQLITE-BYTES');
  const dataDir = path.join(dir, 'nested-data-dir');
  const dataDirCalls = [];
  const dataDirConn = new DatabaseConnection({
    env: { DATA_DIR: dataDir },
    defaultSqlitePath: defaultSeedFile,
    varDataDir: path.join(dir, 'missing-var-data'),
    createClient: (cfg) => {
      dataDirCalls.push(cfg);
      return { close() {} };
    }
  });
  dataDirConn.connect();
  const expectedDataDb = path.join(dataDir, 'universe.sqlite');
  assert.equal(dataDirConn.isTurso, false);
  assert.equal(dataDirConn.dbPath, expectedDataDb);
  assert.equal(fs.readFileSync(expectedDataDb, 'utf8'), 'DEFAULT-SQLITE-BYTES');
  assert.deepEqual(dataDirCalls, [{ url: `file:${path.resolve(expectedDataDb)}` }]);
  dataDirConn.close();

  // 4. varDataDir fallback when SQLITE_PATH and DATA_DIR are unset
  const varDataDir = path.join(dir, 'var-data');
  fs.mkdirSync(varDataDir, { recursive: true });
  const varDataCalls = [];
  const varDataConn = new DatabaseConnection({
    env: {},
    defaultSqlitePath: defaultSeedFile,
    varDataDir,
    createClient: (cfg) => {
      varDataCalls.push(cfg);
      return { close() {} };
    }
  });
  varDataConn.connect();
  const expectedVarDb = path.join(varDataDir, 'universe.sqlite');
  assert.equal(varDataConn.dbPath, expectedVarDb);
  assert.equal(fs.readFileSync(expectedVarDb, 'utf8'), 'DEFAULT-SQLITE-BYTES');
  assert.deepEqual(varDataCalls, [{ url: `file:${path.resolve(expectedVarDb)}` }]);
  varDataConn.close();

  // 5. defaultSqlitePath fallback when no env or varDataDir applies
  const defaultFallbackCalls = [];
  const defaultFallbackConn = new DatabaseConnection({
    env: {},
    defaultSqlitePath: defaultSeedFile,
    varDataDir: path.join(dir, 'does-not-exist'),
    createClient: (cfg) => {
      defaultFallbackCalls.push(cfg);
      return { close() {} };
    }
  });
  defaultFallbackConn.connect();
  assert.equal(defaultFallbackConn.dbPath, defaultSeedFile);
  assert.deepEqual(defaultFallbackCalls, [{ url: `file:${path.resolve(defaultSeedFile)}` }]);
  defaultFallbackConn.close();

  // 6. SQLITE_PATH takes precedence and tolerates copyFileSync failure gracefully
  const unreadableSourceDir = path.join(dir, 'dir-as-default-db');
  fs.mkdirSync(unreadableSourceDir, { recursive: true });
  const explicitPath = path.join(dir, 'explicit', 'custom.sqlite');
  const explicitCalls = [];
  const explicitConn = new DatabaseConnection({
    env: { SQLITE_PATH: explicitPath, DATA_DIR: dataDir },
    defaultSqlitePath: unreadableSourceDir,
    varDataDir,
    createClient: (cfg) => {
      explicitCalls.push(cfg);
      return { close() {} };
    }
  });
  explicitConn.connect();
  assert.equal(explicitConn.dbPath, explicitPath);
  assert.deepEqual(explicitCalls, [{ url: `file:${path.resolve(explicitPath)}` }]);
  explicitConn.close();
});

test('runSchemaMigrations continues cleanly when PRAGMA foreign_keys throws on a simulated remote client', async (t) => {
  const { client } = makeTempClient(t, 'remote-pragma.sqlite');
  let pragmaAttempted = false;

  const simulatedRemoteClient = {
    async execute(stmt) {
      const sql = typeof stmt === 'string' ? stmt : stmt?.sql || '';
      if (/PRAGMA\s+foreign_keys/i.test(sql)) {
        pragmaAttempted = true;
        throw new Error('PRAGMA foreign_keys is not supported on remote libSQL');
      }
      return await client.execute(stmt);
    },
    async executeMultiple(sql) {
      return await client.executeMultiple(sql);
    },
    async transaction(mode) {
      return await client.transaction(mode);
    }
  };

  await runSchemaMigrations(simulatedRemoteClient, { skipContentMigrations: true });
  assert.equal(pragmaAttempted, true);

  const applied = (await client.execute('SELECT name FROM schema_migrations')).rows.map((r) => r.name);
  assert.ok(applied.includes('20261028-turn-state'));
  assert.ok(applied.includes('20261204-runtime-settings'));
});

test('applyStoryMediaAssetsMigration preserves SQL rows when assetsDir is missing, empty, has 0-byte file, or R2 upload fails', async (t) => {
  const { client, dir } = makeTempClient(t, 'r2-failure-branches.sqlite');
  await setupMediaAssetsSchema(client);

  // Seed all 5 SQL rows first via SQL fallback (R2 unconfigured)
  const validAssetsDir = path.join(dir, 'valid-assets');
  populateAssetFiles(validAssetsDir);
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: validAssetsDir,
    r2: { isConfigured: () => false }
  });

  const initialCount = Number(
    (await client.execute("SELECT COUNT(*) AS count FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'")).rows[0].count
  );
  assert.equal(initialCount, 5);

  const assertPreserved = async (label) => {
    const count = Number(
      (await client.execute("SELECT COUNT(*) AS count FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'")).rows[0].count
    );
    assert.equal(count, 5, `${label}: expected all 5 media_assets rows preserved`);
    const marker = (
      await client.execute("SELECT name FROM schema_migrations WHERE name = '20261204-story-media-r2'")
    ).rows;
    assert.equal(marker.length, 0, `${label}: expected 20261204-story-media-r2 unmarked`);
  };

  // Case 1: missing assetsDir
  let uploads = 0;
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: path.join(dir, 'nonexistent-assets'),
    r2: {
      isConfigured: () => true,
      putObject: async () => {
        uploads += 1;
        return { success: true };
      }
    }
  });
  assert.equal(uploads, 0);
  await assertPreserved('missing assetsDir');

  // Case 2: empty assetsDir (no files)
  const emptyDir = path.join(dir, 'empty-assets');
  fs.mkdirSync(emptyDir, { recursive: true });
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: emptyDir,
    r2: {
      isConfigured: () => true,
      putObject: async () => {
        uploads += 1;
        return { success: true };
      }
    }
  });
  assert.equal(uploads, 0);
  await assertPreserved('empty assetsDir');

  // Case 3: one 0-byte asset file
  const zeroByteDir = path.join(dir, 'zero-byte-assets');
  populateAssetFiles(zeroByteDir, { empty: ['kana.webp'] });
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: zeroByteDir,
    r2: {
      isConfigured: () => true,
      putObject: async () => {
        uploads += 1;
        return { success: true };
      }
    }
  });
  assert.equal(uploads, 0);
  await assertPreserved('0-byte asset file');

  // Case 4: R2 upload returns { success: false } on 3rd file
  let failAt = 0;
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: validAssetsDir,
    r2: {
      isConfigured: () => true,
      putObject: async () => {
        failAt += 1;
        return { success: failAt !== 3 };
      }
    }
  });
  assert.equal(failAt, 3);
  await assertPreserved('R2 upload failure');
});

test('applyStoryMediaAssetsMigration uploads all 5 files, deletes SQL rows, and records marker atomically', async (t) => {
  const { client, dir } = makeTempClient(t, 'r2-atomic-success.sqlite');
  await setupMediaAssetsSchema(client);

  const validAssetsDir = path.join(dir, 'valid-assets');
  populateAssetFiles(validAssetsDir);
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: validAssetsDir,
    r2: { isConfigured: () => false }
  });
  // Insert an unrelated asset to verify DELETE only targets story/oshi-no-ko/%
  await client.execute({
    sql: `INSERT INTO media_assets (id, filename, mime_type, data_base64, size, created_at)
          VALUES ('other_1', 'avatars/custom.webp', 'image/webp', 'AAAA', 3, '2026-01-01T00:00:00.000Z')`,
    args: []
  });

  // First verify write transaction rollback if schema_migrations insert fails
  await client.execute(`
    CREATE TRIGGER fail_r2_marker BEFORE INSERT ON schema_migrations
    WHEN NEW.name = '20261204-story-media-r2'
    BEGIN SELECT RAISE(ABORT, 'Injected R2 marker failure'); END
  `);
  await assert.rejects(
    () =>
      applyStoryMediaAssetsMigration(client, {
        assetsDir: validAssetsDir,
        r2: { isConfigured: () => true, putObject: async () => ({ success: true }) }
      }),
    /Injected R2 marker failure/
  );
  assert.equal(
    Number((await client.execute("SELECT COUNT(*) AS count FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'")).rows[0].count),
    5,
    'DELETE must roll back when schema_migrations insert fails'
  );
  await client.execute('DROP TRIGGER fail_r2_marker');

  // Now run cleanly: all 5 files upload, SQL rows deleted, marker recorded
  const uploadedKeys = [];
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: validAssetsDir,
    r2: {
      isConfigured: () => true,
      putObject: async ({ key, mimeType, buffer }) => {
        assert.equal(mimeType, 'image/webp');
        assert.ok(buffer.length > 0);
        uploadedKeys.push(key);
        return { success: true };
      }
    }
  });

  assert.deepEqual(
    uploadedKeys,
    OSHI_FILES.map((file) => `story/oshi-no-ko/${file}`)
  );
  assert.equal(
    Number((await client.execute("SELECT COUNT(*) AS count FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'")).rows[0].count),
    0
  );
  assert.equal(
    Number((await client.execute("SELECT COUNT(*) AS count FROM media_assets WHERE filename = 'avatars/custom.webp'")).rows[0].count),
    1
  );
  assert.equal(
    (await client.execute("SELECT name FROM schema_migrations WHERE name = '20261204-story-media-r2'")).rows.length,
    1
  );

  // Idempotent second run does not re-upload
  let secondRunUploads = 0;
  await applyStoryMediaAssetsMigration(client, {
    assetsDir: validAssetsDir,
    r2: {
      isConfigured: () => true,
      putObject: async () => {
        secondRunUploads += 1;
        return { success: true };
      }
    }
  });
  assert.equal(secondRunUploads, 0);
});

test('applyStoryMediaAssetsMigration rolls back SQL fallback seeding on insert error', async (t) => {
  const { client, dir } = makeTempClient(t, 'sql-fallback-rollback.sqlite');
  await setupMediaAssetsSchema(client);

  const validAssetsDir = path.join(dir, 'valid-assets');
  populateAssetFiles(validAssetsDir);

  await client.execute(`
    CREATE TRIGGER fail_second_asset BEFORE INSERT ON media_assets
    WHEN NEW.filename = 'story/oshi-no-ko/ruby.webp'
    BEGIN SELECT RAISE(ABORT, 'Injected media_assets insert failure'); END
  `);

  await assert.rejects(
    () =>
      applyStoryMediaAssetsMigration(client, {
        assetsDir: validAssetsDir,
        r2: { isConfigured: () => false }
      }),
    /Injected media_assets insert failure/
  );

  assert.equal(Number((await client.execute('SELECT COUNT(*) AS count FROM media_assets')).rows[0].count), 0);
  assert.equal(
    (await client.execute("SELECT name FROM schema_migrations WHERE name = '20261204-story-media-assets'")).rows.length,
    0
  );
});

test('seedInitialCharactersIfEmpty rolls back completely on mid-loop UPDATE error and succeeds on retry', async (t) => {
  const { client } = makeTempClient(t, 'seed-rollback.sqlite');
  await runSchemaMigrations(client, { skipContentMigrations: true });

  // Abort on updating the 2nd seeded character (Kana Arima)
  await client.execute(`
    CREATE TRIGGER fail_mid_seed_update BEFORE UPDATE ON characters
    WHEN NEW.id = '1766394139616'
    BEGIN SELECT RAISE(ABORT, 'Injected mid-loop UPDATE failure'); END
  `);

  await assert.rejects(() => seedInitialCharactersIfEmpty(client), /Injected mid-loop UPDATE failure/);

  const countAfterFailure = Number((await client.execute('SELECT COUNT(*) AS count FROM characters')).rows[0].count);
  assert.equal(countAfterFailure, 0, 'Expected failed seed to roll back all inserted characters');

  const personasAfterFailure = Number((await client.execute('SELECT COUNT(*) AS count FROM user_personas')).rows[0].count);
  assert.equal(personasAfterFailure, 0, 'Expected failed seed to roll back inserted personas as well');

  // Drop trigger and retry: must seed all starter characters with compiled system prompts
  await client.execute('DROP TRIGGER fail_mid_seed_update');
  const result = await seedInitialCharactersIfEmpty(client);
  assert.ok(result.seeded > 0);

  const rows = (await client.execute('SELECT id, system_prompt FROM characters')).rows;
  assert.equal(rows.length, result.seeded);
  assert.ok(rows.every((r) => typeof r.system_prompt === 'string' && r.system_prompt.includes('You are ')));

  // Subsequent call is a clean no-op
  const second = await seedInitialCharactersIfEmpty(client);
  assert.equal(second.seeded, 0);
});
