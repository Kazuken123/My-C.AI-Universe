import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

if (process.env.NODE_ENV !== 'test' || !process.env.DATA_DIR || !process.env.DOTENV_CONFIG_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || process.env.GEMINI_API_KEY?.trim()) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials and SQLite files.');
}

process.env.GEMINI_BASE_URL = '';
const externalFetchAttempts = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
    externalFetchAttempts.push(url.origin);
    throw new Error(`Unexpected external fetch to ${url.origin}`);
  }
  return originalFetch(input, init);
};
after(() => {
  globalThis.fetch = originalFetch;
  assert.deepEqual(externalFetchAttempts, []);
});

const { ApplicationServer } = await import('../backend/app.js');
const { config } = await import('../backend/config/index.js');
const { DatabaseConnection } = await import('../backend/db/database.js');
const { runSchemaMigrations } = await import('../backend/db/migration-runner.js');

const fixtureTime = '2026-01-01T00:00:00.000Z';
const fixtureStats = {
  characters: 1,
  chat_sessions: 2,
  chat_messages: 3,
  message_variants: 4,
  user_personas: 5,
  character_memories: 6
};

async function seedFixtures(db) {
  const fixtures = [
    ['characters', 'id, name, system_prompt, created_at, updated_at', () => [
      'character', 'Fixture character', 'Fixture prompt', fixtureTime, fixtureTime
    ]],
    ['chat_sessions', 'id, character_id, title, created_at, updated_at', i => [
      `session-${i}`, 'character', 'Fixture session', fixtureTime, fixtureTime
    ]],
    ['chat_messages', 'id, session_id, role, content, position, created_at', i => [
      `message-${i}`, 'session-0', 'model', 'Fixture message', i, fixtureTime
    ]],
    ['message_variants', 'id, message_id, variant_index, text, created_at', i => [
      `variant-${i}`, 'message-0', i, 'Fixture variant', fixtureTime
    ]],
    ['user_personas', 'id, name, created_at, updated_at', i => [
      `persona-${i}`, 'Fixture persona', fixtureTime, fixtureTime
    ]],
    ['character_memories', 'id, character_id, session_id, content, created_at', i => [
      `memory-${i}`, 'character', 'session-0', 'Fixture memory', fixtureTime
    ]]
  ];
  for (const [table, columns, row] of fixtures) {
    const placeholders = row(0).map(() => '?').join(', ');
    const statement = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${placeholders})`);
    for (let i = 0; i < fixtureStats[table]; i += 1) await statement.run(...row(i));
  }
}

async function setup(t, { empty = false, missingTable, appOptions = { healthCacheMs: 0 } } = {}) {
  const directory = mkdtempSync(path.join(process.env.DATA_DIR, 'p2-health-'));
  const dbPath = path.join(directory, 'readiness.sqlite');
  const connection = new DatabaseConnection({
    env: { SQLITE_PATH: dbPath },
    defaultSqlitePath: dbPath,
    runSchemaMigrations: empty ? async () => {} : raw => runSchemaMigrations(raw, { skipContentMigrations: true }),
    seedInitialCharactersIfEmpty: async () => {}
  });
  t.mock.method(DatabaseConnection, 'getInstance', () => connection);
  let app;
  t.after(async () => {
    try {
      app?.httpServer?.closeAllConnections();
      await app?.stop();
    } finally {
      connection.close();
    }
  });

  await connection.ensureReady();
  const db = connection.connect();
  if (missingTable) await db.exec(`DROP TABLE ${missingTable}`);
  else if (!empty) await seedFixtures(db);

  const raw = db.client;
  const queries = [];
  const faults = { table: null, hold: null };
  const execute = raw.execute.bind(raw);
  t.mock.method(raw, 'execute', async statement => {
    const sql = typeof statement === 'string' ? statement : statement.sql;
    queries.push(sql);
    const table = /^SELECT COUNT\(\*\) AS count FROM (\w+)$/i.exec(sql)?.[1];
    if (table && table === faults.table) throw new Error(`SQLITE_IOERR: ${table} at ${dbPath}`);
    if (table && faults.hold) await faults.hold;
    return execute(statement);
  });
  for (const method of ['executeMultiple', 'batch', 'transaction']) {
    const operation = raw[method].bind(raw);
    t.mock.method(raw, method, (...args) => {
      queries.push(method);
      return operation(...args);
    });
  }

  app = new ApplicationServer({ staticWebDir: null, ...appOptions });
  const server = app.app.listen(0, '127.0.0.1');
  app.httpServer = server;
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const probe = async route => {
    const response = await fetch(`${origin}${route}`, {
      redirect: 'manual', signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.headers.get('location'), null);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  return { db, probes: { live: () => probe('/healthz'), ready: () => probe('/api/health') }, queries, faults };
}

function assertIsoTimestamp(value) {
  assert.equal(typeof value, 'string');
  assert.equal(new Date(value).toISOString(), value);
}

async function assertLiveness({ probes, queries }) {
  const before = queries.length;
  const { status, body, headers } = await probes.live();
  assert.equal(status, 200);
  assert.ok(headers.get('x-request-id'));
  assert.ok(Number.isInteger(body.uptimeSeconds) && body.uptimeSeconds >= 0);
  assertIsoTimestamp(body.timestamp);
  assert.deepEqual(body, {
    status: 'ok', service: 'my-cai-universe', uptimeSeconds: body.uptimeSeconds, timestamp: body.timestamp
  });
  assert.deepEqual(queries.slice(before), [], '/healthz must perform zero database operations');
}

function assertReady({ status, body }, stats = fixtureStats) {
  assert.equal(status, 200);
  assertIsoTimestamp(body.timestamp);
  assert.deepEqual(body, {
    status: 'healthy',
    architecture: 'OOP (Models, Repositories, Services, Controllers, Providers)',
    timestamp: body.timestamp,
    database: 'sqlite',
    ai_provider: config.AI_PROVIDER,
    gemini_model: config.GEMINI_MODEL,
    gemini_available: false,
    gemini_relay: false,
    stats
  });
}

function assertNotReady({ status, body }) {
  assert.equal(status, 500, `Expected a failed readiness probe, got ${status} ${JSON.stringify(body)}`);
  assert.deepEqual(body, { error: { message: 'Internal server error', code: 500 } });
}

test('liveness is HTTP-only and readiness returns six exact SQLite counts without calling providers', async t => {
  const fixture = await setup(t);
  await assertLiveness(fixture);
  assertReady(await fixture.probes.ready());
  assert.deepEqual(externalFetchAttempts, []);
});

test('readiness rejects a connected SQLite database with no application schema', async t => {
  const fixture = await setup(t, { empty: true });
  assert.equal((await fixture.db.prepare('SELECT 1 AS value').get()).value, 1);
  assertNotReady(await fixture.probes.ready());
  await assertLiveness(fixture);
  assert.equal((await fixture.db.prepare('SELECT COUNT(*) AS count FROM sqlite_schema').get()).count, 0);
});

for (const table of ['chat_messages', 'message_variants']) {
  test(`readiness rejects a partial SQLite schema missing ${table}`, async t => {
    const fixture = await setup(t, { missingTable: table });
    const { db, probes } = fixture;
    const { rows } = await db.execute("SELECT name FROM sqlite_schema WHERE type = 'table'");
    const tables = rows.map(row => row.name);
    assert.ok(tables.includes('characters') && tables.includes('chat_sessions'));
    assert.ok(!tables.includes(table));
    await assertLiveness(fixture);
    assertNotReady(await probes.ready());
  });
}

for (const table of ['characters', 'chat_messages', 'message_variants']) {
  test(`uncached readiness fails and recovers after a temporary ${table} read error`, async t => {
    const fixture = await setup(t);
    const { faults, probes } = fixture;
    assertReady(await probes.ready());
    faults.table = table;
    await assertLiveness(fixture);
    assertNotReady(await probes.ready());
    faults.table = null;
    assertReady(await probes.ready());
  });
}

async function addCharacter(db) {
  await db.prepare('INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run('character-2', 'Second fixture character', 'Fixture prompt', fixtureTime, fixtureTime);
}

function assertCountQueries(queries, start = 0) {
  const expected = Object.keys(fixtureStats).map(table => `SELECT COUNT(*) AS count FROM ${table}`);
  assert.deepEqual(queries.slice(start).sort(), expected.sort());
}

test('concurrent reads coalesce and the default cache refreshes at 5000 ms', async t => {
  let clock = 10000;
  let clockReads = 0;
  const bothRequestsEntered = Promise.withResolvers();
  const now = () => {
    clockReads += 1;
    if (clockReads === 2) bothRequestsEntered.resolve();
    return clock;
  };
  const { db, probes, queries, faults } = await setup(t, { appOptions: { now } });
  const gate = Promise.withResolvers();
  faults.hold = gate.promise;
  const concurrent = Promise.all([probes.ready(), probes.ready()]);
  try {
    await Promise.race([
      bothRequestsEntered.promise,
      concurrent.then(() => assert.fail('Readiness responded before the blocked counts completed'))
    ]);
  } finally {
    gate.resolve();
    faults.hold = null;
  }
  const [initial, joined] = await concurrent;
  assertReady(initial);
  assertReady(joined);
  assert.deepEqual(joined.body, initial.body);
  assertCountQueries(queries);

  await addCharacter(db);
  const beforeCacheHit = queries.length;
  clock += 4999;
  const cached = await probes.ready();
  assertReady(cached);
  assert.deepEqual(cached.body, initial.body);
  assert.deepEqual(queries.slice(beforeCacheHit), []);

  clock += 1;
  assertReady(await probes.ready(), { ...fixtureStats, characters: 2 });
  assertCountQueries(queries, beforeCacheHit);
});

test('a failed probe after TTL expiry discards the old green result and allows immediate recovery', async t => {
  let clock = 10000;
  const fixture = await setup(t, { appOptions: { now: () => clock } });
  const { db, probes, queries, faults } = fixture;
  assertReady(await probes.ready());
  await addCharacter(db);

  clock += 5000;
  faults.table = 'characters';
  const beforeExpiryProbe = queries.length;
  assertNotReady(await probes.ready());
  assertCountQueries(queries, beforeExpiryProbe);
  await assertLiveness(fixture);

  // A backwards wall-clock adjustment must not revive a payload already found expired.
  clock -= 1;
  const beforeSecondFailure = queries.length;
  assertNotReady(await probes.ready());
  assertCountQueries(queries, beforeSecondFailure);

  faults.table = null;
  const beforeRecovery = queries.length;
  assertReady(await probes.ready(), { ...fixtureStats, characters: 2 });
  assertCountQueries(queries, beforeRecovery);
});

test('default monotonic cache clock expires readiness even when wall-clock Date.now steps backwards before expiry', async t => {
  const fixture = await setup(t, { appOptions: { healthCacheMs: 40 } });
  const { faults, probes, queries } = fixture;
  assertReady(await probes.ready());

  const originalDateNow = Date.now;
  let wallShiftMs = 0;
  t.mock.method(Date, 'now', () => originalDateNow() - wallShiftMs);

  // Step wall-clock backwards by 60 s BEFORE any request observes cache expiry.
  wallShiftMs = 60_000;
  await new Promise(resolve => setTimeout(resolve, 65));

  faults.table = 'characters';
  const beforeExpiredProbe = queries.length;
  assertNotReady(await probes.ready());
  assertCountQueries(queries, beforeExpiredProbe);
  await assertLiveness(fixture);

  faults.table = null;
  assertReady(await probes.ready());
});
