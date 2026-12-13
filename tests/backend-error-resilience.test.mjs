import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { authService } from '../backend/services/auth.service.js';
import { requireAuth, requireAdmin } from '../backend/middlewares/auth.js';
import { ApplicationServer } from '../backend/app.js';
import { ChatController, createSseStreamWriter } from '../backend/controllers/chat.controller.js';
import { ChatSession } from '../backend/models/ChatSession.js';
import { Character } from '../backend/models/Character.js';
import { Story } from '../backend/models/Story.js';
import { relationshipService } from '../backend/services/relationship.service.js';
import { AIGateway } from '../backend/ai/ai-gateway.js';
import { MemoryClient } from '../backend/ai/memory/memoryClient.js';

function createMockRes() {
  return {
    statusCode: 200,
    headersSent: false,
    body: null,
    redirectedTo: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.headersSent = true;
      return this;
    },
    redirect(target) {
      this.redirectedTo = target;
      this.headersSent = true;
      return this;
    }
  };
}

describe('Auth middleware async rejection propagation', () => {
  it('requireAuth forwards rejected getUserFromToken to next(err)', async () => {
    const original = authService.getUserFromToken;
    const dbError = new Error('DB lookup failed');
    authService.getUserFromToken = async () => {
      throw dbError;
    };

    try {
      const req = { headers: { authorization: 'Bearer test-token' } };
      const res = createMockRes();
      const nextCalls = [];
      await requireAuth(req, res, (err) => {
        nextCalls.push(err);
      });

      assert.equal(nextCalls.length, 1);
      assert.equal(nextCalls[0], dbError);
      assert.equal(res.body, null);
    } finally {
      authService.getUserFromToken = original;
    }
  });

  it('requireAdmin forwards rejected getUserFromToken to next(err) exactly once', async () => {
    const original = authService.getUserFromToken;
    const dbError = new Error('Admin token verification failed');
    authService.getUserFromToken = async () => {
      throw dbError;
    };

    try {
      const req = { headers: { authorization: 'Bearer admin-token' } };
      const res = createMockRes();
      const nextCalls = [];
      await requireAdmin(req, res, (err) => {
        nextCalls.push(err);
      });

      assert.equal(nextCalls.length, 1);
      assert.equal(nextCalls[0], dbError);
      assert.equal(res.body, null);
    } finally {
      authService.getUserFromToken = original;
    }
  });

  it('requireAuth and requireAdmin preserve 401, 403, and happy-path behavior', async () => {
    const original = authService.getUserFromToken;
    authService.getUserFromToken = async (token) => {
      if (token === 'user-tok') return { id: 'u1', role: 'user' };
      if (token === 'admin-tok') return { id: 'a1', role: 'admin' };
      return null;
    };

    try {
      // Unauthenticated -> 401
      const res401 = createMockRes();
      let nextCalled = false;
      await requireAuth({ headers: {} }, res401, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res401.statusCode, 401);

      // Authenticated non-admin -> 403 on requireAdmin
      const res403 = createMockRes();
      nextCalled = false;
      await requireAdmin({ headers: { authorization: 'Bearer user-tok' } }, res403, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res403.statusCode, 403);

      // Authenticated admin -> next()
      const resAdmin = createMockRes();
      nextCalled = false;
      await requireAdmin({ headers: { authorization: 'Bearer admin-tok' } }, resAdmin, (err) => {
        assert.equal(err, undefined);
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
    } finally {
      authService.getUserFromToken = original;
    }
  });
});

describe('Express requireAdminWebAccess & global error handler resilience', () => {
  it('requireAdminWebAccess forwards getUserFromToken rejection to global error handler without hanging', async () => {
    const original = authService.getUserFromToken;
    authService.getUserFromToken = async () => {
      throw new Error('Auth store unreachable');
    };

    const server = new ApplicationServer({ staticWebDir: null });

    try {
      const httpServer = server.start(0);
      await once(httpServer, 'listening');
      const { port } = httpServer.address();

      const response = await fetch(`http://127.0.0.1:${port}/admin`, {
        headers: {
          Authorization: 'Bearer broken-token',
          Accept: 'application/json'
        }
      });
      assert.equal(response.status, 500);
      const body = await response.json();
      assert.deepEqual(body, {
        error: {
          message: 'Internal server error',
          code: 500
        }
      });
    } finally {
      authService.getUserFromToken = original;
      await server.stop();
    }
  });

  it('global error handler safely handles primitive/null errors and delegates when res.headersSent is true', async () => {
    const server = new ApplicationServer({ staticWebDir: null });
    try {
      const router = server.app.router || server.app._router;
      const errorLayer = router.stack.find(
        (layer) => typeof layer.handle === 'function' && layer.handle.length === 4
      );
      assert.ok(errorLayer, 'Global 4-arg Express error handler should be registered');
      const errorHandler = errorLayer.handle;

      // 1. Primitive string error
      const resStr = createMockRes();
      let delegated = null;
      errorHandler('primitive failure', { url: '/api/test', method: 'GET' }, resStr, (err) => {
        delegated = err;
      });
      assert.equal(delegated, null);
      assert.equal(resStr.statusCode, 500);
      assert.deepEqual(resStr.body, {
        error: { message: 'Internal server error', code: 500 }
      });

      // 2. Null error
      const resNull = createMockRes();
      errorHandler(null, { url: '/api/test', method: 'GET' }, resNull, () => {});
      assert.equal(resNull.statusCode, 500);
      assert.deepEqual(resNull.body, {
        error: { message: 'Internal server error', code: 500 }
      });

      // 3. Post-header error delegates to next(error) and does not call res.status().json()
      const postHeaderErr = new Error('Stream failed after headers');
      let statusCalled = false;
      const resSent = {
        headersSent: true,
        status() {
          statusCalled = true;
          throw new Error('ERR_HTTP_HEADERS_SENT');
        },
        json() {
          throw new Error('ERR_HTTP_HEADERS_SENT');
        }
      };
      let forwardedErr = null;
      errorHandler(postHeaderErr, { url: '/api/chat', method: 'POST' }, resSent, (err) => {
        forwardedErr = err;
      });
      assert.equal(statusCalled, false);
      assert.equal(forwardedErr, postHeaderErr);
    } finally {
      await server.stop();
    }
  });
});

describe('SSE stream writer & client disconnect abort resilience', () => {
  it('createSseStreamWriter catches throwing keepalive/write/end calls and cleans up idempotently', () => {
    let cleared = 0;
    let tickFn = null;
    let writeCount = 0;
    const emitter = new EventEmitter();

    const res = {
      headers: {},
      headersSent: false,
      ended: false,
      writableEnded: false,
      destroyed: false,
      setHeader(k, v) { this.headers[k] = v; },
      flushHeaders() { this.headersSent = true; },
      write() {
        writeCount += 1;
        if (writeCount >= 2) {
          throw new Error('EPIPE broken pipe');
        }
      },
      end() {
        throw new Error('EPIPE on end');
      },
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      removeListener: emitter.removeListener.bind(emitter)
    };

    const sse = createSseStreamWriter(res, {
      keepaliveMs: 1000,
      setIntervalFn: (fn) => {
        tickFn = fn;
        return { id: 42, unref() {} };
      },
      clearIntervalFn: () => {
        cleared += 1;
      }
    });

    sse.start();
    assert.equal(writeCount, 1);
    assert.equal(emitter.listenerCount('close'), 1);

    // Keepalive write throws -> caught, cleanup invoked, interval cleared
    assert.doesNotThrow(() => tickFn());
    assert.equal(cleared, 1);
    assert.equal(emitter.listenerCount('close'), 0);

    // Subsequent writeEvent and end calls do not throw and cleanup remains idempotent
    assert.doesNotThrow(() => sse.writeEvent({ token: 'late' }));
    assert.doesNotThrow(() => sse.end());
    assert.doesNotThrow(() => sse.cleanup());
    assert.equal(cleared, 1);
  });

  it('sendChatMessage aborts character stream on client close, skips fallback, emits no SSE error frame, and removes close listener', async () => {
    const character = new Character({ id: 'char_abort', name: 'Frieren', personality: 'Calm mage.' });
    const session = new ChatSession({ id: 'sess_abort', userId: 'user_1', characterId: 'char_abort' });
    session.addMessage({ role: 'model', content: 'Hello.' });

    let receivedSignal = null;
    let fallbackChatCalled = false;

    const emitter = new EventEmitter();
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      ended: false,
      writableEnded: false,
      events: [],
      setHeader(k, v) { this.headers[k] = v; },
      flushHeaders() { this.headersSent = true; },
      write(chunk) { this.events.push(chunk); },
      end() { this.ended = true; this.writableEnded = true; },
      status(n) { this.statusCode = n; return this; },
      json(v) { this.body = v; return this; },
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      removeListener: emitter.removeListener.bind(emitter),
      emit: emitter.emit.bind(emitter)
    };

    const ctrl = new ChatController(
      {
        findById: async () => session,
        findAll: async () => [session],
        appendMessages: async () => {}
      },
      {
        findById: async () => character,
        incrementInteractions: async () => {}
      },
      {
        findById: async () => null,
        findDefault: async () => null
      },
      {
        retrieveRelevantMemories: async () => [],
        getSessionStorySummary: async () => '',
        detectAndStoreFromTurn: async () => {},
        updateRollingStorySummary: async () => null
      },
      {
        async *chatStream(_char, _msg, _hist, opts) {
          yield* [];
          receivedSignal = opts.signal;
          assert.ok(receivedSignal instanceof AbortSignal);
          assert.equal(receivedSignal.aborted, false);
          // Simulate client disconnect mid-stream before response ends
          res.emit('close');
          assert.equal(receivedSignal.aborted, true);
          throw new Error('Stream aborted');
        },
        async chat() {
          fallbackChatCalled = true;
          return 'Should never run';
        }
      },
      relationshipService,
      { appraise: async () => null }
    );

    const req = {
      user: { id: 'user_1' },
      params: { sessionId: 'sess_abort' },
      query: { stream: 'true' },
      headers: {},
      body: { charId: 'char_abort', sessionId: 'sess_abort', message: 'Hello?' }
    };

    await ctrl.sendChatMessage(req, res);

    assert.ok(receivedSignal?.aborted, 'AbortSignal should be aborted on client close');
    assert.equal(fallbackChatCalled, false, 'Non-streaming AI fallback must not run on client abort');
    assert.doesNotMatch(res.events.join(''), /"error":/, 'Must not emit an SSE error frame on client abort');
    assert.equal(emitter.listenerCount('close'), 0, 'All close listeners must be cleaned up in finally');
  });

  it('sendChatMessage aborts story stream on client close, skips fallback, and emits no SSE error frame', async () => {
    const story = new Story({
      id: 'story_abort',
      title: 'Moonlit Keep',
      worldPremise: 'A quiet fortress.',
      arcs: [{ id: 'arc_1', title: 'Arrival', startingScene: 'The gate opens.' }],
      cast: []
    });
    const session = new ChatSession({
      id: 'sess_story_abort',
      userId: 'user_1',
      characterId: null,
      mode: 'story',
      storyId: 'story_abort',
      title: 'Moonlit Keep'
    });
    session.addMessage({ role: 'model', content: 'The gate opens.' });

    let receivedSignal = null;
    let fallbackChatCalled = false;

    const emitter = new EventEmitter();
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      ended: false,
      writableEnded: false,
      events: [],
      setHeader(k, v) { this.headers[k] = v; },
      flushHeaders() { this.headersSent = true; },
      write(chunk) { this.events.push(chunk); },
      end() { this.ended = true; this.writableEnded = true; },
      status(n) { this.statusCode = n; return this; },
      json(v) { this.body = v; return this; },
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      removeListener: emitter.removeListener.bind(emitter),
      emit: emitter.emit.bind(emitter)
    };

    const ctrl = new ChatController(
      {
        findById: async () => session,
        findAllByStory: async () => [session],
        appendMessages: async () => {}
      },
      { findById: async () => null },
      {
        findById: async () => null,
        findDefault: async () => null
      },
      {
        retrieveRelevantMemories: async () => [],
        getSessionStorySummary: async () => ''
      },
      {
        async *chatStream(_subject, _msg, _hist, opts) {
          yield* [];
          receivedSignal = opts.signal;
          res.emit('close');
          throw new Error('Story stream aborted');
        },
        async chat() {
          fallbackChatCalled = true;
          return 'Should never run';
        }
      },
      relationshipService,
      { appraise: async () => null }
    );
    ctrl.pipeline.storiesRepo = {
      findById: async () => story,
      findMemoriesBySession: async () => []
    };
    ctrl.pipeline.storyDirector = {
      initStoryState: () => ({ turnIndex: 0, turnsSinceLastBeat: 0, activeEvents: [] }),
      parseStoryCommand: () => null,
      evaluateStoryBeat: async ({ storyState }) => ({
        storyState,
        directorBeat: { beatType: 'none' },
        deterministicRecap: null
      })
    };

    const req = {
      user: { id: 'user_1' },
      params: { sessionId: 'sess_story_abort' },
      query: { stream: 'true' },
      headers: {},
      body: { storyId: 'story_abort', sessionId: 'sess_story_abort', message: 'Step inside.' }
    };

    await ctrl.sendChatMessage(req, res);

    assert.ok(receivedSignal?.aborted);
    assert.equal(fallbackChatCalled, false);
    assert.doesNotMatch(res.events.join(''), /"error":/);
    assert.equal(emitter.listenerCount('close'), 0);
  });

  it('AIGateway.chatStream skips fallback provider when caller AbortSignal is aborted', async () => {
    let fallbackCalled = false;
    const controller = new AbortController();

    const gateway = new AIGateway({
      ports: {
        gemini: {
          async *generateChatStream(_char, _msg, _mem, opts) {
            yield* [];
            controller.abort(new Error('Client disconnected'));
            assert.equal(opts.signal.aborted, true);
            throw opts.signal.reason;
          }
        },
        ollama: {
          async *generateChatStream() {
            fallbackCalled = true;
            yield 'fallback';
          }
        }
      }
    });

    await assert.rejects(
      async () => {
        for await (const _chunk of gateway.chatStream(
          { name: 'Frieren' },
          'Hi',
          [],
          { provider: 'gemini', signal: controller.signal }
        )) {
          // no-op
        }
      },
      (err) =>
        err?.status === 499 &&
        /AI request cancelled by client/.test(err?.message) &&
        /Client disconnected/.test(String(err?.originalError?.message || ''))
    );

    assert.equal(fallbackCalled, false);
  });
});

describe('MemoryClient Python spawner error & timeout cleanup', () => {
  function createFakeChild({ killThrows = false } = {}) {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.killCount = 0;
    proc.kill = () => {
      proc.killCount += 1;
      if (killThrows) {
        throw new Error('ESRCH process already exited');
      }
    };
    return proc;
  }

  it('handles pythonProcess error event without crashing and resets process state', async () => {
    const fakeProc = createFakeChild();
    const client = new MemoryClient({
      spawnFn: () => {
        queueMicrotask(() => fakeProc.emit('error', new Error('spawn ENOENT')));
        return fakeProc;
      },
      hasPythonRuntimeFn: async () => true
    });
    client.checkHealth = async () => false;
    client.waitForService = async () => {
      throw new Error('Python memory service timeout');
    };

    await client.startService();

    assert.equal(client.pythonProcess, null);
    assert.equal(client.isRunning, false);
    assert.ok(client.lastHealthCheckFailedAt > 0);
  });

  it('kills spawned process via stopService when waitForService times out', async () => {
    const fakeProc = createFakeChild();
    const client = new MemoryClient({
      spawnFn: () => fakeProc,
      hasPythonRuntimeFn: async () => true
    });
    client.checkHealth = async () => false;
    client.waitForService = async () => {
      throw new Error('Python memory service timeout');
    };

    await client.startService();

    assert.equal(fakeProc.killCount, 1);
    assert.equal(client.pythonProcess, null);
    assert.equal(client.isRunning, false);
  });

  it('stopService is idempotent and catches errors thrown by kill()', () => {
    const fakeProc = createFakeChild({ killThrows: true });
    const client = new MemoryClient();
    client.pythonProcess = fakeProc;
    client.isRunning = true;

    assert.doesNotThrow(() => client.stopService());
    assert.equal(fakeProc.killCount, 1);
    assert.equal(client.pythonProcess, null);
    assert.equal(client.isRunning, false);

    // Repeated calls are safe no-ops
    assert.doesNotThrow(() => client.stopService());
    assert.equal(fakeProc.killCount, 1);
  });
});
