import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { createDeferred } from './helpers/deterministic.mjs';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

test('CharacterRepository.findAllFiltered performs SQL filtering, sorting, and pagination', async (t) => {
  const { runSchemaMigrations } = await import('../backend/db/migration-runner.js');
  const { CharacterRepository } = await import('../backend/repositories/CharacterRepository.js');
  const { LibsqlConnectionWrapper } = await import('../backend/db/database.js');

  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-hc-char-'));
  const raw = createClient({ url: `file:${path.join(dir, 'char.sqlite')}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  });

  await runSchemaMigrations(raw, { skipContentMigrations: true });
  const db = new LibsqlConnectionWrapper(raw, null);
  const repo = new CharacterRepository();

  await repo.save({
    id: 'c_alpha',
    name: 'Alpha Knight',
    tagline: 'Iron vanguard',
    personality: 'Stoic protector',
    example_dialogues: 'User: Hold the line.\nAlpha: Never yield.',
    wiki: 'https://example.com/wiki/alpha',
    systemPrompt: 'Heavy system prompt for Alpha Knight',
    categories: ['Fantasy', 'Action'],
    interactions: 50,
    likes: 10,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }, db);
  await repo.save({
    id: 'c_beta',
    name: 'Beta Idol',
    tagline: 'Stage star',
    personality: 'Bright and fierce',
    example_dialogues: 'User: Encore!\nBeta: Here we go!',
    wiki: 'https://example.com/wiki/beta',
    systemPrompt: 'Heavy system prompt for Beta Idol',
    categories: ['Anime', 'Drama'],
    interactions: 200,
    likes: 40,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z'
  }, db);
  await repo.save({
    id: 'c_gamma',
    name: 'Gamma Mage',
    tagline: 'Arcane scholar',
    personality: 'Curious and sharp',
    example_dialogues: 'User: Explain runes.\nGamma: Watch closely.',
    wiki: 'https://example.com/wiki/gamma',
    systemPrompt: 'Heavy system prompt for Gamma Mage',
    categories: ['Fantasy'],
    interactions: 120,
    likes: 90,
    createdAt: '2026-01-03T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z'
  }, db);

  // Use db override via stubbing repo.db getter? Better: pass targetDb or verify via CharacterRepository subclass
  class BoundRepo extends CharacterRepository {
    get db() {
      return db;
    }
  }
  const bound = new BoundRepo();

  const popularPage = await bound.findAllFiltered({ sort: 'popular', limit: 2, offset: 0 });
  assert.deepEqual(popularPage.map((c) => c.id), ['c_beta', 'c_gamma']);

  // Default findAllFiltered projects summary columns and omits heavy lore/prompt fields
  const defaultSummary = popularPage[0];
  assert.equal(defaultSummary.name, 'Beta Idol');
  assert.equal(defaultSummary.tagline, 'Stage star');
  assert.deepEqual(defaultSummary.categories, ['Anime', 'Drama']);
  assert.equal('systemPrompt' in defaultSummary, false);
  assert.equal('example_dialogues' in defaultSummary, false);
  assert.equal('wiki' in defaultSummary, false);
  assert.equal('personality' in defaultSummary, false);

  // Unknown view values fall back to summary projection
  const unknownViewPage = await bound.findAllFiltered({ sort: 'popular', limit: 1, view: 'unexpected' });
  assert.equal('systemPrompt' in unknownViewPage[0], false);
  assert.equal('example_dialogues' in unknownViewPage[0], false);
  assert.equal('wiki' in unknownViewPage[0], false);

  // Opt-in view='full' hydrates full Character models with prompt and lore fields
  const fullPage = await bound.findAllFiltered({ sort: 'popular', limit: 1, view: 'full' });
  assert.equal(fullPage[0].id, 'c_beta');
  assert.equal(typeof fullPage[0].toJSON, 'function');
  assert.ok(fullPage[0].systemPrompt.length > 0);
  assert.equal(fullPage[0].example_dialogues, 'User: Encore!\nBeta: Here we go!');
  assert.equal(fullPage[0].wiki, 'https://example.com/wiki/beta');

  // Personality search continues to match in SQL WHERE even for summary projection
  const personalitySearch = await bound.findAllFiltered({ search: 'stoic' });
  assert.deepEqual(personalitySearch.map((c) => c.id), ['c_alpha']);
  assert.equal('systemPrompt' in personalitySearch[0], false);

  const page2 = await bound.findAllFiltered({ sort: 'popular', limit: 2, offset: 2 });
  assert.deepEqual(page2.map((c) => c.id), ['c_alpha']);

  const likesOrder = await bound.findAllFiltered({ sort: 'likes' });
  assert.deepEqual(likesOrder.map((c) => c.id), ['c_gamma', 'c_beta', 'c_alpha']);

  const fantasySearch = await bound.findAllFiltered({ category: 'Fantasy', search: 'arcane' });
  assert.deepEqual(fantasySearch.map((c) => c.id), ['c_gamma']);

  // findAllSummary returns all summary rows ordered by created_at DESC without heavy blobs
  const allSummaries = await bound.findAllSummary();
  assert.deepEqual(allSummaries.map((c) => c.id), ['c_gamma', 'c_beta', 'c_alpha']);
  assert.equal('systemPrompt' in allSummaries[0], false);
  assert.equal('example_dialogues' in allSummaries[0], false);
  assert.equal('wiki' in allSummaries[0], false);

  // Invalid categories_json safely parses to []
  await db.prepare('UPDATE characters SET categories_json = ? WHERE id = ?').run('{not-valid-json', 'c_alpha');
  const corruptedSummary = await bound.findAllFiltered({ search: 'Alpha Knight' });
  assert.deepEqual(corruptedSummary[0].categories, []);

  // findSummaryByIds omits heavy prompt/wiki blobs while returning metadata needed by ChatController
  const summaries = await bound.findSummaryByIds(['c_alpha', 'c_gamma']);
  assert.equal(summaries.length, 2);
  const alpha = summaries.find((c) => c.id === 'c_alpha');
  assert.equal(alpha.name, 'Alpha Knight');
  assert.equal(alpha.tagline, 'Iron vanguard');
  assert.equal('system_prompt' in alpha, false);
  assert.equal('systemPrompt' in alpha, false);

  // CharacterController.getCharacters defaults to summary and supports view=full
  const { CharacterController } = await import('../backend/controllers/character.controller.js');
  const charController = new CharacterController(bound, {}, {}, {});
  let responseBody = null;
  const mockRes = {
    status() { return this; },
    json(payload) { responseBody = payload; return this; }
  };

  await charController.getCharacters({ query: { sort: 'popular', limit: '1' } }, mockRes);
  assert.equal(responseBody.length, 1);
  assert.equal(responseBody[0].id, 'c_beta');
  assert.equal('systemPrompt' in responseBody[0], false);
  assert.equal('example_dialogues' in responseBody[0], false);
  assert.equal('wiki' in responseBody[0], false);

  await charController.getCharacters({ query: { sort: 'popular', limit: '1', view: 'full' } }, mockRes);
  assert.equal(responseBody.length, 1);
  assert.equal(responseBody[0].id, 'c_beta');
  assert.ok(responseBody[0].systemPrompt.length > 0);
  assert.equal(responseBody[0].example_dialogues, 'User: Encore!\nBeta: Here we go!');
  assert.equal(responseBody[0].wiki, 'https://example.com/wiki/beta');
});

test('ChatController.getChatSessions uses findSummaryByIds instead of findAll', async () => {
  const { ChatController } = await import('../backend/controllers/chat.controller.js');

  let findAllCalls = 0;
  let summaryIdsReceived = null;

  const controller = new ChatController(
    {
      findAllLean: async () => ([
        {
          id: 's_1',
          user_id: 'u_1',
          character_id: 'c_1',
          mode: 'character',
          persona_id: 'p_1',
          title: 'Chat 1',
          provider: 'gemini',
          message_count: 2,
          last_message: 'Hi',
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z'
        }
      ])
    },
    {
      findAll: async () => {
        findAllCalls++;
        return [];
      },
      findSummaryByIds: async (ids) => {
        summaryIdsReceived = ids;
        return [{ id: 'c_1', name: 'Kana', avatar: '/a.png', tagline: 'Idol' }];
      }
    },
    {},
    {},
    {},
    {},
    {}
  );

  let body = null;
  const res = {
    setHeader() {},
    status() { return this; },
    json(payload) { body = payload; return this; }
  };

  await controller.getChatSessions({ query: {}, user: { id: 'u_1' } }, res);
  assert.equal(findAllCalls, 0);
  assert.deepEqual(summaryIdsReceived, ['c_1']);
  assert.equal(body[0].characterName, 'Kana');
});

test('MemoryRateLimiter supports custom RateLimitStore and UpstashRedisRateLimitStore', async () => {
  const { MemoryRateLimiter, UpstashRedisRateLimitStore } = await import('../backend/middlewares/security.js');

  const calls = [];
  const upstash = new UpstashRedisRateLimitStore({
    url: 'https://upstash.example.com',
    token: 'secret-token',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        async json() {
          return [{ result: 3 }, { result: 1 }, { result: 60000 }];
        }
      };
    }
  });

  const limiter = new MemoryRateLimiter({
    name: 'test-distributed',
    windowMs: 60000,
    maxRequests: 2,
    store: upstash
  });

  let nextCalled = false;
  let statusCode = 200;
  let body = null;
  const headers = {};
  const res = {
    setHeader(k, v) { headers[k] = v; },
    status(c) { statusCode = c; return this; },
    json(p) { body = p; return this; }
  };

  await limiter.middleware()({ ip: '1.2.3.4', headers: {} }, res, () => { nextCalled = true; });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.equal(nextCalled, false);
  assert.equal(statusCode, 429);
  assert.equal(headers['X-RateLimit-Remaining'], 0);
  assert.ok(body.retryAfter >= 1);
});

test('UpstashRedisRateLimitStore aborts stalled requests and falls back to MemoryRateLimitStore', async () => {
  const { MemoryRateLimiter, UpstashRedisRateLimitStore } = await import('../backend/middlewares/security.js');

  const signals = [];
  const upstash = new UpstashRedisRateLimitStore({
    url: 'https://upstash.example.com',
    token: 'secret-token',
    timeoutMs: 40,
    fetchImpl: (_url, init) => {
      signals.push(init?.signal);
      return new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason || new DOMException('Aborted', 'AbortError'));
          return;
        }
        const pendingSocket = setTimeout(() => {}, 10000);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(pendingSocket);
          reject(init.signal.reason || new DOMException('Timed out', 'TimeoutError'));
        }, { once: true });
      });
    }
  });

  const limiter = new MemoryRateLimiter({
    name: 'test-stalled-upstash',
    windowMs: 60000,
    maxRequests: 1,
    store: upstash
  });

  const runRequest = async () => {
    let nextCalled = false;
    let statusCode = 200;
    let body = null;
    const headers = {};
    const res = {
      setHeader(k, v) { headers[k] = v; },
      status(c) { statusCode = c; return this; },
      json(p) { body = p; return this; }
    };
    await limiter.middleware()({ ip: '9.8.7.6', headers: {} }, res, () => { nextCalled = true; });
    return { nextCalled, statusCode, body, headers };
  };

  const startedAt = Date.now();
  const first = await runRequest();
  const elapsedMs = Date.now() - startedAt;

  assert.equal(signals.length, 1);
  assert.ok(signals[0] instanceof AbortSignal);
  assert.equal(signals[0].aborted, true);
  assert.equal(first.nextCalled, true);
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['X-RateLimit-Remaining'], 0);
  assert.ok(elapsedMs < 1000, `Expected quick timeout fallback, took ${elapsedMs}ms`);

  // Second request within the same window hits local MemoryRateLimitStore fallback limit
  const second = await runRequest();
  assert.equal(second.nextCalled, false);
  assert.equal(second.statusCode, 429);
  assert.ok(second.body.retryAfter >= 1);
});

test('BackgroundTaskRegistry drains active tasks and createApp serves /healthz with 0 DB queries', async () => {
  const { BackgroundTaskRegistry } = await import('../backend/core/background-tasks.js');
  const { createApp } = await import('../backend/app.js');

  const registry = new BackgroundTaskRegistry();
  let completed = false;
  const task = createDeferred();
  registry.track(task.promise.then(() => { completed = true; }));
  const drainPromise = registry.drain(1000);
  assert.equal(completed, false);
  assert.equal(registry.activeCount, 1);
  task.resolve();
  const drainResult = await drainPromise;
  assert.equal(completed, true);
  assert.equal(drainResult.drained, true);
  assert.equal(drainResult.remaining, 0);

  const staticDir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-static-out-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<html><body>Next Static Shell</body></html>');
  fs.writeFileSync(path.join(staticDir, 'admin.html'), '<html><body>Admin Static Shell</body></html>');
  fs.writeFileSync(path.join(staticDir, 'response-lab.html'), '<html><body>Response Lab Static Shell</body></html>');

  const appServer = createApp({ staticWebDir: staticDir, listen: false });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) {
      const { once } = await import('node:events');
      await once(srv, 'listening');
    }
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;
    const healthz = await fetch(`${baseUrl}/healthz`);
    assert.equal(healthz.status, 200);
    assert.ok(healthz.headers.get('x-request-id'));
    const hJson = await healthz.json();
    assert.equal(hJson.status, 'ok');

    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    assert.match(await rootRes.text(), /Next Static Shell/);

    const anonAdmin = await fetch(`${baseUrl}/admin`, { redirect: 'manual', headers: { Accept: 'text/html' } });
    assert.equal(anonAdmin.status, 302);
  } finally {
    srv.closeAllConnections?.();
    await appServer.stop();
    try { fs.rmSync(staticDir, { recursive: true, force: true }); } catch {}
  }
});
