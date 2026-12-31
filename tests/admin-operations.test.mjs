import assert from 'node:assert/strict';
import { once } from 'node:events';
import { UniverseClient } from '../shared/client/universe-client.js';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Use node scripts/run-tests.js tests/admin-operations.test.mjs with isolated SQLite');
}

process.env.GLM_WEBHOOK_SECRET = 'fixture-webhook-secret';
process.env.GEMINI_API_KEY = 'fixture-generation-key';
process.env.AI_STAGE_DIRECTOR_JSON_MODEL = 'fixture-model';
process.env.ARIZE_OTLP_ENDPOINT = 'https://name:fixture-pass@trace.example/xyz?key=fixture-value';
const { createApp } = await import('../backend/app.js');
const { getDatabase } = await import('../backend/db/database.js');
const { logger } = await import('../backend/core/logger.js');
const { adminController } = await import('../backend/controllers/admin.controller.js');

const app = createApp();
const server = app.start(0);
try {
  if (!server.listening) await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const auth = await fetch(baseUrl + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ops_tester', displayName: 'Ops Tester', password: 'isolated-password' })
  }).then(res => res.json());
  const client = new UniverseClient({ baseUrl, getToken: () => auth.token });
  const id = auth.user.id;
  const endpoints = [
    ['GET', 'operations'], ['POST', 'probes'], ['GET', 'logs'], ['DELETE', 'logs'],
    ['GET', 'stories'], ['PUT', 'stories/s/visibility'], ['DELETE', 'stories/s'],
    ['GET', 'memories/quarantined'], ['PUT', 'memories/m/visibility'], ['DELETE', 'memories/m'],
    ['DELETE', 'runtime-settings/colab_glm_endpoint'], ['POST', 'maintenance/purge-resets'],
    ['POST', 'maintenance/expire-lab-trials']
  ];
  for (const [method, path] of endpoints) {
    const url = baseUrl + '/api/admin/' + path;
    for (const [expected, headers] of [[401, {}], [403, { Authorization: 'Bearer ' + auth.token }]]) {
      const res = await fetch(url, { method, headers });
      assert.equal(res.status, expected, method + ' ' + path);
      await res.text();
    }
  }
  const res = { status(code) { this.code = code; return this; }, json() {} };
  await adminController.purgeResets({ user: { role: 'admin' } }, res);
  assert.equal(res.code, 403);

  const db = getDatabase();
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const now = new Date().toISOString();
  const past = '2001-01-01T00:00:00.000Z';
  const future = '2100-01-01T00:00:00.000Z';
  await run("UPDATE users SET role='admin' WHERE id=?", id);
  await run("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES ('ops-c','Character','private prompt',?,?)", now, now);
  await run("INSERT INTO stories (id,title,visibility,owner_user_id,created_at,updated_at) VALUES ('ops-s','Story','draft',?,?,?)", id, now, now);
  await run("INSERT INTO story_cast (id,story_id,name) VALUES ('ops-cast','ops-s','Cast')");
  await run("INSERT INTO story_lorebooks (id,story_id,title,content) VALUES ('ops-lore','ops-s','Lore','private lore')");
  await run(`INSERT INTO chat_sessions (id,mode,user_id,story_id,character_id,title,created_at,updated_at)
    VALUES ('ops-a','character',?,NULL,'ops-c','Scene',?,?),('ops-b','story',?,'ops-s',NULL,'Play',?,?)`,
  id, now, now, id, now, now);
  await run("INSERT INTO chat_messages (id,session_id,role,content,created_at) VALUES ('ops-msg','ops-a','user','private message body',?)", now);
  for (const memory of ['local', 'global', 'delete']) {
    await run("INSERT INTO character_memories (id,character_id,session_id,content,created_at) VALUES (?,'ops-c','ops-a','Review this',?)", memory, now);
  }
  await run(`INSERT INTO password_resets (id,email,code,expires_at,used,created_at)
    VALUES ('a','a','code',?,0,?),('b','b','code',?,1,?),('c','c','code',?,0,?)`, past, now, future, now, future, now);
  await run("INSERT INTO response_labs (id,user_id,title,snapshot_json,created_at) VALUES ('ops-lab',?,'Lab','{}',?)", id, now);
  await run(`INSERT INTO response_lab_trials (id,lab_id,user_id,payload_json,status,lease_until,created_at)
    VALUES ('trial','ops-lab',?,'{}','generating',1,?)`, id, now);
  await run("INSERT INTO runtime_settings (key,value_json,updated_at) VALUES ('colab_glm_endpoint',?,?)",
    JSON.stringify({ modelName: 'fixture', apiKey: 'fixture-runtime-key', extra: { token: 'nested-secret' } }), now);

  const { MemoryRateLimiter, UpstashRedisRateLimitStore } = await import('../backend/middlewares/security.js');
  const store = new UpstashRedisRateLimitStore({
    url: 'https://redis.example', token: 'fixture-redis', prefix: 'test',
    fetchImpl: async (_url, options) => {
      const commands = JSON.parse(options.body);
      if (commands[0][0] === 'DEL') {
        assert.deepEqual(commands, [['DEL', 'test:user:123']]);
        return Response.json([{ result: 1 }]);
      }
      return Response.json([{ result: 20 }, { result: 1 }, { result: 20000 }]);
    }
  });
  const limiter = new MemoryRateLimiter({ store, maxRequests: 10 });
  await store.consume('user:123');
  assert.equal(limiter.getStats().throttledCount, 1);
  assert.equal(await limiter.resetKey('user:123'), true);
  assert.equal(limiter.getStats().activeKeysCount, 0);
  const ops = await client.getAdminOperations();
  assert.equal(ops.database.ok, true);
  assert.equal(ops.activity.last24h.newMessages, 1);
  assert.equal(ops.activity.last7d.activeSessions, 2);
  assert.equal(ops.tableCounts.chat_messages, 1);
  assert.ok(ops.migrations.length);
  assert.equal(ops.recentSessions.find(s => s.id === 'ops-a').messageCount, 1);
  assert.equal(ops.activity.passwordResets.active, 1);
  assert.equal(ops.activity.responseLab.staleGenerating, 1);
  assert.equal(ops.stageRoutes.find(r => r.stage === 'director_json').overridden, true);
  assert.equal(ops.integrations.arize.endpoint, 'trace.example');
  assert.equal(ops.providers.colab_glm.webhookConfigured, true);
  assert.deepEqual(Object.keys(ops.aiTelemetry).sort(), [
    'cloud_oss', 'colab_glm', 'gemini', 'modal_gemma', 'ollama', 'z-ai/glm-5.3:free'
  ]);
  const users = await client.getAdminUsers();
  assert.equal(users.find(u => u.id === id).sessionCount, 2);
  assert.doesNotMatch(JSON.stringify([ops, users, await client.getAdminOverview()]),
    /private message body|private prompt|fixture-(runtime-key|generation-key|value|webhook-secret|pass)|nested-secret|password_?hash|ci-only-isolated/i);

  const probes = await client.probeAdminServices();
  assert.equal(probes.database.ok, true);
  assert.equal(probes.colab_glm.ok, null);
  assert.equal(probes.memory.ok, false);
  assert.equal(probes.ollama.ok, false);
  logger.warn('ops-event', { apiKey: 'never-log', nested: { passwordHash: 'never-log' }, err: new Error('fixture-generation-key') });
  const { logs } = await client.getAdminLogs({ level: 'warn', search: 'ops-event', limit: 1 });
  assert.equal(logs.length, 1);
  assert.doesNotMatch(JSON.stringify(logs), /never-log|fixture-generation-key/);
  await client.clearAdminLogs();
  assert.equal((await client.getAdminLogs({ search: 'ops-event' })).logs.length, 0);

  const story = async () => (await client.getAdminStories()).find(row => row.id === 'ops-s');
  assert.equal((await story()).castCount, 1);
  assert.equal((await story()).lorebookCount, 1);
  assert.equal((await story()).sessionCount, 1);
  await assert.rejects(client.updateStoryVisibility('ops-s', 'hidden'), { status: 400 });
  await client.updateStoryVisibility('ops-s', 'public');
  assert.equal((await story()).visibility, 'public');
  await client.updateStoryVisibility('ops-s', 'draft');
  assert.equal((await story()).visibility, 'draft');
  await client.deleteAdminStory('ops-s');
  assert.equal(await story(), undefined);
  assert.equal(await db.prepare("SELECT id FROM chat_sessions WHERE id='ops-b'").get() ?? null, null);

  assert.ok((await client.getQuarantinedMemories()).find(m => m.id === 'local').canPromoteToSession);
  await assert.rejects(client.updateMemoryVisibility('local', 'public'), { status: 400 });
  await client.updateMemoryVisibility('local', 'session');
  await assert.rejects(client.updateMemoryVisibility('local', 'global'), { status: 404 });
  await assert.rejects(client.deleteAdminMemory('local'), { status: 404 });
  await client.updateMemoryVisibility('global', 'global');
  assert.equal((await db.prepare("SELECT session_id FROM character_memories WHERE id='global'").get()).session_id, null);
  await client.deleteAdminMemory('delete');
  assert.ok(!(await client.getQuarantinedMemories()).some(m => m.content === 'Review this'));

  await assert.rejects(client.deleteRuntimeSetting('unrecognized'), { status: 400 });
  await client.deleteRuntimeSetting('colab_glm_endpoint');
  assert.equal((await client.purgeExpiredPasswordResets()).deleted, 2);
  assert.equal((await client.expireStaleResponseLabTrials()).affected, 1);
  assert.equal((await client.expireStaleResponseLabTrials()).affected, 0);
  await run("INSERT INTO response_lab_trials (id,lab_id,user_id,payload_json,status,lease_until,created_at) VALUES ('active','ops-lab',?,'{}','generating',?,?)", id, Date.now() + 60000, now);
  assert.equal((await client.expireStaleResponseLabTrials()).affected, 0);
  await assert.rejects(client.deleteAdminUser(id), { status: 400 });
  await assert.rejects(client.updateUserRole(id, 'user'), { status: 400 });
  const after = await client.getAdminOperations();
  assert.equal(after.runtimeSettings.length, 0);
  assert.equal(after.activity.passwordResets.active, 1);
  assert.equal(after.activity.responseLab.trialsByStatus.interrupted, 1);
  assert.equal(after.activity.responseLab.trialsByStatus.generating, 1);

  // Exercise positive probe paths without making network requests to external services.
  const { config } = await import('../backend/config/index.js');
  const { getSystemStatus } = await import('../backend/services/admin-ops.service.js');
  const originalFetch = globalThis.fetch;
  const paths = [];
  try {
    config.MEMORY_SERVICE_URL = 'http://localhost:5001';
    config.OLLAMA_URL = 'http://localhost:11434';
    globalThis.fetch = async (url, options) => {
      paths.push(url.pathname);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ ok: true });
    };
    const status = await getSystemStatus({ probeServices: true });
    assert.deepEqual(paths.sort(), ['/api/tags', '/health']);
    assert.equal(status.probes.memory.ok, true);
    assert.equal(status.probes.ollama.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log('Admin operations, access controls, redaction and maintenance passed.');
} finally {
  await app.stop();
}
