import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { clearRecentLogs, getRecentLogs, createRateDiagnosticRecorder, recordRateLimitRejection, recordOpenRouterRejection } from '../backend/core/logger.js';
import { expressApiRateLimitHandler, MemoryRateLimiter, UpstashRedisRateLimitStore } from '../backend/middlewares/security.js';
import { OpenAICompatiblePort } from '../backend/ai/providers/openaiCompatible.js';
import { OPENROUTER_CHAT_MODEL } from '../shared/domain/provider-policy.js';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH || process.env.OPENROUTER_API_KEY) {
  throw new Error('Run via scripts/run-tests.js with an isolated credential-free environment');
}

function events(name) {
  return getRecentLogs({ limit: 200 }).filter(row => row.message === name).map(row => row.meta);
}

function customLimitResponse(limiter) {
  const headers = {};
  let passed = false;
  const res = {
    setHeader(name, value) { headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
  const req = { ip: 'private-client-ip', user: { id: 'private-user' }, url: '/private-path' };
  return Promise.resolve(limiter.middleware()(req, res, () => { passed = true; }))
    .then(() => ({ passed, res, headers }));
}

test('first-party custom gates record only actual rejection and fixed store labels', async () => {
  const gates = {
    'global-api': 'global_ip', 'sensitive-ai': 'sensitive_ai', 'auth-endpoints': 'auth'
  };
  for (const [name, gate] of Object.entries(gates)) {
    clearRecentLogs();
    const limiter = new MemoryRateLimiter({ name, maxRequests: 1, message: 'unchanged message' });
    assert.equal((await customLimitResponse(limiter)).passed, true);
    assert.deepEqual(events('rate_limit.rejected'), []);
    const rejected = await customLimitResponse(limiter);
    assert.equal(rejected.passed, false);
    assert.equal(rejected.res.statusCode, 429);
    assert.equal(rejected.res.body.error, 'unchanged message');
    assert.equal(rejected.res.body.rateLimited, true);
    assert.equal(rejected.headers['Retry-After'], rejected.res.body.retryAfter);
    assert.deepEqual(events('rate_limit.rejected'), [{
      service: 'my-cai-universe', gate, configuredStore: 'memory', observedStore: 'memory'
    }]);
  }
});

test('custom Upstash gates distinguish returned remote count vs actual fallback count', async () => {
  for (const fallback of [false, true]) {
    clearRecentLogs();
    let requests = 0;
    const store = new UpstashRedisRateLimitStore({
      url: 'https://no-external-request.invalid', token: 'private-token',
      fetchImpl: async () => {
        requests++;
        if (fallback) throw new Error('private upstream error');
        return Response.json([{ result: requests }, { result: 1 }, { result: 50000 }]);
      }
    });
    const limiter = new MemoryRateLimiter({ name: 'sensitive-ai', maxRequests: 1, store });
    assert.equal((await customLimitResponse(limiter)).passed, true);
    assert.deepEqual(events('rate_limit.rejected'), []);
    assert.equal((await customLimitResponse(limiter)).res.statusCode, 429);
    assert.equal(requests, 2);
    assert.deepEqual(events('rate_limit.rejected'), [{
      service: 'my-cai-universe', gate: 'sensitive_ai', configuredStore: 'upstash',
      observedStore: fallback ? 'memory_fallback' : 'upstash'
    }]);
  }
});

test('Express API handler preserves real library rejection and omits demand data', async (t) => {
  clearRecentLogs();
  const app = express();
  const message = { error: 'original message', rateLimited: true };
  let passed = 0;
  app.use(rateLimit({
    windowMs: 60000, limit: 1, standardHeaders: 'draft-7', legacyHeaders: false,
    message, handler: expressApiRateLimitHandler
  }));
  app.get('/example', (_req, res) => { passed++; res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const url = `http://127.0.0.1:${server.address().port}/example`;
  assert.equal((await fetch(url)).status, 200);
  assert.deepEqual(events('rate_limit.rejected'), []);
  const response = await fetch(url, { headers: { 'x-request-id': 'private-request-id' } });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), message);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.equal(passed, 1);
  assert.deepEqual(events('rate_limit.rejected'), [{
    service: 'my-cai-universe', gate: 'express_api', configuredStore: 'memory', observedStore: 'memory'
  }]);
});

test('unknown diagnostic values are ignored and omitted from retained log', () => {
  clearRecentLogs();
  recordRateLimitRejection('untrusted-gate', 'memory', 'memory');
  recordRateLimitRejection('auth', 'untrusted-store', 'memory');
  recordOpenRouterRejection('untrusted-provider-data');
  assert.deepEqual(events('rate_limit.rejected'), []);
  assert.deepEqual(events('openrouter.rejected'), []);
});

test('diagnostic flood is bounded, preserves first observation and summarizes suppressed events', () => {
  let clock = 0;
  const rows = [];
  const recorder = createRateDiagnosticRecorder({ now: () => clock, warn: (message, fields) => rows.push({ message, fields }) });
  for (let index = 0; index < 20_000; index++) {
    recorder.rateLimitRejection('sensitive_ai', 'upstash', 'memory_fallback');
    recorder.openRouterRejection('completion_http_429');
    recorder.storeFallback();
    recorder.rateLimitRejection('private-untrusted-' + index, 'memory', 'memory');
    recorder.openRouterRejection('private-untrusted-' + index);
  }
  assert.equal(rows.length, 3, 'only one immediate event per exact admitted tuple/reason/fallback');
  clock = 59_999;
  recorder.rateLimitRejection('sensitive_ai', 'upstash', 'memory_fallback');
  assert.equal(rows.length, 3);
  // A different actual gate/store/reason is not lost behind a flooded category.
  recorder.rateLimitRejection('global_ip', 'memory', 'memory');
  recorder.openRouterRejection('registry_http');
  assert.equal(rows.length, 5);
  clock = 60_000;
  recorder.rateLimitRejection('sensitive_ai', 'upstash', 'memory_fallback');
  recorder.openRouterRejection('completion_http_429');
  recorder.storeFallback();
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.slice(5).map(row => row.fields.suppressedSinceLast), [20000, 19999, 19999]);
  // Wall-clock regression is not used; even an injected regressed clock cannot bypass cap.
  clock = 0;
  recorder.openRouterRejection('completion_http_429');
  assert.equal(rows.length, 8);
  // Never emit untrusted or unsupported values into diagnostics or create extra slots.
  assert.ok(rows.every(row => !JSON.stringify(row).includes('private-untrusted')));
});

test('global recorder flood adds one bounded ring row and invalid store combinations add none', () => {
  clearRecentLogs();
  for (let index = 0; index < 20_000; index++) {
    recordRateLimitRejection('auth', 'upstash', 'unknown');
    recordRateLimitRejection('auth', 'memory', 'upstash');
    recordRateLimitRejection('admin_web', 'memory', 'memory');
  }
  assert.deepEqual(events('rate_limit.rejected'), [{
    service: 'my-cai-universe', gate: 'auth', configuredStore: 'upstash', observedStore: 'unknown'
  }]);
});

test('aggregate suppression count saturates at fixed ceiling', () => {
  let time = 0;
  const rows = [];
  const recorder = createRateDiagnosticRecorder({ now: () => time, warn: (_message, fields) => rows.push(fields) });
  for (let index = 0; index < 1_000_005; index++) recorder.openRouterRejection('registry_http');
  assert.equal(rows.length, 1);
  time = 60_000;
  recorder.openRouterRejection('registry_http');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].suppressedSinceLast, 1_000_000);
});

const validEndpoint = {
  model_id: OPENROUTER_CHAT_MODEL, tag: 'decart/fp4', safety_retention: false,
  pricing: { prompt: '0', completion: '0' }, supported_parameters: ['response_format', 'structured_outputs']
};
function validRegistry() { return Response.json({ data: [validEndpoint] }); }
function frame(body) { return `data: ${JSON.stringify(body)}\n\n`; }
const partial = frame({ choices: [{ delta: { content: 'synthetic partial' } }] });
const stop = frame({ choices: [{ delta: {}, finish_reason: 'stop' }] });
const done = 'data: [DONE]\n\n';
const streamResponse = body => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });

test('OpenRouter closed diagnostics distinguish actual registry, completion and stream branches with no retries', async (t) => {
  process.env.OPENROUTER_API_KEY = 'synthetic-test-key-no-real-account';
  t.after(() => { delete process.env.OPENROUTER_API_KEY; });
  const port = new OpenAICompatiblePort(OPENROUTER_CHAT_MODEL);
  t.mock.method(port, 'buildMessages', () => [{ role: 'user', content: 'synthetic prompt' }]);
  let diagnosticClock = performance.now() + 60_000;
  t.mock.method(performance, 'now', () => diagnosticClock);
  const cases = [
    ['registry_transport', () => { throw Error('token-like raw private error'); }, null, 503],
    ['registry_http', () => new Response('private response', { status: 429 }), null, 503],
    ['registry_invalid', () => new Response('invalid json'), null, 503],
    ['registry_invalid', () => Response.json({ data: null }), null, 503],
    ['registry_no_eligible', () => Response.json({ data: [] }), null, 503],
    ['registry_no_eligible', () => Response.json({ data: [{ ...validEndpoint, safety_retention: true }] }), null, 503],
    ['registry_no_eligible', () => Response.json({ data: [{ ...validEndpoint, pricing: { prompt: '1', completion: '0' } }] }), null, 503],
    ['completion_transport', validRegistry, () => { throw Error('raw upstream private error'); }, 503],
    ['completion_http_429', validRegistry, () => new Response('private response', { status: 429 }), 429],
    ['completion_http_other', validRegistry, () => new Response('private response', { status: 401 }), 401],
    ['completion_invalid', validRegistry, () => new Response('malformed'), 503],
    ['completion_incomplete', validRegistry, () => Response.json({ choices: [{ finish_reason: 'length' }] }), 503],
    ['completion_empty', validRegistry, () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '' } }] }), 503],
    ['stream_pre_output_missing_stop', validRegistry, () => streamResponse(done), 503, true, []],
    ['stream_post_output_missing_stop', validRegistry, () => streamResponse(partial + done), 503, true, ['synthetic partial']],
    ['stream_pre_output_missing_done', validRegistry, () => streamResponse(stop), 503, true, []],
    ['stream_post_output_missing_done', validRegistry, () => streamResponse(partial + stop), 503, true, ['synthetic partial']],
    ['stream_pre_output_failure', validRegistry, () => streamResponse('data: malformed\n\n'), 503, true, []],
    ['stream_post_output_failure', validRegistry, () => streamResponse(partial + frame({ choices: [{ finish_reason: 'length' }] })), 503, true, ['synthetic partial']]
  ];
  for (const [reason, makeRegistry, makeCompletion, status, streaming, expectedTokens] of cases) {
    clearRecentLogs();
    diagnosticClock += 60_000;
    const calls = [];
    const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push(String(url).endsWith('/endpoints/zdr') ? 'registry' : 'completion');
      if (calls.length === 1) {
        assert.equal(init.headers, undefined, 'registry is anonymous');
        return makeRegistry();
      }
      assert.equal(calls.length, 2, 'no fallback, extra inference or retry');
      assert.ok(makeCompletion, 'ineligible registry must prevent inference');
      const payload = JSON.parse(init.body);
      assert.deepEqual(payload.provider.only, ['decart/fp4']);
      assert.equal(payload.provider.allow_fallbacks, false);
      assert.equal(payload.provider.zdr, true);
      return makeCompletion();
    });
    try {
      const tokens = [];
      const attempt = streaming ? (async () => {
        for await (const token of port.generateChatStream({}, 'synthetic prompt')) tokens.push(token);
      })() : port.generateRaw({ prompt: 'synthetic prompt' });
      await assert.rejects(attempt, error => error.status === status, reason);
      if (streaming) assert.deepEqual(tokens, expectedTokens);
      assert.deepEqual(calls, makeCompletion ? ['registry', 'completion'] : ['registry']);
      assert.deepEqual(events('openrouter.rejected'), [{ service: 'my-cai-universe', reason }]);
    } finally {
      mock.mock.restore();
    }
  }
  clearRecentLogs();
  diagnosticClock += 60_000;
  const proseFailure = t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/endpoints/zdr') ? validRegistry()
    : Response.json({ choices: [{ finish_reason: 'length', message: { content: 'synthetic truncated' } }] }));
  try {
    await assert.rejects(port.generateChat({}, 'synthetic prompt'), error => error.status === 503);
    assert.deepEqual(events('openrouter.rejected'), [{ service: 'my-cai-universe', reason: 'completion_incomplete' }]);
  } finally { proseFailure.mock.restore(); }

  clearRecentLogs();
  const controller = new AbortController();
  controller.abort();
  const abortedFetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Cancelled request must not fetch'); });
  try {
    await assert.rejects(port.generateRaw({ prompt: 'synthetic prompt', signal: controller.signal }), error => error.status === 499);
    assert.equal(abortedFetch.mock.callCount(), 0);
    assert.deepEqual(events('openrouter.rejected'), []);
  } finally { abortedFetch.mock.restore(); }

  clearRecentLogs();
  const mock = t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/endpoints/zdr') ? validRegistry()
    : streamResponse(partial + stop + done));
  try {
    const tokens = [];
    for await (const token of port.generateChatStream({}, 'synthetic prompt')) tokens.push(token);
    assert.deepEqual(tokens, ['synthetic partial']);
    assert.deepEqual(events('openrouter.rejected'), []);
  } finally { mock.mock.restore(); }
});
