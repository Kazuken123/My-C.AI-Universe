import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { memoryClient } from '../backend/ai/memory/memoryClient.js';

let server;
let baseUrl;
let stubState;

function resetStubState() {
  stubState = {
    healthStatus: 200,
    healthCalls: 0,
    addStatus: 200,
    lastAddBody: null,
    retrieveStatus: 200,
    lastRetrieveBody: null,
    deleteStatus: 200,
    lastDeletePath: null
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

describe('MemoryClient lifecycle and CRUD', () => {
  const origServiceUrl = memoryClient.serviceUrl;
  const origCooldown = memoryClient.healthCheckCooldownMs;
  const origTimeout = memoryClient.requestTimeoutMs;

  before(async () => {
    resetStubState();
    server = http.createServer(async (req, res) => {
      if (req.url === '/health') {
        stubState.healthCalls++;
        res.writeHead(stubState.healthStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: stubState.healthStatus === 200 }));
        return;
      }
      if (req.url === '/memories' && req.method === 'POST') {
        stubState.lastAddBody = await readJsonBody(req);
        res.writeHead(stubState.addStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ memory_id: 'mem_42' }));
        return;
      }
      if (req.url === '/memories/retrieve' && req.method === 'POST') {
        stubState.lastRetrieveBody = await readJsonBody(req);
        res.writeHead(stubState.retrieveStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ memories: [{ id: 'mem_42', content: 'Likes baking soda' }] }));
        return;
      }
      if (req.url.startsWith('/memories/') && req.method === 'DELETE') {
        stubState.lastDeletePath = req.url;
        res.writeHead(stubState.deleteStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deleted: stubState.deleteStatus === 200 }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    resetStubState();
    memoryClient.serviceUrl = baseUrl;
    memoryClient.isRunning = false;
    memoryClient.lastHealthCheckFailedAt = 0;
    memoryClient.healthCheckCooldownMs = 30000;
    memoryClient.requestTimeoutMs = 1500;
    memoryClient.pythonProcess = null;
  });

  after(async () => {
    memoryClient.stopService();
    memoryClient.serviceUrl = origServiceUrl;
    memoryClient.healthCheckCooldownMs = origCooldown;
    memoryClient.requestTimeoutMs = origTimeout;
    await new Promise((resolve) => server.close(resolve));
  });

  it('checkHealth verifies loopback service and respects failure cooldown unless forced', async () => {
    assert.equal(await memoryClient.checkHealth(true), true);
    assert.equal(memoryClient.isRunning, true);

    stubState.healthStatus = 503;
    assert.equal(await memoryClient.checkHealth(true), false);
    assert.equal(memoryClient.isRunning, false);

    const callsBeforeCooldown = stubState.healthCalls;
    // Within cooldown -> returns false without hitting /health
    assert.equal(await memoryClient.checkHealth(false), false);
    assert.equal(stubState.healthCalls, callsBeforeCooldown);

    // Forced check bypasses cooldown
    stubState.healthStatus = 200;
    assert.equal(await memoryClient.checkHealth(true), true);
    assert.equal(stubState.healthCalls, callsBeforeCooldown + 1);
  });

  it('addMemory normalizes metadata, filters invalid/story_summary inputs, and handles HTTP errors', async () => {
    assert.equal(await memoryClient.addMemory('', 'c1'), null);
    assert.equal(await memoryClient.addMemory('fact', ''), null);
    assert.equal(await memoryClient.addMemory('summary', 'c1', { source: 'story_summary' }), null);

    const id = await memoryClient.addMemory('  Loves acting  ', 'char_1', {
      id: 'm_1',
      sessionId: 'sess_1',
      tag: 'canon'
    });
    assert.equal(id, 'mem_42');
    assert.equal(stubState.lastAddBody.content, 'Loves acting');
    assert.equal(stubState.lastAddBody.character_id, 'char_1');
    assert.equal(stubState.lastAddBody.session_id, 'sess_1');
    assert.equal(stubState.lastAddBody.source, 'conversation');
    assert.equal(stubState.lastAddBody.metadata.tag, 'canon');

    // Non-ok response returns null
    stubState.addStatus = 500;
    assert.equal(await memoryClient.addMemory('fact', 'char_1'), null);
  });

  it('retrieveMemories clamps topK/threshold and deleteMemory URL-encodes IDs and handles failures', async () => {
    assert.equal(await memoryClient.retrieveMemories('', 'char_1'), null);

    const memories = await memoryClient.retrieveMemories('acting', 'char_1', 99, 2.5, 'sess_1');
    assert.deepEqual(memories, [{ id: 'mem_42', content: 'Likes baking soda' }]);
    assert.equal(stubState.lastRetrieveBody.top_k, 20);
    assert.equal(stubState.lastRetrieveBody.threshold, 1);
    assert.equal(stubState.lastRetrieveBody.session_id, 'sess_1');

    // deleteMemory
    assert.equal(await memoryClient.deleteMemory(''), false);
    assert.equal(await memoryClient.deleteMemory(123), false);

    assert.equal(await memoryClient.deleteMemory('mem/with space'), true);
    assert.equal(stubState.lastDeletePath, '/memories/mem%2Fwith%20space');

    stubState.deleteStatus = 404;
    assert.equal(await memoryClient.deleteMemory('missing'), false);

    // Network error marks service not running
    memoryClient.serviceUrl = 'http://127.0.0.1:1';
    memoryClient.isRunning = true;
    assert.equal(await memoryClient.deleteMemory('mem_42'), false);
    assert.equal(memoryClient.isRunning, false);
  });

  it('waitForService resolves when service becomes healthy and rejects after maxAttempts', async () => {
    let attempts = 0;
    const origCheck = memoryClient.checkHealth.bind(memoryClient);
    memoryClient.checkHealth = async () => {
      attempts++;
      return attempts >= 2;
    };
    try {
      await memoryClient.waitForService(4, 10);
      assert.equal(attempts, 2);

      memoryClient.checkHealth = async () => false;
      await assert.rejects(
        () => memoryClient.waitForService(2, 10),
        /Python memory service timeout/
      );
    } finally {
      memoryClient.checkHealth = origCheck;
    }
  });

  it('stopService kills fake pythonProcess handle and resets state', () => {
    let killed = false;
    memoryClient.pythonProcess = {
      kill() {
        killed = true;
      }
    };
    memoryClient.isRunning = true;

    memoryClient.stopService();
    assert.equal(killed, true);
    assert.equal(memoryClient.pythonProcess, null);
    assert.equal(memoryClient.isRunning, false);

    // Safe no-op when no process is attached
    assert.doesNotThrow(() => memoryClient.stopService());
  });

  it('startService returns early if already healthy and falls back cleanly when waitForService times out', async () => {
    // 1. Already healthy -> does not spawn
    await memoryClient.startService();
    assert.equal(memoryClient.pythonProcess, null);
    assert.equal(memoryClient.isRunning, true);

    // 2. Unhealthy + waitForService rejects -> falls back cleanly without throwing
    memoryClient.isRunning = false;
    stubState.healthStatus = 503;
    const origWait = memoryClient.waitForService.bind(memoryClient);
    memoryClient.waitForService = async () => {
      throw new Error('fast-timeout-for-test');
    };
    try {
      await memoryClient.startService();
      assert.equal(memoryClient.isRunning, false);
    } finally {
      memoryClient.stopService();
      memoryClient.waitForService = origWait;
    }
  });
});
