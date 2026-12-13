import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ModalGemmaPort, modalGemmaProvider, chatWithModalGemma } from '../backend/ai/providers/modalGemma.js';
import { AIError } from '../backend/ai/errors.js';

const origFetch = globalThis.fetch;
const savedEnv = {
  MODAL_GEMMA_ENDPOINT: process.env.MODAL_GEMMA_ENDPOINT,
  MODAL_API_KEY: process.env.MODAL_API_KEY,
  MODAL_MODEL: process.env.MODAL_MODEL
};

afterEach(() => {
  globalThis.fetch = origFetch;
  for (const [key, val] of Object.entries(savedEnv)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

const SAMPLE_CHAR = {
  id: 'char_kana',
  name: 'Kana Arima',
  personality: 'Sharp-tongued perfectionist',
  speaking_style: 'Expressive'
};

function makeByteStreamResponse(byteChunks, { status = 200 } = {}) {
  let idx = 0;
  let released = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    get released() {
      return released;
    },
    body: {
      getReader() {
        return {
          async read() {
            if (idx >= byteChunks.length) return { done: true, value: undefined };
            return { done: false, value: byteChunks[idx++] };
          },
          releaseLock() {
            released = true;
          }
        };
      }
    },
    async text() {
      return '';
    }
  };
}

describe('ModalGemmaPort', () => {
  it('resolves endpointUrl (stripping trailing slashes), apiKey, and modelName from env or defaults', () => {
    const port = new ModalGemmaPort();
    process.env.MODAL_GEMMA_ENDPOINT = 'https://modal.example.run///';
    process.env.MODAL_API_KEY = 'secret-modal-key';
    process.env.MODAL_MODEL = 'gemma-4-custom';

    assert.equal(port.endpointUrl, 'https://modal.example.run');
    assert.equal(port.apiKey, 'secret-modal-key');
    assert.equal(port.modelName, 'gemma-4-custom');

    delete process.env.MODAL_GEMMA_ENDPOINT;
    delete process.env.MODAL_API_KEY;
    delete process.env.MODAL_MODEL;
    assert.match(port.endpointUrl, /modal\.run$/);
    assert.equal(port.apiKey, '');
    assert.equal(port.modelName, 'gemma-4-thinking');
  });

  it('generateChat sends OpenAI-compatible payload, trims response, and maps HTTP/empty/network/timeout/abort errors', async () => {
    process.env.MODAL_GEMMA_ENDPOINT = 'https://modal.example.run';
    process.env.MODAL_API_KEY = 'modal-key';
    const port = new ModalGemmaPort();

    let capturedReq = null;
    globalThis.fetch = async (url, init) => {
      capturedReq = { url: String(url), init, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '  Hello from Gemma!  ' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const reply = await port.generateChat(SAMPLE_CHAR, 'Hey Kana', null, {
      temperature: 0.7,
      max_tokens: 256,
      modelOverride: 'gemma-override'
    });
    assert.equal(reply, 'Hello from Gemma!');
    assert.equal(capturedReq.url, 'https://modal.example.run/v1/chat/completions');
    assert.equal(capturedReq.init.headers.Authorization, 'Bearer modal-key');
    assert.equal(capturedReq.body.model, 'gemma-override');
    assert.equal(capturedReq.body.stream, false);
    assert.equal(capturedReq.body.temperature, 0.7);
    assert.equal(capturedReq.body.max_tokens, 256);

    // Empty response -> 503
    globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), { status: 200 });
    await assert.rejects(() => port.generateChat(SAMPLE_CHAR, 'Hi'), (e) => e instanceof AIError && e.statusCode === 503);

    // Upstream 502 -> mapped to 503; upstream 429 -> preserved as 429
    globalThis.fetch = async () => new Response('bad gateway', { status: 502 });
    await assert.rejects(() => port.generateChat(SAMPLE_CHAR, 'Hi'), (e) => e instanceof AIError && e.statusCode === 503);

    globalThis.fetch = async () => new Response('rate limited', { status: 429 });
    await assert.rejects(() => port.generateChat(SAMPLE_CHAR, 'Hi'), (e) => e instanceof AIError && e.statusCode === 429);

    // TimeoutError -> 504
    globalThis.fetch = async () => {
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    };
    await assert.rejects(() => port.generateChat(SAMPLE_CHAR, 'Hi'), (e) => e instanceof AIError && e.statusCode === 504);

    // Client abort -> 499
    const ac = new AbortController();
    ac.abort(new Error('client cancelled'));
    globalThis.fetch = async () => { throw new Error('aborted'); };
    await assert.rejects(
      () => port.generateChat(SAMPLE_CHAR, 'Hi', null, { signal: ac.signal }),
      (e) => e instanceof AIError && e.statusCode === 499
    );

    // Generic network error -> 503
    globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
    await assert.rejects(() => port.generateChat(SAMPLE_CHAR, 'Hi'), (e) => e instanceof AIError && e.statusCode === 503);
  });

  it('generateChatStream parses SSE chunks, ignores comments/malformed JSON, and flushes trailing EOF line and UTF-8 bytes', async () => {
    process.env.MODAL_API_KEY = 'modal-key';
    const port = new ModalGemmaPort();
    const enc = new TextEncoder();

    // Multi-byte emoji split across two chunks + trailing data: line WITHOUT final newline
    const trailingLineBytes = enc.encode('data: {"choices":[{"delta":{"content":"星!"}}]}');
    const splitAt = trailingLineBytes.length - 5; // splits inside the 3-byte UTF-8 '星'
    const res = makeByteStreamResponse([
      enc.encode(': keepalive\n\ndata: {"choices":[{"delta":{"content":"Hello "}}]}\n'),
      enc.encode('data: {bad-json}\n'),
      trailingLineBytes.slice(0, splitAt),
      trailingLineBytes.slice(splitAt)
    ]);

    globalThis.fetch = async () => res;

    const tokens = [];
    for await (const tok of port.generateChatStream(SAMPLE_CHAR, 'Stream test')) {
      tokens.push(tok);
    }
    assert.deepEqual(tokens, ['Hello ', '星!']);
    assert.equal(res.released, true);

    // Stops cleanly on [DONE]
    const doneRes = makeByteStreamResponse([
      enc.encode('data: {"choices":[{"delta":{"content":"A"}}]}\ndata: [DONE]\ndata: {"choices":[{"delta":{"content":"IGNORED"}}]}\n')
    ]);
    globalThis.fetch = async () => doneRes;
    const doneTokens = [];
    for await (const tok of port.generateChatStream(SAMPLE_CHAR, 'Stop test')) {
      doneTokens.push(tok);
    }
    assert.deepEqual(doneTokens, ['A']);
    assert.equal(doneRes.released, true);
  });

  it('generateChatStream maps pre-aborted signal (499), HTTP errors, missing body (503), and wrapper methods delegate', async () => {
    process.env.MODAL_API_KEY = 'modal-key';
    const port = new ModalGemmaPort();

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(async () => {
      for await (const _ of port.generateChatStream(SAMPLE_CHAR, 'Hi', null, { signal: ac.signal })) {
        // should not yield
      }
    }, (e) => e instanceof AIError && e.statusCode === 499);

    globalThis.fetch = async () => new Response('server error', { status: 500 });
    await assert.rejects(async () => {
      for await (const _ of port.generateChatStream(SAMPLE_CHAR, 'Hi')) {
        // should not yield
      }
    }, (e) => e instanceof AIError && e.statusCode === 503);

    globalThis.fetch = async () => ({ ok: true, status: 200, body: null });
    await assert.rejects(async () => {
      for await (const _ of port.generateChatStream(SAMPLE_CHAR, 'Hi')) {
        // should not yield
      }
    }, (e) => e instanceof AIError && e.statusCode === 503);

    // Wrapper methods: generateReply, generateReplyStream, chatWithModalGemma
    globalThis.fetch = async () => new Response(
      JSON.stringify({ choices: [{ message: { content: 'Wrapped reply' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    assert.equal(await port.generateReply(SAMPLE_CHAR, 'Hi'), 'Wrapped reply');
    assert.equal(await chatWithModalGemma(SAMPLE_CHAR, 'Hi'), 'Wrapped reply');

    const enc = new TextEncoder();
    globalThis.fetch = async () => makeByteStreamResponse([
      enc.encode('data: {"choices":[{"delta":{"content":"streamed"}}]}')
    ]);
    const streamed = [];
    for await (const tok of modalGemmaProvider.generateReplyStream(SAMPLE_CHAR, 'Hi')) {
      streamed.push(tok);
    }
    assert.deepEqual(streamed, ['streamed']);
  });
});
