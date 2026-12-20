import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryClient } from '../backend/ai/memory/memoryClient.js';

test('MemoryClient.startService checks Python runtime asynchronously without blocking the event loop', async () => {
  let execFileCalledWith = null;
  let spawnCalled = false;
  let timerFiredWhileCheckingPython = false;

  const client = new MemoryClient({
    serviceUrl: 'http://127.0.0.1:59999',
    fetchImpl: async () => {
      throw new Error('service not running');
    },
    execFileImpl: (cmd, args, options, callback) => {
      execFileCalledWith = { cmd, args, options };
      // Resolve asynchronously after 40ms so an event-loop timer can fire in between
      setTimeout(() => callback(new Error('python missing')), 40);
    },
    spawnImpl: () => {
      spawnCalled = true;
      throw new Error('spawn must not be called when Python is unavailable');
    }
  });

  const startPromise = client.startService();
  // Schedule a short timer that can only run if startService does not block synchronously
  await new Promise((resolve) => {
    setTimeout(() => {
      timerFiredWhileCheckingPython = true;
      resolve();
    }, 5);
  });
  await startPromise;

  assert.ok(execFileCalledWith, 'Expected async execFileImpl to be invoked');
  assert.deepEqual(execFileCalledWith.args, ['--version']);
  assert.equal(execFileCalledWith.options.timeout, 2500);
  assert.equal(timerFiredWhileCheckingPython, true, 'Event loop must remain unblocked during Python runtime check');
  assert.equal(spawnCalled, false);
  assert.equal(client.isRunning, false);
});

test('MemoryClient rejects non-loopback service URLs and falls back to localhost', () => {
  const client = new MemoryClient({ serviceUrl: 'https://evil.example:5001' });
  assert.equal(client.serviceUrl, 'http://localhost:5001');
  assert.equal(client.isAllowedServiceUrl('http://127.0.0.1:5001'), true);
  assert.equal(client.isAllowedServiceUrl('http://localhost:5001'), true);
  assert.equal(client.isAllowedServiceUrl('https://evil.example'), false);
  assert.equal(client.isAllowedServiceUrl('file:///etc/passwd'), false);
});
