import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (!process.env.SQLITE_PATH || !process.env.DATA_DIR) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

test('MediaAssetStore.saveImage & resolveMedia handle story/expressions with SQL fallback and traversal guard', async () => {
  const { MediaAssetStore } = await import('../backend/services/media-asset.store.js');
  const { MediaAssetRepository } = await import('../backend/repositories/MediaAssetRepository.js');
  const { DatabaseConnection } = await import('../backend/db/database.js');
  const dbConn = DatabaseConnection.getInstance();
  dbConn.connect();
  await dbConn.ensureReady();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-store-test-'));
  try {
    const repo = new MediaAssetRepository();
    const store = new MediaAssetStore({
      r2: null,
      mediaAssetRepo: repo,
      avatarsDir: path.join(tempDir, 'avatars'),
      assetsDir: tempDir
    });

    const savedExpr = await store.saveImage({
      buffer: PNG_1X1,
      category: 'expressions',
      filename: 'test_happy.png'
    });
    assert.equal(savedExpr.url, '/assets/expressions/test_happy.png');
    assert.equal(savedExpr.storageKey, 'expressions/test_happy.png');
    assert.equal(savedExpr.tiers.sql, true);
    assert.equal(savedExpr.tiers.disk, true);

    const savedStory = await store.saveImage({
      buffer: PNG_1X1,
      category: 'story',
      filename: 'demo/cover.png'
    });
    assert.equal(savedStory.url, '/assets/story/demo/cover.png');
    assert.equal(savedStory.storageKey, 'story/demo/cover.png');
    assert.equal(savedStory.tiers.sql, true);

    // Delete disk cache to verify SQL recovery & disk self-healing
    fs.rmSync(path.join(tempDir, 'expressions', 'test_happy.png'));
    const fromSql = await store.resolveMedia('expressions', 'test_happy.png');
    assert.ok(fromSql);
    assert.equal(fromSql.source, 'sql');
    assert.equal(fromSql.mimeType, 'image/png');
    assert.deepEqual(fromSql.buffer, PNG_1X1);
    assert.equal(fs.existsSync(path.join(tempDir, 'expressions', 'test_happy.png')), true);

    await assert.rejects(store.resolveMedia('story', '../secret.png'), /Invalid media filename/);
    await assert.rejects(store.resolveMedia('invalid', 'test.png'), /Invalid media category/);

    // R2-first save skips SQL when R2 succeeds, and skipDiskCache serves directly from R2
    const r2Objects = new Map();
    const mockR2 = {
      isConfigured: () => true,
      putObject: async ({ key, buffer, mimeType }) => {
        r2Objects.set(key, { buffer: Buffer.from(buffer), contentType: mimeType });
        return { success: true, publicUrl: null };
      },
      getObject: async (key) => r2Objects.get(key) || null
    };
    const r2Store = new MediaAssetStore({
      r2: mockR2,
      mediaAssetRepo: repo,
      avatarsDir: path.join(tempDir, 'avatars'),
      assetsDir: tempDir
    });
    const savedR2 = await r2Store.saveImage({
      buffer: PNG_1X1,
      category: 'story',
      filename: 'demo/r2-only.png'
    });
    assert.equal(savedR2.tiers.r2, true);
    assert.equal(savedR2.tiers.sql, false);

    fs.rmSync(path.join(tempDir, 'story', 'demo', 'r2-only.png'));
    const directR2 = await r2Store.resolveMedia('story', 'demo/r2-only.png', { skipDiskCache: true });
    assert.ok(directR2);
    assert.equal(directR2.source, 'r2');
    assert.deepEqual(directR2.buffer, PNG_1X1);
    assert.equal(fs.existsSync(path.join(tempDir, 'story', 'demo', 'r2-only.png')), true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('applyStoryMediaAssetsMigration seeds Oshi no Ko webp assets idempotently into media_assets', async () => {
  const { applyStoryMediaAssetsMigration } = await import('../backend/db/migrations/20261204-story-media-assets.js');
  const schemaSql = fs.readFileSync(path.resolve('backend/db/schema.sql'), 'utf8');
  const client = createClient({ url: `file:${path.join(process.env.DATA_DIR, 'oshi-media-mig.sqlite')}` });

  try {
    await client.executeMultiple(schemaSql);
    await applyStoryMediaAssetsMigration(client);
    await applyStoryMediaAssetsMigration(client);

    const rows = (await client.execute(
      "SELECT filename, mime_type, size FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%' ORDER BY filename"
    )).rows;
    assert.deepEqual(
      rows.map(r => r.filename),
      [
        'story/oshi-no-ko/aqua.webp',
        'story/oshi-no-ko/cover.webp',
        'story/oshi-no-ko/kana.webp',
        'story/oshi-no-ko/memcho.webp',
        'story/oshi-no-ko/ruby.webp'
      ]
    );
    assert.ok(rows.every(r => r.mime_type === 'image/webp' && Number(r.size) > 1000));
  } finally {
    client.close();
  }
});

test('applyCharacterExpressionsMigration + Character model/repo persist and sanitize expressions', async () => {
  const { applyCharacterExpressionsMigration } = await import('../backend/db/migrations/20261204-character-expressions.js');
  const { Character } = await import('../backend/models/Character.js');
  const { characterRepository } = await import('../backend/repositories/index.js');
  const { DatabaseConnection } = await import('../backend/db/database.js');
  await DatabaseConnection.getInstance().ensureReady();

  // Verify idempotent ALTER TABLE migration on legacy table without expressions_json
  const client = createClient({ url: `file:${path.join(process.env.DATA_DIR, 'char-expr-legacy.sqlite')}` });
  try {
    await client.execute(`
      CREATE TABLE characters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        system_prompt TEXT NOT NULL DEFAULT ''
      )
    `);
    await applyCharacterExpressionsMigration(client);
    await applyCharacterExpressionsMigration(client);
    const cols = (await client.execute('PRAGMA table_info(characters)')).rows.map(r => r.name);
    assert.ok(cols.includes('expressions_json'));
  } finally {
    client.close();
  }

  // Strict sanitization rejects invalid keys/unsafe URLs
  assert.throws(
    () => Character.sanitizeExpressions({ happy: 'javascript:alert(1)' }, { strict: true }),
    /Invalid image URL/
  );
  const clean = Character.sanitizeExpressions({
    happy: '/assets/expressions/happy.png',
    unknownKey: '/assets/expressions/x.png',
    blushing: '  /assets/expressions/blush.png  '
  });
  assert.deepEqual(clean, {
    happy: '/assets/expressions/happy.png',
    blushing: '/assets/expressions/blush.png'
  });

  // Repository roundtrip persistence
  const char = new Character({
    id: 'expr-test-char-1',
    name: 'Test Expressive Char',
    avatar: '/assets/avatars/base.png',
    expressions: {
      neutral: '/assets/expressions/neutral.png',
      happy: '/assets/expressions/happy.png',
      angry: '/assets/expressions/angry.png'
    }
  });
  await characterRepository.save(char);
  const loaded = await characterRepository.findById('expr-test-char-1');
  assert.ok(loaded);
  assert.deepEqual(loaded.expressions, {
    neutral: '/assets/expressions/neutral.png',
    happy: '/assets/expressions/happy.png',
    angry: '/assets/expressions/angry.png'
  });
});

test('mapMoodToExpression & resolveCharacterExpressionAvatar cover all 19 canonical moods', async () => {
  const { RELATIONSHIP_MOODS } = await import('../frontend/js/relationship-contract.js');
  const {
    CHARACTER_EXPRESSION_KEYS,
    mapMoodToExpression,
    resolveCharacterExpressionAvatar
  } = await import('../frontend/js/shared/character-expressions.js');

  const keySet = new Set(CHARACTER_EXPRESSION_KEYS);
  for (const mood of RELATIONSHIP_MOODS) {
    const expr = mapMoodToExpression(mood);
    assert.ok(keySet.has(expr), `Mood "${mood}" mapped to invalid expression "${expr}"`);
  }

  assert.equal(mapMoodToExpression('Flustered'), 'blushing');
  assert.equal(mapMoodToExpression('Hostile'), 'angry');
  assert.equal(mapMoodToExpression('Melancholic'), 'sad');
  assert.equal(mapMoodToExpression('Afraid'), 'surprised');
  assert.equal(mapMoodToExpression('Warm'), 'happy');
  assert.equal(mapMoodToExpression('Calm'), 'neutral');

  const character = {
    avatar: '/assets/avatars/default.png',
    expressions: {
      neutral: '/assets/expressions/n.png',
      blushing: '/assets/expressions/b.png'
    }
  };
  assert.equal(resolveCharacterExpressionAvatar(character, 'Flustered'), '/assets/expressions/b.png');
  assert.equal(resolveCharacterExpressionAvatar(character, 'Hostile'), '/assets/expressions/n.png');
  assert.equal(resolveCharacterExpressionAvatar({ avatar: '/assets/avatars/default.png' }, 'Hostile'), '/assets/avatars/default.png');
});

test('ImageGenerationService supports HF primary, Pollinations fallback, magic-byte validation, and DB storage', async () => {
  const { ImageGenerationService } = await import('../backend/services/image-generation.service.js');
  const { MediaAssetStore } = await import('../backend/services/media-asset.store.js');
  const { MediaAssetRepository } = await import('../backend/repositories/MediaAssetRepository.js');
  const { DatabaseConnection } = await import('../backend/db/database.js');
  await DatabaseConnection.getInstance().ensureReady();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imggen-test-'));
  try {
    const repo = new MediaAssetRepository();
    const store = new MediaAssetStore({
      r2: null,
      mediaAssetRepo: repo,
      avatarsDir: path.join(tempDir, 'avatars'),
      assetsDir: tempDir
    });

    // 1. Hugging Face primary when HF_TOKEN is set
    let calledUrl = '';
    const hfSvc = new ImageGenerationService({
      mediaStore: store,
      env: { HF_TOKEN: 'hf_test_token' },
      fetchImpl: async (url) => {
        calledUrl = url;
        return new Response(PNG_1X1, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
    });
    const hfRes = await hfSvc.generateCharacterPortrait({ name: 'Kana', appearance: 'red hair beret' });
    assert.ok(calledUrl.includes('huggingface.co'));
    assert.equal(hfRes.provider, 'huggingface');
    assert.equal(hfRes.tiers.sql, true);
    assert.ok(hfRes.url.startsWith('/assets/avatars/'));

    // 2. Pollinations fallback when HF fails
    const calls = [];
    const fallbackSvc = new ImageGenerationService({
      mediaStore: store,
      env: { HF_TOKEN: 'hf_test_token' },
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.includes('huggingface.co')) {
          return new Response('rate limit', { status: 429 });
        }
        return new Response(PNG_1X1, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
    });
    const fbRes = await fallbackSvc.generateCharacterExpressionSet({
      name: 'Ruby',
      expressions: ['neutral', 'happy']
    });
    assert.ok(calls.some(u => u.includes('huggingface.co')));
    assert.ok(calls.some(u => u.includes('image.pollinations.ai')));
    assert.equal(fbRes.provider, 'pollinations');
    assert.ok(fbRes.expressions.neutral.startsWith('/assets/expressions/'));
    assert.ok(fbRes.expressions.happy.startsWith('/assets/expressions/'));

    // 3. HF 401/403 auth failure is memoized across subsequent calls
    let hfAuthAttempts = 0;
    const authMemoSvc = new ImageGenerationService({
      mediaStore: store,
      env: { HF_TOKEN: 'hf_bad_token' },
      fetchImpl: async (url) => {
        if (url.includes('huggingface.co')) {
          hfAuthAttempts += 1;
          return new Response('Invalid username or password', { status: 401 });
        }
        return new Response(PNG_1X1, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
    });
    await authMemoSvc.generateCharacterPortrait({ name: 'Aqua', appearance: 'blonde star eyes' });
    await authMemoSvc.generateCharacterPortrait({ name: 'Memcho', appearance: 'blonde horns' });
    assert.equal(hfAuthAttempts, 1);

    // 4. Reject non-raster / invalid magic bytes from upstream
    const badSvc = new ImageGenerationService({
      mediaStore: store,
      env: {},
      fetchImpl: async () => new Response('<html>not an image</html>', { status: 200 })
    });
    await assert.rejects(
      badSvc.generateCharacterPortrait({ prompt: 'anime idol' }),
      /Free-tier AI image generation failed/
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Story Lobby CSS and templates enforce explicit portrait size bounds', () => {
  const css = fs.readFileSync(path.resolve('frontend/css/story-studio.css'), 'utf8');
  const lobbyJs = fs.readFileSync(path.resolve('frontend/js/story-lobby.js'), 'utf8');
  const lobbyTsx = fs.readFileSync(path.resolve('nextjs-frontend/components/story/story-lobby.tsx'), 'utf8');

  assert.match(css, /\.story-role-portrait\s*\{[\s\S]*width:\s*64px;[\s\S]*height:\s*64px;[\s\S]*max-width:\s*72px;/);
  assert.match(css, /\.lobby-cast-dossier-head\s+img\s*\{[\s\S]*width:\s*44px;[\s\S]*height:\s*44px;/);
  assert.match(css, /\.story-lobby-cover\s+img\s*\{[\s\S]*max-width:\s*220px;[\s\S]*max-height:\s*280px;/);
  assert.match(lobbyJs, /class="story-role-portrait"[^>]*width="64"\s+height="64"/);
  assert.match(lobbyTsx, /className="story-role-portrait"[^>]*width=\{64\}\s+height=\{64\}/);
});

test('applyStoryCastExpressionsMigration upgrades story_cast, wires Oshi no Ko 20 expressions to R2/SQL, and StoryRepository roundtrips expressions', async () => {
  const { applyStoryCastExpressionsMigration, OSHI_NO_KO_EXPRESSION_FILES } = await import(
    '../backend/db/migrations/20261206-story-cast-expressions.js'
  );
  const { Story, StoryCastMember } = await import('../backend/models/Story.js');
  const { storyRepository } = await import('../backend/repositories/index.js');
  const { DatabaseConnection } = await import('../backend/db/database.js');
  await DatabaseConnection.getInstance().ensureReady();

  assert.equal(OSHI_NO_KO_EXPRESSION_FILES.length, 20);

  // Legacy table without expressions_json + SQL fallback
  const client = createClient({ url: `file:${path.join(process.env.DATA_DIR, 'story-cast-expr-mig.sqlite')}` });
  try {
    await client.executeMultiple(`
      CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE media_assets (id TEXT PRIMARY KEY, filename TEXT UNIQUE NOT NULL, mime_type TEXT NOT NULL, data_base64 TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE story_cast (id TEXT PRIMARY KEY, story_id TEXT NOT NULL, name TEXT NOT NULL, role_tier TEXT NOT NULL DEFAULT 'supporting', avatar TEXT NOT NULL DEFAULT '');
      INSERT INTO story_cast (id, story_id, name, role_tier, avatar) VALUES
        ('oshi-no-ko-ruby', 'oshi-no-ko', 'Ruby Hoshino', 'lead', '/assets/story/oshi-no-ko/ruby.webp'),
        ('oshi-no-ko-kana', 'oshi-no-ko', 'Kana Arima', 'lead', '/assets/story/oshi-no-ko/kana.webp'),
        ('oshi-no-ko-memcho', 'oshi-no-ko', 'MEM-cho', 'lead', '/assets/story/oshi-no-ko/memcho.webp'),
        ('oshi-no-ko-aqua', 'oshi-no-ko', 'Aqua Hoshino', 'lead', '/assets/story/oshi-no-ko/aqua.webp');
    `);
    await applyStoryCastExpressionsMigration(client, { r2: null });
    await applyStoryCastExpressionsMigration(client, { r2: null });

    const cols = (await client.execute('PRAGMA table_info(story_cast)')).rows.map(r => r.name);
    assert.ok(cols.includes('expressions_json'));

    const kanaRow = (await client.execute("SELECT expressions_json FROM story_cast WHERE id = 'oshi-no-ko-kana'")).rows[0];
    const kanaExpr = JSON.parse(kanaRow.expressions_json);
    assert.equal(kanaExpr.neutral, '/assets/story/oshi-no-ko/kana.webp');
    assert.equal(kanaExpr.blushing, '/assets/story/oshi-no-ko/expressions/kana_blushing.webp');
    assert.equal(Object.keys(kanaExpr).length, 6);

    const mediaRows = (
      await client.execute("SELECT filename, mime_type, size FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/expressions/%'")
    ).rows;
    assert.equal(mediaRows.length, 20);
    assert.ok(mediaRows.every(r => r.mime_type === 'image/webp' && Number(r.size) > 5000));

    // Mock R2 uploads all 20 files and cleans SQL media_assets rows
    const uploadedKeys = [];
    const mockR2 = {
      isConfigured: () => true,
      putObject: async ({ key }) => {
        uploadedKeys.push(key);
        return { success: true };
      }
    };
    await applyStoryCastExpressionsMigration(client, { r2: mockR2 });
    assert.equal(uploadedKeys.length, 20);
    const remainingSql = (
      await client.execute("SELECT COUNT(*) AS c FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/expressions/%'")
    ).rows[0].c;
    assert.equal(Number(remainingSql), 0);
  } finally {
    client.close();
  }

  // StoryCastMember strict validation & StoryRepository roundtrip
  assert.throws(
    () => StoryCastMember.sanitizeExpressions({ blushing: 'javascript:alert(1)' }, { strict: true }),
    /Invalid expression image URL/
  );
  const savedStory = await storyRepository.saveStoryWithAssets(
    new Story({
      id: 'story-expr-roundtrip-1',
      originType: 'original',
      title: 'Expression Story',
      visibility: 'public',
      creator: '@test',
      cast: [
        {
          id: 'cast-expr-1',
          name: 'Kana Test',
          roleTier: 'lead',
          avatar: '/assets/story/oshi-no-ko/kana.webp',
          expressions: {
            neutral: '/assets/story/oshi-no-ko/kana.webp',
            blushing: '/assets/story/oshi-no-ko/expressions/kana_blushing.webp',
            ignoredKey: '/assets/story/oshi-no-ko/kana.webp'
          }
        }
      ]
    })
  );
  const reloaded = await storyRepository.findById(savedStory.id);
  assert.ok(reloaded);
  assert.deepEqual(reloaded.cast[0].expressions, {
    neutral: '/assets/story/oshi-no-ko/kana.webp',
    blushing: '/assets/story/oshi-no-ko/expressions/kana_blushing.webp'
  });
});

test('inferExpressionFromDialogue & resolveStorySpeakerAvatar react to EN/VI cues and fallback mood', async () => {
  const {
    inferExpressionFromDialogue,
    resolveStorySpeakerAvatar
  } = await import('../frontend/js/shared/character-expressions.js');

  assert.equal(inferExpressionFromDialogue('*she blushes furiously and averts her eyes*'), 'blushing');
  assert.equal(inferExpressionFromDialogue('Kana đỏ mặt lúng túng nhìn đi chỗ khác.'), 'blushing');
  assert.equal(inferExpressionFromDialogue('*eyes widen in shock* Wait, what?!'), 'surprised');
  assert.equal(inferExpressionFromDialogue('Cả phòng giật mình sững sờ.'), 'surprised');
  assert.equal(inferExpressionFromDialogue('*furrows her brows and snaps sharply*'), 'angry');
  assert.equal(inferExpressionFromDialogue('Aqua cau mày lườm thẳng vào màn hình.'), 'angry');
  assert.equal(inferExpressionFromDialogue('*tears glisten in her downcast eyes*'), 'sad');
  assert.equal(inferExpressionFromDialogue('Ruby khẽ thở dài, mắt rưng rưng buồn bã.'), 'sad');
  assert.equal(inferExpressionFromDialogue('*beams warmly with a bright smile*'), 'happy');
  assert.equal(inferExpressionFromDialogue('MEM-cho mỉm cười tươi tắn.'), 'happy');
  assert.equal(inferExpressionFromDialogue('Wait right here.', 'Flustered'), 'blushing');
  assert.equal(inferExpressionFromDialogue('Okay.', 'Calm'), 'neutral');

  const kanaCast = {
    name: 'Kana Arima',
    avatar: '/assets/story/oshi-no-ko/kana.webp',
    expressions: {
      neutral: '/assets/story/oshi-no-ko/kana.webp',
      blushing: '/assets/story/oshi-no-ko/expressions/kana_blushing.webp'
    }
  };
  assert.deepEqual(
    resolveStorySpeakerAvatar(kanaCast, '[blushing] I-I did not mean it like that!'),
    { avatar: '/assets/story/oshi-no-ko/expressions/kana_blushing.webp', expression: 'blushing' }
  );
  assert.deepEqual(
    resolveStorySpeakerAvatar(kanaCast, '*she frowns angrily*'),
    { avatar: '/assets/story/oshi-no-ko/kana.webp', expression: 'neutral' }
  );
});
