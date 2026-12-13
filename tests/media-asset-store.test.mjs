import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

const { MediaPersistenceError, ValidationError } = await import('../backend/ai/errors.js');
const { MediaAssetStore } = await import('../backend/services/media-asset.store.js');
const { R2StorageService } = await import('../backend/services/r2.service.js');
const { AuthService } = await import('../backend/services/auth.service.js');
const { DatabaseConnection } = await import('../backend/db/database.js');
const { ChatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');

// Minimal valid 1x1 PNG
const VALID_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

function makeTempAvatarsDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-media-test-'));
}

test('Slice 1: saveAvatar throws MediaPersistenceError (503) when both R2 and SQL fail, even if disk succeeds', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const store = new MediaAssetStore({
      r2: { putObject: async () => ({ success: false, error: 'R2 down' }) },
      mediaAssetRepo: { saveAsset: async () => { throw new Error('SQL down'); } },
      avatarsDir
    });

    await assert.rejects(
      () => store.saveAvatar({ dataUrl: VALID_PNG_DATA_URL }),
      (err) => err instanceof MediaPersistenceError && err.status === 503 && err.code === 503
    );
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 1: saveAvatar succeeds when R2 succeeds even if SQL fails (partial-tier success)', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const store = new MediaAssetStore({
      r2: {
        putObject: async ({ key }) => ({
          success: true,
          publicUrl: `https://cdn.example.com/${key}`
        })
      },
      mediaAssetRepo: { saveAsset: async () => { throw new Error('SQL down'); } },
      avatarsDir
    });

    const res = await store.saveAvatar({ dataUrl: VALID_PNG_DATA_URL });
    assert.equal(res.tiers.r2, true);
    assert.equal(res.tiers.sql, false);
    assert.equal(res.tiers.disk, true);
    assert.match(res.url, /^https:\/\/cdn\.example\.com\/avatars\/avatar_/);
    assert.equal(res.mimeType, 'image/png');
    assert.ok(res.size > 0);
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 1: saveAvatar succeeds when SQL succeeds even if R2 fails (partial-tier success)', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const store = new MediaAssetStore({
      r2: { putObject: async () => ({ success: false, error: 'R2 unconfigured' }) },
      mediaAssetRepo: { saveAsset: async () => {} },
      avatarsDir
    });

    const res = await store.saveAvatar({ dataUrl: VALID_PNG_DATA_URL });
    assert.equal(res.tiers.r2, false);
    assert.equal(res.tiers.sql, true);
    assert.equal(res.tiers.disk, true);
    assert.equal(res.url, `/assets/avatars/${res.filename}`);
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 1: saveAvatar throws ValidationError (400) on invalid dataUrl', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const store = new MediaAssetStore({
      r2: { putObject: async () => ({ success: true }) },
      mediaAssetRepo: { saveAsset: async () => {} },
      avatarsDir
    });

    await assert.rejects(
      () => store.saveAvatar({ dataUrl: 'not-a-data-url' }),
      (err) => err instanceof ValidationError && err.status === 400
    );
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 2: resolveAvatar serves from disk, R2 (+self-heal), SQL (+self-heal), or returns null', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const pngBuf = Buffer.from(VALID_PNG_BASE64, 'base64');
    const r2File = 'avatar_123_aabbccdd11223344.png';
    const sqlFile = 'avatar_456_11223344aabbccdd.png';

    const store = new MediaAssetStore({
      r2: {
        getObject: async (key) => {
          if (key === `avatars/${r2File}`) return { buffer: pngBuf, mimeType: 'image/png' };
          return null;
        }
      },
      mediaAssetRepo: {
        findByFilename: async (filename) => {
          if (filename === sqlFile) return { mime_type: 'image/png', data_base64: VALID_PNG_BASE64 };
          return null;
        }
      },
      avatarsDir
    });

    // 1. R2 hit + self-heals disk
    const fromR2 = await store.resolveAvatar(r2File);
    assert.equal(fromR2.source, 'r2');
    assert.equal(fromR2.mimeType, 'image/png');
    assert.ok(fs.existsSync(path.join(avatarsDir, r2File)));

    // 2. Subsequent call hits disk
    const fromDisk = await store.resolveAvatar(r2File);
    assert.equal(fromDisk.source, 'disk');

    // 3. SQL hit + self-heals disk
    const fromSql = await store.resolveAvatar(sqlFile);
    assert.equal(fromSql.source, 'sql');
    assert.ok(fs.existsSync(path.join(avatarsDir, sqlFile)));

    // 4. Missing returns null
    const missing = await store.resolveAvatar('avatar_999_0000000000000000.png');
    assert.equal(missing, null);

    // 5. Path traversal / invalid filename throws ValidationError(400)
    await assert.rejects(
      () => store.resolveAvatar('../secret.png'),
      (err) => err instanceof ValidationError && err.status === 400
    );
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 2: deleteAvatar deletes across R2, disk, and SQL', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const filename = 'avatar_789_deadbeef12345678.png';
    fs.writeFileSync(path.join(avatarsDir, filename), Buffer.from('x'));
    let deletedKey = null;
    let deletedSql = null;

    const store = new MediaAssetStore({
      r2: { deleteObject: async (key) => { deletedKey = key; return true; } },
      mediaAssetRepo: { deleteByFilename: async (f) => { deletedSql = f; return true; } },
      avatarsDir
    });

    const res = await store.deleteAvatar(filename);
    assert.deepEqual(res, { r2: true, disk: true, sql: true });
    assert.equal(deletedKey, `avatars/${filename}`);
    assert.equal(deletedSql, filename);
    assert.equal(fs.existsSync(path.join(avatarsDir, filename)), false);
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 3: save3dModel validates glTF magic bytes (0x46546C67) and stores R2-only without SQL', async () => {
  let sqlCalled = false;
  let storedKey = null;
  const glbBuffer = Buffer.concat([
    Buffer.from([0x67, 0x6c, 0x54, 0x46]), // 'glTF' little-endian 0x46546C67
    Buffer.from([0x02, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00])
  ]);

  const store = new MediaAssetStore({
    r2: {
      putObject: async ({ key }) => {
        storedKey = key;
        return { success: true, publicUrl: `https://cdn.example.com/${key}` };
      },
      getObject: async (key) => {
        if (key === 'models3d/kana.vrm') return { buffer: glbBuffer, mimeType: 'model/gltf-binary' };
        return null;
      }
    },
    mediaAssetRepo: {
      saveAsset: async () => { sqlCalled = true; }
    }
  });

  const saved = await store.save3dModel({ filename: 'kana.vrm', buffer: glbBuffer, mimeType: 'model/gltf-binary' });
  assert.equal(sqlCalled, false);
  assert.equal(storedKey, 'models3d/kana.vrm');
  assert.equal(saved.persistSql, false);
  assert.equal(saved.url, 'https://cdn.example.com/models3d/kana.vrm');

  const resolved = await store.resolve3dModel('kana.vrm');
  assert.equal(resolved.source, 'r2');
  assert.equal(resolved.buffer.length, glbBuffer.length);

  await assert.rejects(
    () => store.save3dModel({ filename: 'bad.vrm', buffer: Buffer.from('not-gltf-magic') }),
    (err) => err instanceof ValidationError && err.status === 400
  );
});

test('Slice 3: voice helpers delegate to R2StorageService', async () => {
  const calls = [];
  const store = new MediaAssetStore({
    r2: {
      uploadCustomVoiceSample: async (arg) => { calls.push(['sample', arg.filename]); return { success: true }; },
      getCachedVoiceAudio: async (hex) => { calls.push(['getCache', hex]); return { buffer: Buffer.from('mp3'), mimeType: 'audio/mpeg' }; },
      putCachedVoiceAudio: async (hex, buf) => { calls.push(['putCache', hex, buf.length]); return true; }
    }
  });

  await store.saveVoiceSample({ filename: 'voice_1_0123456789abcdef.wav', buffer: Buffer.from('wav'), mimeType: 'audio/wav' });
  const cached = await store.getVoiceCache('a'.repeat(64));
  const putOk = await store.putVoiceCache('a'.repeat(64), Buffer.from('mp3'));

  assert.equal(cached.mimeType, 'audio/mpeg');
  assert.equal(putOk, true);
  assert.deepEqual(calls, [
    ['sample', 'voice_1_0123456789abcdef.wav'],
    ['getCache', 'a'.repeat(64)],
    ['putCache', 'a'.repeat(64), 3]
  ]);
});

test('Slice 4a: R2StorageService putObject/getObject/deleteObject supports avatars/ & models3d/ and rejects disallowed prefixes', async () => {
  const mockStorage = new Map();
  const mockClient = {
    send: async (command) => {
      const cmdName = command.constructor?.name || '';
      if (cmdName === 'GetObjectCommand') {
        const item = mockStorage.get(command.input.Key);
        if (!item) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return {
          Body: (async function* () { yield item.buffer; })(),
          ContentType: item.mimeType
        };
      }
      if (cmdName === 'DeleteObjectCommand') {
        mockStorage.delete(command.input.Key);
        return {};
      }
      mockStorage.set(command.input.Key, {
        buffer: command.input.Body,
        mimeType: command.input.ContentType
      });
      return {};
    }
  };

  const r2 = new R2StorageService(
    {
      R2_ACCOUNT_ID: 'acc',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'sec',
      R2_BUCKET_NAME: 'bucket',
      R2_PUBLIC_URL: 'https://cdn.example.com'
    },
    mockClient
  );

  // Allowed prefixes
  const putAvatar = await r2.putObject({ key: 'avatars/a.png', buffer: Buffer.from('png'), mimeType: 'image/png' });
  assert.equal(putAvatar.success, true);
  assert.equal(putAvatar.publicUrl, 'https://cdn.example.com/avatars/a.png');

  const putExpr = await r2.putObject({ key: 'expressions/ruby_happy.webp', buffer: Buffer.from('webp-expr'), mimeType: 'image/webp' });
  assert.equal(putExpr.success, true);
  assert.equal((await r2.getObject('expressions/ruby_happy.webp')).buffer.toString(), 'webp-expr');

  const putStory = await r2.putObject({ key: 'story/oshi-no-ko/cover.webp', buffer: Buffer.from('webp-story'), mimeType: 'image/webp' });
  assert.equal(putStory.success, true);
  assert.equal((await r2.getObject('story/oshi-no-ko/cover.webp')).buffer.toString(), 'webp-story');

  const put3d = await r2.putObject({ key: 'models3d/kana.vrm', buffer: Buffer.from('glb'), mimeType: 'model/gltf-binary' });
  assert.equal(put3d.success, true);
  assert.equal((await r2.getObject('models3d/kana.vrm')).buffer.toString(), 'glb');
  assert.equal(await r2.deleteObject('models3d/kana.vrm'), true);
  assert.equal(await r2.getObject('models3d/kana.vrm'), null);

  // Disallowed prefix & path traversal
  const badPut = await r2.putObject({ key: 'other/x.png', buffer: Buffer.from('x'), mimeType: 'image/png' });
  assert.equal(badPut.success, false);
  assert.equal(await r2.getObject('other/x.png'), null);

  const traversalPut = await r2.putObject({ key: 'story/../secret.txt', buffer: Buffer.from('x'), mimeType: 'text/plain' });
  assert.equal(traversalPut.success, false);
  assert.equal(await r2.getObject('story/../secret.txt'), null);
  assert.equal(await r2.deleteObject('other/x.png'), false);
});

test('Slice 4b: AuthService.saveBase64Avatar propagates MediaPersistenceError (503) when durable tiers fail', async () => {
  const avatarsDir = makeTempAvatarsDir();
  try {
    const store = new MediaAssetStore({
      r2: { putObject: async () => ({ success: false, error: 'R2 down' }) },
      mediaAssetRepo: { saveAsset: async () => { throw new Error('SQL down'); } },
      avatarsDir
    });
    const authService = new AuthService({}, {}, {}, {}, store);

    await assert.rejects(
      () => authService.saveBase64Avatar(VALID_PNG_DATA_URL),
      (err) => err instanceof MediaPersistenceError && err.status === 503
    );
  } finally {
    fs.rmSync(avatarsDir, { recursive: true, force: true });
  }
});

test('Slice 4c: ChatSessionRepository.countVariants() returns accurate variant counts on isolated test SQLite DB', async () => {
  const db = DatabaseConnection.getInstance().connect();
  const repo = new ChatSessionRepository();
  const before = await repo.countVariants();

  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO characters (id, name, system_prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run('char_vtest', 'VTest', 'Prompt', now, now);
  await db.prepare(`INSERT INTO chat_sessions (id, character_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run('sess_vtest', 'char_vtest', 'Title', now, now);
  await db.prepare(`INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run('msg_vtest', 'sess_vtest', 'model', 'Hello', now);
  await db.prepare(`INSERT INTO message_variants (id, message_id, text, created_at) VALUES (?, ?, ?, ?)`)
    .run('var_vtest_1', 'msg_vtest', 'Hello', now);
  await db.prepare(`INSERT INTO message_variants (id, message_id, text, created_at) VALUES (?, ?, ?, ?)`)
    .run('var_vtest_2', 'msg_vtest', 'Hi!', now);

  const after = await repo.countVariants();
  assert.equal(after - before, 2);
});

test('Regression: MediaAssetStore uses async node:fs/promises with no fs.*Sync calls and handles ENOENT', async () => {
  const storeSource = fs.readFileSync(path.resolve('backend/services/media-asset.store.js'), 'utf8');
  assert.match(storeSource, /import\s+fs\s+from\s+['"]node:fs\/promises['"]/);
  assert.doesNotMatch(storeSource, /import\s+fs\s+from\s+['"]node:fs['"]/);
  assert.doesNotMatch(storeSource, /\bfs\.\w*Sync\b/);

  const tempDir = makeTempAvatarsDir();
  const seedDir = makeTempAvatarsDir();
  try {
    const pngBuf = Buffer.from(VALID_PNG_BASE64, 'base64');
    fs.mkdirSync(path.join(seedDir, 'avatars'), { recursive: true });
    fs.writeFileSync(path.join(seedDir, 'avatars', 'seeded.png'), pngBuf);

    const store = new MediaAssetStore({
      r2: null,
      mediaAssetRepo: null,
      avatarsDir: path.join(tempDir, 'avatars'),
      assetsDir: tempDir,
      seedAssetsDir: seedDir
    });

    // Missing disk and seed file (ENOENT) returns null cleanly
    const missing = await store.resolveMedia('avatars', 'does_not_exist.png');
    assert.equal(missing, null);

    // Missing disk cache falls through to existing seed file
    const fromSeed = await store.resolveMedia('avatars', 'seeded.png');
    assert.ok(fromSeed);
    assert.equal(fromSeed.source, 'seed');
    assert.equal(fromSeed.mimeType, 'image/png');
    assert.deepEqual(fromSeed.buffer, pngBuf);

    // deleteAvatar on missing disk file leaves disk=false without throwing
    const delRes = await store.deleteAvatar('does_not_exist.png');
    assert.deepEqual(delRes, { r2: false, disk: false, sql: false });

    // Non-ENOENT errors (e.g. EISDIR when target path is a directory) are rethrown
    const dirCollisionPath = path.join(tempDir, 'avatars', 'dir_collision.png');
    fs.mkdirSync(dirCollisionPath, { recursive: true });
    await assert.rejects(
      () => store.resolveMedia('avatars', 'dir_collision.png'),
      (err) => err && err.code === 'EISDIR'
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(seedDir, { recursive: true, force: true });
  }
});
