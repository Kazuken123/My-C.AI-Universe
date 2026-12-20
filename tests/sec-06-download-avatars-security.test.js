import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertSafeAvatarDownload,
  downloadFile,
  syncAvatars,
  MAX_AVATAR_BYTES
} from '../backend/scripts/download_avatars.js';

const silentLogger = { log() {}, error() {} };

function createTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-avatar-sec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('assertSafeAvatarDownload blocks untrusted hosts, non-HTTPS protocols, and path traversal', t => {
  const baseDir = createTempDir(t);
  const safeDest = path.join(baseDir, 'frieren.png');

  // Trusted hosts over HTTPS inside baseDir succeed
  assert.doesNotThrow(() => {
    assertSafeAvatarDownload('https://static.wikia.nocookie.net/frieren/a.png', safeDest, baseDir);
    assertSafeAvatarDownload('https://upload.wikimedia.org/wikipedia/commons/a.jpg', safeDest, baseDir);
  });

  // SSRF / untrusted hosts / non-HTTPS protocols are rejected
  for (const badUrl of [
    'http://static.wikia.nocookie.net/frieren/a.png',
    'https://evil.example/avatar.png',
    'https://127.0.0.1/internal',
    'https://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'ftp://upload.wikimedia.org/a.jpg'
  ]) {
    assert.throws(
      () => assertSafeAvatarDownload(badUrl, safeDest, baseDir),
      /Blocked untrusted avatar host or protocol/,
      `Expected ${badUrl} to be blocked`
    );
  }

  // Path traversal outside baseDir is rejected
  assert.throws(
    () => assertSafeAvatarDownload(
      'https://static.wikia.nocookie.net/frieren/a.png',
      path.join(baseDir, '..', 'escape.png'),
      baseDir
    ),
    /Path traversal blocked/
  );
});

test('downloadFile enforces redirect: error and 5MB payload limits', async t => {
  const baseDir = createTempDir(t);
  const destPath = path.join(baseDir, 'hero.png');

  // Rejects oversized Content-Length header
  let capturedOptions = null;
  await assert.rejects(
    () => downloadFile('https://static.wikia.nocookie.net/frieren/a.png', destPath, {
      baseDir,
      logger: silentLogger,
      fetchImpl: async (_url, options) => {
        capturedOptions = options;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-length': String(MAX_AVATAR_BYTES + 1) }),
          arrayBuffer: async () => new ArrayBuffer(8)
        };
      }
    }),
    /Avatar exceeds size limit/
  );
  assert.equal(capturedOptions.redirect, 'error');

  // Rejects oversized actual body even without Content-Length header
  await assert.rejects(
    () => downloadFile('https://upload.wikimedia.org/a.jpg', destPath, {
      baseDir,
      logger: silentLogger,
      maxBytes: 16,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: async () => new Uint8Array(32).buffer
      })
    }),
    /Downloaded payload exceeds 5MB limit/
  );

  // Writes valid payload inside baseDir
  const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const res = await downloadFile('https://upload.wikimedia.org/a.jpg', destPath, {
    baseDir,
    logger: silentLogger,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(payload.length) }),
      arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
    })
  });
  assert.equal(res.bytes, payload.length);
  assert.deepEqual(fs.readFileSync(destPath), payload);
});

test('syncAvatars uses parameterized SQL statements and never interpolates values into SQL', async t => {
  const baseDir = createTempDir(t);
  const executedSql = [];
  const mockDb = {
    async exec(sql) {
      executedSql.push({ sql, params: [] });
    },
    prepare(sql) {
      return {
        async run(...params) {
          executedSql.push({ sql, params });
        },
        async all() {
          return [{ id: '1', name: 'Gojo', avatar: "/assets/avatars/gojo'; DROP TABLE characters;--.png" }];
        }
      };
    }
  };

  await syncAvatars({
    avatarsDir: baseDir,
    logger: silentLogger,
    downloads: [{
      name: "gojo'; DROP TABLE characters;--.png",
      idMatch: '1766160797313',
      namePattern: "%Gojo' OR '1'='1%",
      url: 'https://static.wikia.nocookie.net/jujutsu-kaisen/gojo.png'
    }],
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '4' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer
    }),
    db: mockDb,
    env: {}
  });

  const updates = executedSql.filter(entry => entry.sql.startsWith('UPDATE characters'));
  assert.equal(updates.length, 2);
  for (const update of updates) {
    assert.match(update.sql, /^UPDATE characters SET avatar = \? WHERE /);
    assert.equal(update.sql.includes('DROP TABLE'), false);
  }
  assert.equal(updates[0].params[0], "/assets/avatars/gojo'; DROP TABLE characters;--.png");
});
