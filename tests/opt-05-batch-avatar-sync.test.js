import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncAvatars } from '../backend/scripts/download_avatars.js';

const silentLogger = { log() {}, error() {} };

function createTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-avatar-batch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('syncAvatars downloads concurrently via Promise.allSettled and isolates failures', async t => {
  const baseDir = createTempDir(t);
  let active = 0;
  let maxConcurrent = 0;
  const statements = [];

  const mockDb = {
    async exec(sql) {
      statements.push(sql);
    },
    prepare(sql) {
      return {
        async run(...params) {
          statements.push({ sql, params });
        },
        async all() {
          return [{ id: '1', name: 'Frieren', avatar: '/assets/avatars/frieren.png' }];
        }
      };
    }
  };

  const { downloadResults } = await syncAvatars({
    avatarsDir: baseDir,
    logger: silentLogger,
    downloads: [
      {
        name: 'frieren.png',
        idMatch: '1',
        namePattern: '%Frieren%',
        url: 'https://static.wikia.nocookie.net/frieren/a.png'
      },
      {
        name: 'failing.png',
        idMatch: '2',
        namePattern: '%Fail%',
        url: 'https://static.wikia.nocookie.net/frieren/fail.png'
      },
      {
        name: 'sherlock.jpg',
        idMatch: null,
        namePattern: '%Sherlock%',
        url: 'https://upload.wikimedia.org/sherlock.jpg'
      }
    ],
    fetchImpl: async (url) => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise(resolve => setTimeout(resolve, 25));
      active -= 1;
      if (url.includes('fail.png')) {
        return { ok: false, status: 503, headers: new Headers() };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': '3' }),
        arrayBuffer: async () => new Uint8Array([7, 8, 9]).buffer
      };
    },
    db: mockDb,
    env: {}
  });

  // All 3 downloads were initiated concurrently
  assert.ok(maxConcurrent >= 2, `Expected concurrent downloads, observed maxConcurrent=${maxConcurrent}`);
  assert.equal(downloadResults.filter(r => r.status === 'fulfilled').length, 2);
  assert.equal(downloadResults.filter(r => r.status === 'rejected').length, 1);

  // Successful files were saved even though one failed
  assert.equal(fs.existsSync(path.join(baseDir, 'frieren.png')), true);
  assert.equal(fs.existsSync(path.join(baseDir, 'sherlock.jpg')), true);
  assert.equal(fs.existsSync(path.join(baseDir, 'failing.png')), false);

  // All DB updates ran inside a single BEGIN TRANSACTION ... COMMIT batch
  assert.equal(statements[0], 'BEGIN TRANSACTION');
  assert.equal(statements[statements.length - 1], 'COMMIT');
  const updates = statements.slice(1, -1);
  assert.equal(updates.length, 4); // 3 downloads + math-teacher mapping
});

test('syncAvatars rolls back transaction when a DB update fails', async t => {
  const baseDir = createTempDir(t);
  const txEvents = [];

  const failingDb = {
    async exec(sql) {
      txEvents.push(sql);
    },
    prepare() {
      return {
        async run() {
          throw new Error('simulated sqlite write error');
        },
        async all() {
          return [];
        }
      };
    }
  };

  await assert.rejects(
    () => syncAvatars({
      avatarsDir: baseDir,
      logger: silentLogger,
      downloads: [],
      db: failingDb,
      env: {}
    }),
    /simulated sqlite write error/
  );

  assert.deepEqual(txEvents, ['BEGIN TRANSACTION', 'ROLLBACK']);
});
