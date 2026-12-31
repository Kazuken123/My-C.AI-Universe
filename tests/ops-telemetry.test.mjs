import test from 'node:test';
import assert from 'node:assert/strict';
import { AIGateway } from '../backend/ai/ai-gateway.js';
import { BackgroundTaskRegistry } from '../backend/core/background-tasks.js';
import { clearRecentLogs, createLogger, getLogStats, getRecentLogs, logger, sanitizeText } from '../backend/core/logger.js';
import { getProviderStats } from '../backend/core/ops-telemetry.js';

function captureLogs(t) {
  const lines = [];
  for (const method of ['log', 'warn', 'error']) {
    t.mock.method(console, method, line => lines.push(JSON.parse(line)));
  }
  clearRecentLogs();
  return lines;
}

test('all logger instances share 250 newest records, filters, and lifetime counters', t => {
  const lines = captureLogs(t);
  const before = getLogStats();
  const log = createLogger({ service: 'test' });
  for (let i = 0; i < 250; i++) log.info('sample', { i });
  logger.warn('http.request', { status: 429, path: '/RateLimit' });
  logger.error('http.request', { status: 503, path: '/Health' });
  log.info('provider', { status: 500 });
  const logs = getRecentLogs({ limit: 999 });
  assert.equal(logs.length, 250);
  assert.equal(logs.at(-1).meta.i, 3);
  assert.equal(new Set(logs.map(entry => entry.id)).size, 250);
  assert.ok(Date.parse(logs[0].timestamp));
  assert.equal(lines[0].service, 'test');
  assert.equal(lines[0].i, 0);
  assert.equal(getRecentLogs({ level: 'WARN', search: 'ratelimit' })[0].meta.status, 429);
  assert.equal(getRecentLogs({ search: 'HTTP.REQUEST', limit: 1 })[0].level, 'error');
  logs[0].meta.status = 123;
  assert.equal(getRecentLogs({ limit: 1 })[0].meta.status, 500);
  clearRecentLogs();
  assert.deepEqual(getRecentLogs(), []);
  assert.deepEqual(getLogStats(), {
    startedAt: before.startedAt, totalLogs: before.totalLogs + 253, warnCount: before.warnCount + 1,
    errorCount: before.errorCount + 1, http4xx: before.http4xx + 1, http5xx: before.http5xx + 1
  });
});

test('stdout and buffered records redact credentials in metadata, URLs, messages and errors', t => {
  const lines = captureLogs(t);
  const original = { ...process.env };
  t.after(() => {
    process.env = original;
  });
  const credentials = {
    GLM_WEBHOOK_SECRET: 'exposedHook+123',
    SMTP_PASS: 'exposedSmtp',
    GMAIL_APP_PASS: 'exposedMail',
    R2_ACCESS_KEY_ID: 'exposedStorageId',
    TURSO_AUTH_TOKEN: 'exposedDb',
    GEMINI_API_KEY: 'exposedGemini'
  };
  for (const [key, value] of Object.entries(credentials)) {
    process.env[key] = value;
    assert.equal(sanitizeText(value), '[REDACTED]');
    assert.equal(sanitizeText(encodeURIComponent(value)), '[REDACTED]');
    assert.doesNotMatch(sanitizeText(`${key}=exposedUnconfigured`), /exposed/);
  }
  const hash = 'a'.repeat(32) + ':' + 'b'.repeat(128);
  const log = createLogger({ token: 'exposedToken', nested: { r2AccessKeyId: 'exposedR2' } });
  const nested = {
    url: 'https://user:exposedPassword@example.org/path?access_token=exposedQuery',
    headers: [{ 'x-api-key': 'exposedKey', authorization: 'exposedHeader' }],
    SMTP_PASS: 'exposedSmtpPass',
    GMAIL_APP_PASS: 'exposedGmailPass',
    R2_ACCESS_KEY_ID: 'exposedR2Id',
    error: new Error('Bearer exposedBearer R2_SECRET_ACCESS_KEY=exposedStorage'),
    detail: hash,
    passwordHash: 'exposedPasswordHash',
    safe: 'useful',
    [process.env.GLM_WEBHOOK_SECRET]: 'test'
  };
  nested.self = nested;
  log.error('JWT_SECRET=exposedJwt and exposedHook+123 and exposedHook%2B123', nested);
  nested.safe = 'mutated';
  const [entry] = getRecentLogs();
  assert.equal(entry.meta.safe, 'useful');
  assert.equal(entry.meta.error.name, 'Error');
  assert.equal(entry.meta.headers[0]['x-api-key'], '[REDACTED]');
  assert.equal(getRecentLogs({ search: 'exposed' }).length, 0);
  assert.doesNotMatch(JSON.stringify([lines, entry]), /exposed|a{32}|b{128}/);
});

test('background tasks track synchronous and asynchronous results without retaining payloads', async () => {
  const events = [];
  const registry = new BackgroundTaskRegistry({ log: { warn: (...args) => events.push(args) } });
  let release;
  const active = registry.track(new Promise(resolve => { release = resolve; }), 'job?token=exposed');
  assert.equal(registry.getStats().activeCount, 1);
  assert.equal(registry.getStats().recentTasks[0].status, 'active');
  const drain = registry.drain();
  release('exposed payload');
  assert.equal(await active, 'exposed payload');
  assert.deepEqual(await drain, { drained: true, remaining: 0 });
  assert.equal(await registry.track(() => { throw new Error('token=exposed'); }), null);
  assert.equal(await registry.track(Promise.reject(new Error('key=exposed'))), null);
  const stats = registry.getStats();
  assert.equal(stats.completedCount, 1);
  assert.equal(stats.failedCount, 2);
  assert.deepEqual(stats.recentTasks.map(task => task.status), ['failed', 'failed', 'completed']);
  assert.ok(stats.recentTasks.every(task => Date.parse(task.finishedAt)));
  assert.doesNotMatch(JSON.stringify([stats, events]), /exposed/);
  stats.recentTasks.length = 0;
  assert.equal(registry.getStats().recentTasks.length, 3);
  for (let i = 0; i < 30; i++) await registry.track(Promise.resolve(i));
  assert.equal(registry.getStats().recentTasks.length, 25);
});

test('chat, text and structured generation record real attempts including parse failure and fallback', async t => {
  const lines = captureLogs(t);
  const before = getProviderStats();
  assert.deepEqual(Object.keys(before).sort(), [
    'cloud_oss', 'colab_glm', 'gemini', 'modal_gemma', 'ollama', 'z-ai/glm-5.3:free'
  ]);
  const gateway = new AIGateway({ ports: {
    cloud_oss: {
      generateChat: async () => { throw new Error('upstream token=exposed'); },
      generateRaw: async () => 'invalid JSON'
    },
    gemini: {
      generateChat: async () => 'reply',
      generateRaw: async () => '{"ok":true}'
    }
  } });
  assert.equal(await gateway.chat({}, 'exposed prompt', [], { provider: 'cloud_oss' }), 'reply');
  assert.equal(await gateway.generateText({ provider: 'cloud_oss' }), 'invalid JSON');
  assert.deepEqual(await gateway.generateStructured({ provider: 'cloud_oss' }), { ok: true });
  const after = getProviderStats();
  const cloud = after.cloud_oss;
  assert.equal(cloud.totalCalls - before.cloud_oss.totalCalls, 3);
  assert.equal(cloud.successes - before.cloud_oss.successes, 1);
  assert.equal(cloud.failures - before.cloud_oss.failures, 2);
  assert.equal(cloud.fallbackTriggers - before.cloud_oss.fallbackTriggers, 2);
  assert.equal(cloud.avgLatencyMs, Math.round(cloud.totalLatencyMs / cloud.totalCalls));
  assert.ok(Date.parse(cloud.lastErrorAt) && Date.parse(cloud.lastSuccessAt));
  assert.equal(after.gemini.successes - before.gemini.successes, 2);
  assert.doesNotMatch(JSON.stringify([after, lines, getRecentLogs()]), /exposed/);
  cloud.totalCalls = -1;
  assert.ok(getProviderStats().cloud_oss.totalCalls > 0);
});

test('stream metrics count attempts once and trigger fallback only before the first chunk', async t => {
  captureLogs(t);
  const before = getProviderStats();
  let partial = false;
  const gateway = new AIGateway({ ports: {
    gemini: { async *generateChatStream() {
      if (partial) yield 'partial';
      throw new Error('upstream API_KEY=exposed');
    } },
    ollama: { async *generateChatStream() { yield 'ok'; } }
  } });
  const collect = async () => {
    let reply = '';
    for await (const chunk of gateway.chatStream({}, 'hello', [], { provider: 'gemini' })) reply += chunk;
    return reply;
  };
  assert.equal(await collect(), 'ok');
  partial = true;
  await assert.rejects(collect, /upstream/);
  const after = getProviderStats();
  assert.equal(after.gemini.totalCalls - before.gemini.totalCalls, 2);
  assert.equal(after.gemini.failures - before.gemini.failures, 2);
  assert.equal(after.gemini.fallbackTriggers - before.gemini.fallbackTriggers, 1);
  assert.equal(after.ollama.successes - before.ollama.successes, 1);
  assert.doesNotMatch(after.gemini.lastError, /exposed/);
});

test('a timed out provider that eventually replies is still one failed attempt', async () => {
  const before = getProviderStats().gemini;
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const gateway = new AIGateway({ ports: { gemini: { generateChat: () => pending } } });
  const keepAlive = setTimeout(finish, 1000, 'late answer');
  try {
    await assert.rejects(gateway.chat({}, 'hello', [], { provider: 'gemini', deadlineMs: 20 }),
      error => error.status === 504);
  } finally {
    clearTimeout(keepAlive);
    finish('late answer');
  }
  await new Promise(resolve => setImmediate(resolve));
  const after = getProviderStats().gemini;
  assert.equal(after.totalCalls - before.totalCalls, 1);
  assert.equal(after.failures - before.failures, 1);
  assert.equal(after.successes, before.successes);
  assert.equal(after.fallbackTriggers, before.fallbackTriggers);
});
