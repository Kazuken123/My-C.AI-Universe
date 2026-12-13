import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveGeminiClientOptions } from '../backend/ai/providers/gemini-client.js';
import { handleRelay } from '../gemini-relay/lib/relay.js';

describe('Gemini client options (GEMINI_BASE_URL relay switch)', () => {
  it('talks to Google directly when no relay is configured', () => {
    const options = resolveGeminiClientOptions({ GEMINI_API_KEY: 'k' });
    assert.deepEqual(options, { apiKey: 'k' });
  });

  it('routes through the relay with the shared secret header', () => {
    const options = resolveGeminiClientOptions({
      GEMINI_API_KEY: 'k',
      GEMINI_BASE_URL: 'https://relay.example.com/',
      GEMINI_RELAY_SECRET: 's3cret'
    });
    assert.deepEqual(options, {
      apiKey: 'k',
      httpOptions: {
        baseUrl: 'https://relay.example.com',
        headers: { 'x-relay-secret': 's3cret' }
      }
    });
  });

  it('treats a blank GEMINI_BASE_URL as unset', () => {
    const options = resolveGeminiClientOptions({ GEMINI_API_KEY: 'k', GEMINI_BASE_URL: '   ' });
    assert.deepEqual(options, { apiKey: 'k' });
  });

  it('rejects plain http relays except on localhost', () => {
    assert.throws(
      () => resolveGeminiClientOptions({ GEMINI_API_KEY: 'k', GEMINI_BASE_URL: 'http://relay.example.com' }),
      /GEMINI_BASE_URL/
    );
    const local = resolveGeminiClientOptions({ GEMINI_API_KEY: 'k', GEMINI_BASE_URL: 'http://127.0.0.1:8787' });
    assert.equal(local.httpOptions.baseUrl, 'http://127.0.0.1:8787');
  });

  it('rejects a malformed GEMINI_BASE_URL', () => {
    assert.throws(
      () => resolveGeminiClientOptions({ GEMINI_API_KEY: 'k', GEMINI_BASE_URL: 'not a url' }),
      /GEMINI_BASE_URL/
    );
  });

  it('throws when the API key is missing', () => {
    assert.throws(() => resolveGeminiClientOptions({}), /GEMINI_API_KEY/);
  });
});

function fakeUpstream(body = '{"ok":true}', init = { status: 200, headers: { 'content-type': 'application/json' } }) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(body, init);
  };
  return { calls, fetchImpl };
}

function relayRequest(path, { method = 'POST', headers = {}, body } = {}) {
  return new Request('https://relay.example.com/' + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : (body ?? '{}')
  });
}

describe('Gemini relay handler', () => {
  const secret = 's3cret';

  it('fails closed when RELAY_SECRET is not configured', async () => {
    const { calls, fetchImpl } = fakeUpstream();
    const res = await handleRelay(relayRequest('v1beta/models/m:generateContent'), { secret: '', fetchImpl });
    assert.equal(res.status, 500);
    assert.equal(calls.length, 0);
  });

  it('rejects requests without the matching secret', async () => {
    const { calls, fetchImpl } = fakeUpstream();
    const res = await handleRelay(
      relayRequest('v1beta/models/m:generateContent', { headers: { 'x-relay-secret': 'wrong' } }),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 401);
    assert.equal(calls.length, 0);
  });

  it('only forwards Gemini API version paths', async () => {
    const { calls, fetchImpl } = fakeUpstream();
    const res = await handleRelay(
      relayRequest('admin/secrets', { headers: { 'x-relay-secret': secret } }),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 404);
    assert.equal(calls.length, 0);
  });

  it('forwards to Google with only allowlisted headers and keeps the query string', async () => {
    const { calls, fetchImpl } = fakeUpstream('data: {"x":1}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'content-encoding': 'gzip', 'content-length': '999' }
    });
    const res = await handleRelay(
      relayRequest('v1beta/models/gemini-x:streamGenerateContent?alt=sse', {
        headers: {
          'x-relay-secret': secret,
          'x-goog-api-key': 'user-key',
          'x-goog-api-client': 'google-genai-sdk/1.34.0',
          'x-forwarded-for': '74.220.1.1',
          cookie: 'a=b'
        },
        body: '{"contents":[]}'
      }),
      { secret, fetchImpl }
    );

    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse'
    );
    const sent = new Headers(calls[0].options.headers);
    assert.equal(sent.get('x-goog-api-key'), 'user-key');
    assert.equal(sent.get('x-goog-api-client'), 'google-genai-sdk/1.34.0');
    assert.equal(sent.get('content-type'), 'application/json');
    assert.equal(sent.get('x-relay-secret'), null);
    assert.equal(sent.get('x-forwarded-for'), null);
    assert.equal(sent.get('cookie'), null);
    assert.equal(calls[0].options.method, 'POST');

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    assert.equal(res.headers.get('content-encoding'), null);
    assert.equal(res.headers.get('content-length'), null);
    assert.equal(await res.text(), 'data: {"x":1}\n\n');
  });

  it('passes upstream error status and body through unchanged', async () => {
    const errorBody = '{"error":{"code":400,"status":"FAILED_PRECONDITION"}}';
    const { fetchImpl } = fakeUpstream(errorBody, { status: 400, headers: { 'content-type': 'application/json' } });
    const res = await handleRelay(
      relayRequest('v1beta/models/m:generateContent', { headers: { 'x-relay-secret': secret } }),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 400);
    assert.equal(await res.text(), errorBody);
  });

  it('strips Vercel rewrite params (__path, __ver, __rest) while keeping Gemini query params', async () => {
    const { calls, fetchImpl } = fakeUpstream();
    const res = await handleRelay(
      relayRequest(
        'api/relay?__path=v1beta/models/gemini-3.5-flash-lite:streamGenerateContent&__ver=v1beta&__rest=models/gemini-3.5-flash-lite:streamGenerateContent&alt=sse',
        { headers: { 'x-relay-secret': secret } }
      ),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse'
    );
  });

  it('rejects methods other than GET and POST', async () => {
    const { calls, fetchImpl } = fakeUpstream();
    const res = await handleRelay(
      relayRequest('v1beta/models', { method: 'PUT', headers: { 'x-relay-secret': secret } }),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 405);
    assert.equal(calls.length, 0);
  });

  it('returns JSON 502 when upstream fetch fails with a network error', async () => {
    const fetchImpl = async () => {
      throw new TypeError('fetch failed');
    };
    const res = await handleRelay(
      relayRequest('v1beta/models/m:generateContent', { headers: { 'x-relay-secret': secret } }),
      { secret, fetchImpl }
    );
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('content-type'), 'application/json');
    const payload = await res.json();
    assert.equal(payload.error.code, 502);
    assert.match(payload.error.message, /failed/i);
  });

  it('returns JSON 504 when upstream stalls past timeoutMs', async () => {
    let seenSignal = null;
    const fetchImpl = (_url, options) => {
      seenSignal = options?.signal;
      return new Promise((_resolve, reject) => {
        const pendingSocket = setTimeout(() => {}, 10000);
        options?.signal?.addEventListener('abort', () => {
          clearTimeout(pendingSocket);
          reject(options.signal.reason || new DOMException('Timed out', 'TimeoutError'));
        }, { once: true });
      });
    };

    const startedAt = Date.now();
    const res = await handleRelay(
      relayRequest('v1beta/models/m:generateContent', { headers: { 'x-relay-secret': secret } }),
      { secret, fetchImpl, timeoutMs: 35 }
    );
    const elapsedMs = Date.now() - startedAt;

    assert.ok(seenSignal instanceof AbortSignal);
    assert.equal(seenSignal.aborted, true);
    assert.equal(res.status, 504);
    assert.equal(res.headers.get('content-type'), 'application/json');
    const payload = await res.json();
    assert.equal(payload.error.code, 504);
    assert.match(payload.error.message, /timed out/i);
    assert.ok(elapsedMs < 1000, `Expected fast timeout, took ${elapsedMs}ms`);
  });

  it('propagates client request.signal abort to upstream fetch and returns JSON 502', async () => {
    const controller = new AbortController();
    let seenSignal = null;
    const fetchImpl = (_url, options) => {
      seenSignal = options?.signal;
      return new Promise((_resolve, reject) => {
        if (options?.signal?.aborted) {
          reject(options.signal.reason || new DOMException('Aborted', 'AbortError'));
          return;
        }
        options?.signal?.addEventListener('abort', () => {
          reject(options.signal.reason || new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      });
    };

    const req = new Request('https://relay.example.com/v1beta/models/m:generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-relay-secret': secret },
      body: '{}',
      signal: controller.signal
    });

    setTimeout(() => controller.abort(new DOMException('Client disconnected', 'AbortError')), 20);
    const res = await handleRelay(req, { secret, fetchImpl, timeoutMs: 5000 });

    assert.ok(seenSignal instanceof AbortSignal);
    assert.equal(seenSignal.aborted, true);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('content-type'), 'application/json');
    const payload = await res.json();
    assert.equal(payload.error.code, 502);
  });
});
