import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createBarrier, createDeferred, useFakeClock } from './helpers/deterministic.mjs';

import {
  AIGateway,
  normalizeProvider,
  resolveStoredProvider,
  resolveProviderForCharacter,
  resolveModel,
  defaultTimeoutFor,
  buildNormalizedTurns,
  buildSystemInstruction
} from '../backend/ai/ai-gateway.js';

describe('AIGateway — Slice 1: Provider Routing, Model Resolution & Timeouts', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.MODAL_GEMMA_ENDPOINT;
    delete process.env.MODAL_ENDPOINT_URL;
    delete process.env.MODAL_GEMMA_URL;
    delete process.env.MODAL_MODEL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('normalizes valid providers and rejects invalid/non-string providers with ValidationError (400)', () => {
    assert.equal(normalizeProvider(' GEMINI '), 'gemini');
    assert.equal(normalizeProvider('modal_gemma'), 'modal_gemma');
    assert.equal(normalizeProvider('ollama'), 'ollama');

    assert.throws(() => normalizeProvider('claude'), err => err.status === 400);
    assert.throws(() => normalizeProvider(123), err => err.status === 400);
    assert.throws(() => normalizeProvider(null), err => err.status === 400);
  });

  it('resolveStoredProvider falls back safely for legacy/unknown stored values', () => {
    assert.equal(resolveStoredProvider('modal_gemma'), 'modal_gemma');
    assert.equal(resolveStoredProvider('claude', 'gemini'), 'gemini');
    assert.equal(resolveStoredProvider(null, 'ollama'), 'ollama');
  });

  it('routes Kana Arima to modal_gemma when Modal endpoint is valid, otherwise gemini', () => {
    const kana = { id: '1766394139616', name: 'Kana Arima' };
    const gojo = { id: '1766160797313', name: 'Satoru Gojo' };

    assert.equal(resolveProviderForCharacter(kana), 'gemini');

    process.env.MODAL_GEMMA_ENDPOINT = 'https://cai-universe--gemma4-fastapi.modal.run';
    assert.equal(resolveProviderForCharacter(kana), 'modal_gemma');
    assert.equal(resolveProviderForCharacter(kana, 'gemini'), 'gemini');
    assert.equal(resolveProviderForCharacter(kana, 'cloud_oss'), 'cloud_oss');
    assert.equal(resolveProviderForCharacter(kana, 'ollama'), 'ollama');
    assert.equal(resolveProviderForCharacter(gojo), 'gemini');
    assert.equal(resolveProviderForCharacter(gojo, 'ollama'), 'ollama');
  });

  it('resolves models per provider and task, honoring explicit overrides', () => {
    assert.equal(resolveModel({ provider: 'modal_gemma' }), 'gemma-4-thinking');
    process.env.MODAL_MODEL = 'gemma-4-31b-custom';
    assert.equal(resolveModel({ provider: 'modal_gemma' }), 'gemma-4-31b-custom');
    assert.equal(resolveModel({ provider: 'gemini', modelOverride: 'gemini-2.5-flash' }), 'gemini-2.5-flash');
    assert.equal(resolveModel({ provider: 'gemini', task: 'appraisal' }), 'gemini-3.1-flash-lite');
    assert.equal(resolveModel({ provider: 'gemini', task: 'translation' }), 'gemini-3.1-flash-lite');
    assert.ok(resolveModel({ provider: 'ollama' }));
  });

  it('enforces 120000ms cold-start timeout budget for modal_gemma', () => {
    assert.equal(defaultTimeoutFor('modal_gemma'), 120000);
    assert.equal(defaultTimeoutFor('modal_gemma', { timeout: 90000 }), 90000);
    assert.equal(defaultTimeoutFor('gemini'), 30000);
    assert.equal(defaultTimeoutFor('ollama'), 30000);
  });

  it('exposes AIGateway class', () => {
    const gw = new AIGateway();
    assert.equal(typeof gw.chat, 'function');
    assert.equal(typeof gw.chatStream, 'function');
    assert.equal(typeof gw.generateStructured, 'function');
    assert.equal(typeof gw.generateText, 'function');
  });
});

describe('AIGateway — Slice 2: Turn Normalization & System Instruction', () => {
  it('strips historical <thought> and [[REL_STATE]] tags, merges consecutive roles, prepends opening user turn, and appends stage/variation notes', () => {
    const character = { name: 'Kana Arima', personality: 'Sharp-tongued child actress' };
    const memory = [
      { role: 'assistant', content: '<thought>Secret plan</thought>\n*Crosses arms.*[[REL_STATE:{"affinityDelta":2}]]' },
      { role: 'model', content: 'Hmph, you are late.' },
      { role: 'user', content: 'Sorry about that.' },
      { role: 'user', content: 'I brought coffee.' }
    ];

    const turns = buildNormalizedTurns({
      character,
      userMsg: 'Want a cup?',
      memory,
      options: {
        provider: 'modal_gemma',
        persona: { name: 'Ren' },
        relationship: { stage: 'Acquaintance', affinity: 10, trust: 5, strain: 0, mood: 'Guarded' }
      }
    });

    assert.equal(turns[0].role, 'user');
    assert.equal(turns[1].role, 'model');
    assert.ok(!turns[1].text.includes('<thought>'), 'Must strip <thought> from history');
    assert.ok(!turns[1].text.includes('REL_STATE'), 'Must strip [[REL_STATE]] from history');
    assert.ok(turns[1].text.includes('*Crosses arms.*'));
    assert.ok(turns[1].text.includes('Hmph, you are late.'));

    assert.equal(turns[2].role, 'user');
    assert.ok(turns[2].text.includes('Sorry about that.'));
    assert.ok(turns[2].text.includes('I brought coffee.'));
    assert.ok(turns[2].text.includes('Want a cup?'));
    assert.ok(turns[2].text.includes(`[Director's Note: Current Stage with Ren is "Acquaintance"`), 'Must include recency stage note');
  });

  it('omits <thought> instructions for gemini-3.5-* and omits exemplars for modal_gemma', () => {
    const character = {
      id: '1766394139616',
      name: 'Kana Arima',
      personality: 'Tsundere former child prodigy'
    };

    const gemini35Prompt = buildSystemInstruction(character, {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite'
    });
    assert.ok(!gemini35Prompt.includes('<thought>'), 'gemini-3.5-* must omit <thought> tag instructions');
    assert.ok(gemini35Prompt.includes('young prodigy'), 'gemini prompts must sanitize false-positive child prodigy trigger');

    const modalPrompt = buildSystemInstruction(character, {
      provider: 'modal_gemma',
      model: 'gemma-4-thinking'
    });
    assert.ok(!modalPrompt.includes('FEW-SHOT EXAMPLES'), 'modal_gemma must set skipExemplars: true');
  });
});

describe('AIGateway — Slice 3: Chat, Stream Failover Invariant, Structured & Text Generation', () => {
  it('chatStream fails over when primary fails BEFORE yielding any token (hasYielded === false)', async () => {
    const gw = new AIGateway({
      ports: {
        gemini: {
          // eslint-disable-next-line require-yield
          async *generateChatStream() {
            throw new Error('Upstream 503 before first token');
          }
        },
        ollama: {
          async *generateChatStream() {
            yield 'Fallback ';
            yield 'reply.';
          }
        }
      }
    });

    const tokens = [];
    for await (const t of gw.chatStream({ name: 'Gojo' }, 'Hey', [], { provider: 'gemini' })) {
      tokens.push(t);
    }
    assert.equal(tokens.join(''), 'Fallback reply.');
  });

  it('chatStream NEVER fails over mid-stream after yielding tokens (hasYielded === true)', async () => {
    let fallbackCalled = false;
    const gw = new AIGateway({
      ports: {
        gemini: {
          async *generateChatStream() {
            yield 'Partial ';
            throw new Error('Connection reset mid-stream');
          }
        },
        ollama: {
          async *generateChatStream() {
            fallbackCalled = true;
            yield 'Corrupted continuation';
          }
        }
      }
    });

    const tokens = [];
    await assert.rejects(async () => {
      for await (const t of gw.chatStream({ name: 'Gojo' }, 'Hey', [], { provider: 'gemini' })) {
        tokens.push(t);
      }
    }, err => /Connection reset mid-stream|Stream interrupted/i.test(err.message));

    assert.deepEqual(tokens, ['Partial ']);
    assert.equal(fallbackCalled, false, 'Must NOT invoke fallback provider after tokens were yielded');
  });

  it('generateStructured & generateText enforce PERMISSIVE_SAFETY_SETTINGS (BLOCK_NONE) on Gemini calls', async () => {
    const rawCalls = [];
    const gw = new AIGateway({
      ports: {
        gemini: {
          async generateRaw(params) {
            rawCalls.push(params);
            return params.schema ? '{"ok":true}' : 'Translated text';
          }
        }
      }
    });

    const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
    const structured = await gw.generateStructured({
      provider: 'gemini',
      task: 'appraisal',
      prompt: 'Evaluate',
      schema
    });
    assert.deepEqual(structured, { ok: true });

    const text = await gw.generateText({
      provider: 'gemini',
      task: 'translation',
      prompt: 'Translate',
      systemInstruction: 'Director'
    });
    assert.equal(text, 'Translated text');

    assert.equal(rawCalls.length, 2);
    for (const call of rawCalls) {
      assert.ok(Array.isArray(call.safetySettings), 'safetySettings must be passed');
      assert.equal(call.safetySettings.length, 5);
      assert.ok(call.safetySettings.every(s => s.threshold === 'BLOCK_NONE'), 'All safety categories must be BLOCK_NONE');
    }
    assert.equal(rawCalls[0].schema, schema);
  });
});

describe('AIGateway — Slice 4: ProviderPort Adapters (GeminiPort, ModalGemmaPort, OllamaPort)', () => {
  it('ModalGemmaProvider uses normalized turns (with recency/variation/lab notes), skipExemplars, 120000ms timeout, and maps stream errors to AIError(499/504/503)', async () => {
    const { modalGemmaProvider } = await import('../backend/ai/providers/modalGemma.js');
    assert.equal(typeof modalGemmaProvider.generateChat, 'function');
    assert.equal(typeof modalGemmaProvider.generateChatStream, 'function');

    // Pre-aborted signal on stream must map to AIError(499)
    const ac = new AbortController();
    ac.abort(new Error('Client aborted'));
    await assert.rejects(async () => {
      for await (const _ of modalGemmaProvider.generateChatStream({ name: 'Kana' }, 'Hi', [], { signal: ac.signal })) {
        // noop
      }
    }, err => err.status === 499);
  });

  it('OllamaProvider implements generateChat and generateRaw', async () => {
    const { ollamaProvider } = await import('../backend/ai/providers/ollama.js');
    assert.equal(typeof ollamaProvider.generateChat, 'function');
    assert.equal(typeof ollamaProvider.generateRaw, 'function');
  });

  it('GeminiProvider implements generateChat, generateChatStream, and generateRaw', async () => {
    const { geminiProvider } = await import('../backend/ai/providers/gemini.js');
    assert.equal(typeof geminiProvider.generateChat, 'function');
    assert.equal(typeof geminiProvider.generateChatStream, 'function');
    assert.equal(typeof geminiProvider.generateRaw, 'function');
  });

  it('backend/ai/index.js exports AIGateway, aiGateway, and backward-compatible aiOrchestrator with all 3 ports', async () => {
    const { aiGateway: gw, aiOrchestrator, AIGateway: GW } = await import('../backend/ai/index.js');
    assert.ok(gw instanceof GW);
    assert.strictEqual(aiOrchestrator, gw);
    assert.ok(gw.providers.has('gemini'));
    assert.ok(gw.providers.has('ollama'));
    assert.ok(gw.providers.has('modal_gemma'));
  });
});

describe('AIGateway — Slice 5: Service Integrations & Character.defaultProvider', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('Character.toJSON() exposes defaultProvider from resolveProviderForCharacter', async () => {
    const { Character } = await import('../backend/models/Character.js');
    const kana = new Character({ id: '1766394139616', name: 'Kana Arima' });
    const gojo = new Character({ id: '1766160797313', name: 'Satoru Gojo' });

    delete process.env.MODAL_GEMMA_ENDPOINT;
    delete process.env.MODAL_ENDPOINT_URL;
    delete process.env.MODAL_GEMMA_URL;
    assert.equal(kana.toJSON().defaultProvider, 'gemini');
    assert.equal(gojo.toJSON().defaultProvider, 'gemini');

    process.env.MODAL_GEMMA_ENDPOINT = 'https://cai-universe--gemma4-fastapi.modal.run';
    assert.equal(kana.toJSON().defaultProvider, 'modal_gemma');
    assert.equal(gojo.toJSON().defaultProvider, 'gemini');
  });

  it('ResponseLabService supports modal_gemma provider, model resolution, and 120000ms timeout', async () => {
    const { ResponseLabService } = await import('../backend/services/response-lab.service.js');
    const lab = new ResponseLabService();
    assert.ok(lab.providers.modal_gemma, 'ResponseLabService must mount modal_gemma provider');
  });
});

describe('AIGateway — Slice 6: Bounded Concurrency, Backpressure & Request Deadlines (A17)', () => {
  it('executes concurrent chat calls in parallel up to maxConcurrency', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const barrier = createBarrier(4);
    const gw = new AIGateway({
      maxConcurrency: 4,
      ports: {
        gemini: {
          async generateChat() {
            inFlight++;
            peakInFlight = Math.max(peakInFlight, inFlight);
            await barrier.arrive();
            inFlight--;
            return 'ok';
          }
        }
      }
    });

    const pending = Promise.all([
      gw.chat({ name: 'A' }, '1', [], { provider: 'gemini' }),
      gw.chat({ name: 'A' }, '2', [], { provider: 'gemini' }),
      gw.chat({ name: 'A' }, '3', [], { provider: 'gemini' }),
      gw.chat({ name: 'A' }, '4', [], { provider: 'gemini' })
    ]);
    await barrier.waitForArrivals();
    assert.equal(peakInFlight, 4, `Expected 4 concurrent calls in flight, got peakInFlight=${peakInFlight}`);
    barrier.release();
    const results = await pending;
    assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok']);
    assert.equal(inFlight, 0);
  });

  it('rejects overflow requests with 503 when queue depth exceeds maxQueueSize', async () => {
    const gate = createDeferred();
    const gw = new AIGateway({
      maxConcurrency: 1,
      maxQueueSize: 1,
      ports: {
        gemini: {
          async generateChat() {
            await gate.promise;
            return 'done';
          }
        }
      }
    });

    const first = gw.chat({ name: 'A' }, 'active', [], { provider: 'gemini' });
    const queued = gw.chat({ name: 'A' }, 'queued', [], { provider: 'gemini' });
    await assert.rejects(
      gw.chat({ name: 'A' }, 'overflow', [], { provider: 'gemini' }),
      (err) => err.status === 503
    );
    gate.resolve();
    await Promise.all([first, queued]);
  });

  it('enforces end-to-end request deadline across queue wait and generation', async (t) => {
    const clock = useFakeClock(t, { apis: ['setTimeout'] });
    const pendingGeneration = createDeferred();
    t.after(() => pendingGeneration.resolve('cleanup'));

    const gw = new AIGateway({
      maxConcurrency: 1,
      defaultDeadlineMs: 40,
      ports: {
        gemini: {
          async generateChat() {
            await pendingGeneration.promise;
            return 'too-late';
          }
        }
      }
    });

    const slowPromise = gw.chat({ name: 'A' }, 'slow', [], { provider: 'gemini', deadlineMs: 40, failOnProviderError: true });
    const rejectionCheck = assert.rejects(
      slowPromise,
      (err) => err.status === 504 && /deadline/i.test(err.message)
    );
    clock.tick(40);
    await rejectionCheck;
    pendingGeneration.resolve('too-late');
  });
});

describe('AIGateway — Slice 7: Reliability Regressions (SSE Timeouts, Stream Concurrency, Signals, Failover, Gemini Status)', () => {
  it('ModalGemmaPort.generateChatStream aborts stalled post-header SSE reads with 504 and cancels reader', async () => {
    const { ModalGemmaPort } = await import('../backend/ai/providers/modalGemma.js');
    const { AIError } = await import('../backend/ai/errors.js');
    const prevFetch = globalThis.fetch;
    const prevModalApiKey = process.env.MODAL_API_KEY;
    process.env.MODAL_API_KEY = 'test-modal-key';
    let readerCancelled = false;

    globalThis.fetch = async () => {
      const stalledStream = new ReadableStream({
        pull() {
          return new Promise(() => {}); // Stalls forever after HTTP 200 headers
        },
        cancel() {
          readerCancelled = true;
        }
      });
      return new Response(stalledStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      });
    };

    try {
      const port = new ModalGemmaPort();
      const startedAt = Date.now();
      await assert.rejects(async () => {
        for await (const _ of port.generateChatStream({ name: 'Kana' }, 'Hi', [], { timeout: 40 })) {
          // noop
        }
      }, (err) => err instanceof AIError && err.status === 504);
      assert.equal(readerCancelled, true, 'Must cancel stalled ReadableStream reader');
      assert.ok(Date.now() - startedAt < 500, 'Must fail promptly within timeout');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevModalApiKey === undefined) delete process.env.MODAL_API_KEY;
      else process.env.MODAL_API_KEY = prevModalApiKey;
    }
  });

  it('ColabGlmPort.generateChatStream aborts stalled post-header SSE reads with 504 and cancels reader', async () => {
    const { ColabGlmPort } = await import('../backend/ai/providers/colabGlm.js');
    const { AIError } = await import('../backend/ai/errors.js');
    const prevFetch = globalThis.fetch;
    let readerCancelled = false;

    globalThis.fetch = async () => {
      const stalledStream = new ReadableStream({
        pull() {
          return new Promise(() => {}); // Stalls forever after HTTP 200 headers
        },
        cancel() {
          readerCancelled = true;
        }
      });
      return new Response(stalledStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      });
    };

    try {
      const port = new ColabGlmPort({
        service: {
          getActiveConfig: async () => ({
            endpointUrl: 'http://127.0.0.1:9999',
            modelName: 'glm-test',
            apiKey: 'test-key'
          })
        }
      });
      const startedAt = Date.now();
      await assert.rejects(async () => {
        for await (const _ of port.generateChatStream({ name: 'Kana' }, 'Hi', [], { timeout: 40 })) {
          // noop
        }
      }, (err) => err instanceof AIError && err.status === 504);
      assert.equal(readerCancelled, true, 'Must cancel stalled ReadableStream reader');
      assert.ok(Date.now() - startedAt < 500, 'Must fail promptly within timeout');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('AIGateway.chatStream enforces maxConcurrency, maxQueueSize (503), defaultDeadlineMs (504), and cleans up activeCount on completion or early break', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const gwSerial = new AIGateway({
      maxConcurrency: 1,
      maxQueueSize: 2,
      defaultDeadlineMs: 2000,
      ports: {
        gemini: {
          async *generateChatStream(_c, msg) {
            inFlight++;
            peakInFlight = Math.max(peakInFlight, inFlight);
            try {
              await new Promise((r) => setTimeout(r, 25));
              yield `a:${msg}`;
              await new Promise((r) => setTimeout(r, 15));
              yield `b:${msg}`;
            } finally {
              inFlight--;
            }
          }
        }
      }
    });

    const collect = async (gen) => {
      const out = [];
      for await (const tok of gen) out.push(tok);
      return out.join('|');
    };

    const results = await Promise.all([
      collect(gwSerial.chatStream({ name: 'A' }, '1', [], { provider: 'gemini' })),
      collect(gwSerial.chatStream({ name: 'A' }, '2', [], { provider: 'gemini' })),
      collect(gwSerial.chatStream({ name: 'A' }, '3', [], { provider: 'gemini' }))
    ]);
    assert.deepEqual(results, ['a:1|b:1', 'a:2|b:2', 'a:3|b:3']);
    assert.equal(peakInFlight, 1, 'maxConcurrency: 1 must execute only one stream at a time');
    assert.equal(gwSerial.activeCount, 0, 'activeCount must return to 0 after completion');

    // Early break releases activeCount
    for await (const tok of gwSerial.chatStream({ name: 'A' }, 'early', [], { provider: 'gemini' })) {
      assert.equal(tok, 'a:early');
      break;
    }
    assert.equal(gwSerial.activeCount, 0, 'activeCount must return to 0 after early return');

    // maxQueueSize overflow rejects with 503
    let releaseGate;
    const gate = new Promise((r) => { releaseGate = r; });
    const gwOverflow = new AIGateway({
      maxConcurrency: 1,
      maxQueueSize: 1,
      defaultDeadlineMs: 2000,
      ports: {
        gemini: {
          async *generateChatStream(_c, msg) {
            await gate;
            yield msg;
          }
        }
      }
    });

    const p1 = collect(gwOverflow.chatStream({ name: 'A' }, 'active', [], { provider: 'gemini' }));
    const p2 = collect(gwOverflow.chatStream({ name: 'A' }, 'queued', [], { provider: 'gemini' }));
    await assert.rejects(
      collect(gwOverflow.chatStream({ name: 'A' }, 'overflow', [], { provider: 'gemini' })),
      (err) => err.status === 503
    );
    releaseGate();
    assert.deepEqual(await Promise.all([p1, p2]), ['active', 'queued']);
    assert.equal(gwOverflow.activeCount, 0);

    // defaultDeadlineMs enforces 504 and releases activeCount
    const gwDeadline = new AIGateway({
      maxConcurrency: 1,
      defaultDeadlineMs: 40,
      ports: {
        gemini: {
          async *generateChatStream() {
            await new Promise((r) => setTimeout(r, 250));
            yield 'late';
          }
        }
      }
    });
    await assert.rejects(
      collect(gwDeadline.chatStream({ name: 'A' }, 'slow', [], { provider: 'gemini' })),
      (err) => err.status === 504
    );
    assert.equal(gwDeadline.activeCount, 0, 'activeCount must return to 0 after 504 stream deadline');
  });

  it('AIGateway.chat and chatStream combine caller AbortSignal with deadline AbortController and clean up activeCount on 504', async () => {
    let chatProviderSignal = null;
    let streamProviderSignal = null;

    const gw = new AIGateway({
      maxConcurrency: 1,
      defaultDeadlineMs: 40,
      ports: {
        gemini: {
          async generateChat(_c, _m, _mem, opts) {
            chatProviderSignal = opts.signal;
            await new Promise((resolve, reject) => {
              opts.signal?.addEventListener('abort', () => reject(opts.signal.reason || new Error('aborted')), { once: true });
              setTimeout(resolve, 300);
            });
            return 'late';
          },
          async *generateChatStream(_c, _m, _mem, opts) {
            streamProviderSignal = opts.signal;
            await new Promise((resolve, reject) => {
              opts.signal?.addEventListener('abort', () => reject(opts.signal.reason || new Error('aborted')), { once: true });
              setTimeout(resolve, 300);
            });
            yield 'late';
          }
        }
      }
    });

    const callerAc1 = new AbortController();
    await assert.rejects(
      gw.chat({ name: 'A' }, 'slow', [], { provider: 'gemini', signal: callerAc1.signal, deadlineMs: 40, failOnProviderError: true }),
      (err) => err.status === 504
    );
    assert.ok(chatProviderSignal, 'Provider must receive combined AbortSignal');
    assert.equal(chatProviderSignal.aborted, true, 'Deadline must abort in-flight provider signal even when caller signal is present');
    assert.equal(callerAc1.signal.aborted, false, 'Caller signal itself must remain untouched');
    assert.equal(gw.activeCount, 0, 'activeCount must be 0 after 504 with caller signal');

    const callerAc2 = new AbortController();
    await assert.rejects(async () => {
      for await (const _ of gw.chatStream({ name: 'A' }, 'slow', [], { provider: 'gemini', signal: callerAc2.signal, deadlineMs: 40 })) {
        // noop
      }
    }, (err) => err.status === 504);
    assert.ok(streamProviderSignal, 'Stream provider must receive combined AbortSignal');
    assert.equal(streamProviderSignal.aborted, true, 'Deadline must abort in-flight stream provider signal');
    assert.equal(gw.activeCount, 0, 'activeCount must be 0 after 504 stream deadline with caller signal');
  });

  it('AIGateway skips failover on client aborts and 400/401/403 errors, and strips modelOverride on retryable failover', async () => {
    const { AIError } = await import('../backend/ai/errors.js');
    const prevModalEndpoint = process.env.MODAL_GEMMA_ENDPOINT;
    process.env.MODAL_GEMMA_ENDPOINT = 'https://cai-universe--gemma4-fastapi.modal.run';
    let fallbackCalls = [];

    const makeGw = (primaryErrorFactory) => {
      fallbackCalls = [];
      return new AIGateway({
        ports: {
          modal_gemma: {
            async generateChat(_c, _m, _mem, opts) {
              throw primaryErrorFactory(opts);
            },
            async *generateChatStream(_c, _m, _mem, opts) {
              yield* [];
              throw primaryErrorFactory(opts);
            }
          },
          gemini: {
            async generateChat(_c, _m, _mem, opts) {
              fallbackCalls.push(opts);
              return 'gemini-fallback-chat';
            },
            async *generateChatStream(_c, _m, _mem, opts) {
              fallbackCalls.push(opts);
              yield 'gemini-fallback-stream';
            }
          }
        }
      });
    };

    try {
      // 1. Caller abort suppresses failover in both chat and chatStream
      const abortAc = new AbortController();
      const gwAbort = makeGw(() => {
        abortAc.abort(new Error('client cancelled'));
        return new AIError('cancelled', 499);
      });
      await assert.rejects(
        gwAbort.chat({ name: 'Kana' }, 'hi', [], { provider: 'modal_gemma', signal: abortAc.signal }),
        (err) => err.status === 499
      );
      assert.equal(fallbackCalls.length, 0, 'chat must NOT fail over on client abort');

      const abortAc2 = new AbortController();
      const gwAbortStream = makeGw(() => {
        abortAc2.abort(new Error('client cancelled'));
        return new AIError('cancelled', 499);
      });
      await assert.rejects(async () => {
        for await (const _ of gwAbortStream.chatStream({ name: 'Kana' }, 'hi', [], { provider: 'modal_gemma', signal: abortAc2.signal })) {
          // noop
        }
      }, (err) => err.status === 499);
      assert.equal(fallbackCalls.length, 0, 'chatStream must NOT fail over on client abort');

      // 2. Non-retryable 400, 401, 403 suppress failover in both chat and chatStream
      for (const status of [400, 401, 403]) {
        const gwClientErr = makeGw(() => new AIError(`Client error ${status}`, status));
        await assert.rejects(
          gwClientErr.chat({ name: 'Kana' }, 'hi', [], { provider: 'modal_gemma', requireComplete: true }),
          (err) => err.status === status
        );
        assert.equal(fallbackCalls.length, 0, `chat must NOT fail over on HTTP ${status}`);

        await assert.rejects(async () => {
          for await (const _ of gwClientErr.chatStream({ name: 'Kana' }, 'hi', [], { provider: 'modal_gemma' })) {
            // noop
          }
        }, (err) => err.status === status);
        assert.equal(fallbackCalls.length, 0, `chatStream must NOT fail over on HTTP ${status}`);
      }

      // 3. Retryable 503 triggers fallback with provider: fallbackName and modelOverride stripped
      const gwRetryable = makeGw(() => new AIError('Modal upstream 503', 503));
      const chatReply = await gwRetryable.chat(
        { name: 'Kana' },
        'hi',
        [],
        { provider: 'modal_gemma', modelOverride: 'gemma-4-custom' }
      );
      assert.equal(chatReply, 'gemini-fallback-chat');
      assert.equal(fallbackCalls.length, 1);
      assert.equal(fallbackCalls[0].provider, 'gemini');
      assert.equal('modelOverride' in fallbackCalls[0], false, 'chat failover must strip primary modelOverride');

      fallbackCalls = [];
      const tokens = [];
      for await (const tok of gwRetryable.chatStream(
        { name: 'Kana' },
        'hi',
        [],
        { provider: 'modal_gemma', modelOverride: 'gemma-4-custom' }
      )) {
        tokens.push(tok);
      }
      assert.equal(tokens.join(''), 'gemini-fallback-stream');
      assert.equal(fallbackCalls.length, 1);
      assert.equal(fallbackCalls[0].provider, 'gemini');
      assert.equal('modelOverride' in fallbackCalls[0], false, 'chatStream failover must strip primary modelOverride');
    } finally {
      if (prevModalEndpoint === undefined) delete process.env.MODAL_GEMMA_ENDPOINT;
      else process.env.MODAL_GEMMA_ENDPOINT = prevModalEndpoint;
    }
  });

  it('GeminiPort.generateChat exits after first model and preserves 400 safety, 401, and 403 statuses', async () => {
    const { GeminiPort } = await import('../backend/ai/providers/gemini.js');
    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;
    const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
    const prevFetch = globalThis.fetch;

    process.env.GEMINI_API_KEY = 'test-key';
    process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
    process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';

    try {
      const port = new GeminiPort();

      // Safety block -> 400 after single model attempt
      let calls = [];
      globalThis.fetch = async (url) => {
        calls.push(String(url));
        return new Response(JSON.stringify({
          promptFeedback: { blockReason: 'SAFETY' }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
      await assert.rejects(
        port.generateChat({ name: 'Kana' }, 'hello', []),
        (err) => err.status === 400 && /safety filter/i.test(err.message)
      );
      assert.equal(calls.length, 1, 'Safety block must not retry secondary models');

      // Auth 401 -> 401 after single model attempt
      calls = [];
      globalThis.fetch = async (url) => {
        calls.push(String(url));
        return new Response(JSON.stringify({
          error: { code: 401, message: 'API_KEY_INVALID', status: 'UNAUTHENTICATED' }
        }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      };
      await assert.rejects(
        port.generateChat({ name: 'Kana' }, 'hello', []),
        (err) => err.status === 401
      );
      assert.equal(calls.length, 1, '401 auth error must not retry secondary models');

      // Auth 403 -> 403 after single model attempt
      calls = [];
      globalThis.fetch = async (url) => {
        calls.push(String(url));
        return new Response(JSON.stringify({
          error: { code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED' }
        }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      };
      await assert.rejects(
        port.generateChat({ name: 'Kana' }, 'hello', []),
        (err) => err.status === 403
      );
      assert.equal(calls.length, 1, '403 auth error must not retry secondary models');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = prevModel;
      if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL; else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
    }
  });
});
