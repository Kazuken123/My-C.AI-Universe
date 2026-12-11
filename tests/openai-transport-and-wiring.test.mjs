import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import * as aiGatewayModule from '../backend/ai/ai-gateway.js';
import * as providerSelectionModule from '../backend/ai/providerSelection.js';
import * as aiIndexModule from '../backend/ai/index.js';
import * as providersIndexModule from '../backend/ai/providers/index.js';
import { ModalGemmaPort } from '../backend/ai/providers/modalGemma.js';
import { ColabGlmPort } from '../backend/ai/providers/colabGlm.js';
import { generateCharacterPrompt } from '../backend/ai/prompt/characterPrompt.js';
import { KANA_ARIMA_MANY_SHOT_EXEMPLARS } from '../backend/ai/prompt/manyShotExemplars.js';

const { AIGateway } = aiGatewayModule;

describe('Shared OpenAI-compatible transport (ModalGemmaPort & ColabGlmPort)', () => {
  let server;
  let baseUrl;
  let mode = 'ok';
  const originalEnv = { ...process.env };

  before(async () => {
    server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);

      if (mode === 'redirect') {
        res.writeHead(302, { Location: `${baseUrl}/v1/redirected` });
        res.end();
        return;
      }

      if (mode === 'stream_eof_no_newline') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'First ' } }] })}\n\n`);
        // Final frame intentionally lacks trailing newline
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'tail-at-eof' } }] })}`);
        res.end();
        return;
      }

      if (mode === 'stream_split_utf8_and_frame') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        const fullFrame = Buffer.from(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello 🌟 日本語!' } }] })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: { content: ' Done.' } }] })}`,
          'utf8'
        );
        // Split right in the middle of the 4-byte emoji and inside JSON frame
        const emojiStart = fullFrame.indexOf(Buffer.from('🌟', 'utf8'));
        res.write(fullFrame.subarray(0, emojiStart + 2));
        await new Promise((r) => setTimeout(r, 5));
        res.write(fullFrame.subarray(emojiStart + 2, emojiStart + 15));
        await new Promise((r) => setTimeout(r, 5));
        res.write(fullFrame.subarray(emojiStart + 15));
        res.end();
        return;
      }

      if (mode === 'stream_empty') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '' } }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (mode === 'stream_only_think') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>secret only</think>' } }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (mode === 'slow_stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.flushHeaders();
        await new Promise((r) => setTimeout(r, 500));
        if (!res.destroyed) {
          res.end();
        }
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'Normal reply' } }]
      }));
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server?.closeAllConnections?.();
    server?.close?.();
  });

  beforeEach(() => {
    mode = 'ok';
    process.env.MODAL_GEMMA_ENDPOINT = baseUrl;
    process.env.MODAL_API_KEY = 'test-modal-key';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  function createColabPort() {
    return new ColabGlmPort({
      service: {
        async getActiveConfig() {
          return {
            endpointUrl: baseUrl,
            apiKey: 'test-glm-key',
            modelName: 'glm-5.3-flash-uncensored-3.05bpw'
          };
        }
      }
    });
  }

  it('rejects HTTP redirects (redirect: error) for both ModalGemmaPort and ColabGlmPort', async () => {
    mode = 'redirect';
    const modalPort = new ModalGemmaPort();
    const colabPort = createColabPort();

    await assert.rejects(
      () => modalPort.generateChat({ name: 'Kana' }, 'Hi'),
      (err) => err.status === 503
    );

    await assert.rejects(async () => {
      for await (const _ of modalPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
        // noop
      }
    }, (err) => err.status === 503);

    await assert.rejects(
      () => colabPort.generateChat({ name: 'Kana' }, 'Hi'),
      (err) => err.status === 503
    );

    await assert.rejects(async () => {
      for await (const _ of colabPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
        // noop
      }
    }, (err) => err.status === 503);
  });

  it('flushes trailing SSE bytes at EOF without a trailing newline in ModalGemmaPort and ColabGlmPort', async () => {
    mode = 'stream_eof_no_newline';
    const modalPort = new ModalGemmaPort();
    const colabPort = createColabPort();

    let modalOut = '';
    for await (const tok of modalPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
      modalOut += tok;
    }
    assert.equal(modalOut, 'First tail-at-eof');

    let colabOut = '';
    for await (const tok of colabPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
      colabOut += tok;
    }
    assert.equal(colabOut, 'First tail-at-eof');
  });

  it('decodes split multi-byte UTF-8 characters and split SSE frames cleanly', async () => {
    mode = 'stream_split_utf8_and_frame';
    const modalPort = new ModalGemmaPort();
    const colabPort = createColabPort();

    let modalOut = '';
    for await (const tok of modalPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
      modalOut += tok;
    }
    assert.equal(modalOut, 'Hello 🌟 日本語! Done.');

    let colabOut = '';
    for await (const tok of colabPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
      colabOut += tok;
    }
    assert.equal(colabOut, 'Hello 🌟 日本語! Done.');
  });

  it('throws AIError 503 on empty streams and triggers AIGateway.chatStream failover to gemini', async () => {
    mode = 'stream_empty';
    const modalPort = new ModalGemmaPort();
    const colabPort = createColabPort();

    await assert.rejects(async () => {
      for await (const _ of modalPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
        // noop
      }
    }, (err) => err.status === 503 && /Empty streaming response/i.test(err.message));

    mode = 'stream_only_think';
    await assert.rejects(async () => {
      for await (const _ of colabPort.generateChatStream({ name: 'Kana' }, 'Hi')) {
        // noop
      }
    }, (err) => err.status === 503 && /Empty streaming response/i.test(err.message));

    mode = 'stream_empty';
    const gw = new AIGateway({
      ports: {
        modal_gemma: modalPort,
        gemini: {
          async *generateChatStream() {
            yield 'Gemini ';
            yield 'fallback!';
          }
        }
      }
    });

    let out = '';
    for await (const tok of gw.chatStream({ id: '1766394139616', name: 'Kana Arima' }, 'Hi', [], { provider: 'modal_gemma' })) {
      out += tok;
    }
    assert.equal(out, 'Gemini fallback!');
  });

  it('maps pre-aborted and in-flight client abort signals to AIError 499', async () => {
    const modalPort = new ModalGemmaPort();
    const colabPort = createColabPort();

    const preAborted = new AbortController();
    preAborted.abort(new Error('Client cancelled'));

    await assert.rejects(
      () => modalPort.generateChat({ name: 'Kana' }, 'Hi', [], { signal: preAborted.signal }),
      (err) => err.status === 499
    );

    await assert.rejects(async () => {
      for await (const _ of colabPort.generateChatStream({ name: 'Kana' }, 'Hi', [], { signal: preAborted.signal })) {
        // noop
      }
    }, (err) => err.status === 499);

    mode = 'slow_stream';
    const inFlight = new AbortController();
    setTimeout(() => inFlight.abort(new Error('User stopped generation')), 25);

    await assert.rejects(async () => {
      for await (const _ of modalPort.generateChatStream({ name: 'Kana' }, 'Hi', [], { signal: inFlight.signal })) {
        // noop
      }
    }, (err) => err.status === 499);
  });
});

describe('Gateway exports, unused chatWith* removal & prompt ID-first wiring', () => {
  it('does not export unconfigured aiGateway from ai-gateway.js or providerSelection.js', () => {
    assert.equal('aiGateway' in aiGatewayModule, false, 'ai-gateway.js must not export unconfigured aiGateway');
    assert.equal('aiGateway' in providerSelectionModule, false, 'providerSelection.js must not export aiGateway');
    assert.equal('AIGateway' in providerSelectionModule, false, 'providerSelection.js should only export provider selection helpers');

    // Configured singleton remains in backend/ai/index.js
    assert.ok(aiIndexModule.aiGateway instanceof AIGateway);
    assert.ok(aiIndexModule.aiGateway.providers.has('gemini'));
    assert.ok(aiIndexModule.aiGateway.providers.has('ollama'));
    assert.ok(aiIndexModule.aiGateway.providers.has('modal_gemma'));
    assert.ok(aiIndexModule.aiGateway.providers.has('colab_glm'));
  });

  it('does not export unused chatWith* wrappers from ai/index.js or providers/index.js', () => {
    assert.equal('chatWithAI' in aiIndexModule, false);
    assert.equal('chatWithOllama' in providersIndexModule, false);
    assert.equal('chatWithGemini' in providersIndexModule, false);
    assert.equal('chatWithModalGemma' in providersIndexModule, false);
    assert.equal('chatWithColabGlm' in providersIndexModule, false);
  });

  it('generateCharacterPrompt resolves lorebook and many-shot exemplars by character ID even with a custom display name', () => {
    const renamedKana = {
      id: '1766394139616',
      name: 'Custom Stage Alias',
      personality: 'Sharp-tongued former child actress'
    };

    const prompt = generateCharacterPrompt(renamedKana, {
      userMsg: 'How is the B-Komachi rehearsal going?'
    });

    assert.ok(
      prompt.includes('B-Komachi: The idol group'),
      'Lorebook must resolve by character.id even when character.name is customized'
    );
    assert.ok(
      prompt.includes(KANA_ARIMA_MANY_SHOT_EXEMPLARS.slice(0, 80)),
      'Many-shot exemplars must resolve by character.id even when character.name is customized'
    );
  });
});
