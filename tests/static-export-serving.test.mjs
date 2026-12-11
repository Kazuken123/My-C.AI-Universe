import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

function writeFile(root, rel, body) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

function makeNextExportLayout() {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-next-out-'));
  writeFile(dir, 'index.html', '<html>Discover Page</html>');
  writeFile(dir, '404.html', '<html>Not Found Page</html>');
  writeFile(dir, 'stories.html', '<html>Stories Page</html>');
  writeFile(dir, 'stories/create.html', '<html>Story Create Page</html>');
  writeFile(dir, 'stories/_shell.html', '<html>Story Shell</html>');
  writeFile(dir, 'chat.html', '<html>Chat Page</html>');
  writeFile(dir, 'chat/story.html', '<html>Story Chat Page</html>');
  writeFile(dir, 'characters.html', '<html>Characters Page</html>');
  writeFile(dir, 'auth.html', '<html>Auth Page</html>');
  writeFile(dir, 'profile-setup.html', '<html>Profile Setup Page</html>');
  writeFile(dir, '_next/static/chunk.js', 'console.log(1)');
  writeFile(dir, '_next/static/css/app.css', 'body { color: white; }');
  writeFile(dir, 'non-hashed.js', 'console.log("unhashed")');
  writeFile(dir, 'non-hashed.css', 'body { margin: 0; }');
  return dir;
}

test('Express serves a Next.js static export with clean URLs, aliases, 404 page, and no traversal', async () => {
  const { createApp } = await import('../backend/app.js');
  const staticDir = makeNextExportLayout();
  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;
    const page = async (p) => {
      const res = await fetch(`${base}${p}`, { redirect: 'manual', headers: { Accept: 'text/html' } });
      return {
        status: res.status,
        location: res.headers.get('location'),
        cacheControl: res.headers.get('cache-control') || '',
        csp: res.headers.get('content-security-policy') || '',
        body: await res.text()
      };
    };

    const home = await page('/');
    assert.equal(home.status, 200);
    assert.equal(home.body, '<html>Discover Page</html>');
    assert.equal(home.cacheControl, 'no-cache, must-revalidate');
    assert.match(home.csp, /https:\/\/api\.fontshare\.com/);
    assert.match(home.csp, /https:\/\/cdn\.fontshare\.com/);

    const stories = await page('/stories');
    assert.equal(stories.body, '<html>Stories Page</html>');
    assert.equal(stories.cacheControl, 'no-cache, must-revalidate');
    assert.equal((await page('/stories?id=oshi-no-ko')).body, '<html>Stories Page</html>');
    assert.equal((await page('/stories/create')).body, '<html>Story Create Page</html>');
    assert.equal((await page('/chat?id=kana')).body, '<html>Chat Page</html>');
    assert.equal((await page('/chat/story?id=oshi')).body, '<html>Story Chat Page</html>');
    const characters = await page('/characters');
    assert.equal(characters.body, '<html>Characters Page</html>');
    assert.equal(characters.cacheControl, 'no-cache, must-revalidate');
    const login = await page('/login');
    assert.equal(login.body, '<html>Auth Page</html>');
    assert.equal(login.cacheControl, 'no-cache, must-revalidate');
    assert.equal((await page('/setup')).body, '<html>Profile Setup Page</html>');
    assert.equal((await page('/dashboard')).body, '<html>Discover Page</html>');

    const chunk = await page('/_next/static/chunk.js');
    assert.equal(chunk.status, 200);
    assert.equal(chunk.cacheControl, 'public, max-age=31536000, immutable');

    const hashedCss = await page('/_next/static/css/app.css');
    assert.equal(hashedCss.status, 200);
    assert.equal(hashedCss.cacheControl, 'public, max-age=31536000, immutable');

    const missingChunk = await page('/_next/static/missing.js');
    assert.equal(missingChunk.status, 404);
    assert.doesNotMatch(missingChunk.cacheControl, /immutable/);

    const unhashedJs = await page('/non-hashed.js');
    assert.equal(unhashedJs.status, 200);
    assert.equal(unhashedJs.cacheControl, 'no-cache, must-revalidate');

    const unhashedCss = await page('/non-hashed.css');
    assert.equal(unhashedCss.status, 200);
    assert.equal(unhashedCss.cacheControl, 'no-cache, must-revalidate');

    const deepChat = await page('/chat/kana-arima?opener=hello');
    assert.equal(deepChat.status, 302);
    assert.equal(deepChat.location, '/chat?id=kana-arima&opener=hello');

    const deepStoryChat = await page('/chat/story/oshi-no-ko?session=s1');
    assert.equal(deepStoryChat.status, 302);
    assert.equal(deepStoryChat.location, '/chat/story?id=oshi-no-ko&session=s1');

    const deepStoryLobby = await page('/stories/oshi-no-ko');
    assert.equal(deepStoryLobby.status, 302);
    assert.equal(deepStoryLobby.location, '/stories?id=oshi-no-ko');

    const missing = await page('/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.body, '<html>Not Found Page</html>');
    assert.equal(missing.cacheControl, 'no-cache, must-revalidate');

    const apiMissing = await fetch(`${base}/api/does-not-exist`);
    assert.equal(apiMissing.status, 404);
    assert.match(apiMissing.headers.get('content-type') || '', /json/);

    const traversal = await page('/..%2f..%2fpackage.json');
    assert.notEqual(traversal.status, 200);
    assert.doesNotMatch(traversal.body, /"name"/);
  } finally {
    srv.closeAllConnections?.();
    await appServer.stop();
    fs.rmSync(staticDir, { recursive: true, force: true });
  }
});

test('Catalog image tags declare explicit dimensions and async decoding, and bundled catalog assets stay under 80 KB', async () => {
  const { MediaAssetStore } = await import('../backend/services/media-asset.store.js');
  const root = process.cwd();

  const characterCard = fs.readFileSync(
    path.join(root, 'nextjs-frontend/components/characters/character-card.tsx'),
    'utf8'
  );
  const characterImgMatch = characterCard.match(/<img[\s\S]*?className="cai-avatar"[\s\S]*?\/>/);
  assert.ok(characterImgMatch, 'character-card.tsx should render an <img className="cai-avatar" />');
  assert.match(characterImgMatch[0], /\bwidth=\{104\}/);
  assert.match(characterImgMatch[0], /\bheight=\{104\}/);
  assert.match(characterImgMatch[0], /\bdecoding="async"/);

  const storyCatalog = fs.readFileSync(
    path.join(root, 'nextjs-frontend/components/story/story-catalog.tsx'),
    'utf8'
  );
  const storyImgMatch = storyCatalog.match(/<img[\s\S]*?className="story-card-cover"[\s\S]*?\/>/);
  assert.ok(storyImgMatch, 'story-catalog.tsx should render an <img className="story-card-cover" />');
  assert.match(storyImgMatch[0], /\bwidth=\{76\}/);
  assert.match(storyImgMatch[0], /\bheight=\{96\}/);
  assert.match(storyImgMatch[0], /\bdecoding="async"/);

  const optimizedAssets = [
    'nextjs-frontend/public/assets/avatars/math-teacher.jpg',
    'nextjs-frontend/public/assets/avatars/kana-arima.png',
    'nextjs-frontend/public/assets/avatars/frieren.png',
    'nextjs-frontend/public/assets/avatars/satoru-gojo.png',
    'nextjs-frontend/public/assets/story/oshi-no-ko/cover.webp'
  ];
  for (const relPath of optimizedAssets) {
    const buf = fs.readFileSync(path.join(root, relPath));
    assert.ok(buf.length > 0 && buf.length < 80 * 1024, `${relPath} must be under 80 KB (got ${buf.length} bytes)`);
    assert.ok(MediaAssetStore.detectRasterMagicBytes(buf), `${relPath} must have valid raster image magic bytes`);
  }
});

test('Render postinstall builds the static frontend only on Render and can be skipped', async () => {
  const { shouldBuildFrontend } = await import('../scripts/render-postinstall.mjs');
  assert.equal(shouldBuildFrontend({}), false);
  assert.equal(shouldBuildFrontend({ CI: 'true' }), false);
  assert.equal(shouldBuildFrontend({ RENDER: 'true' }), true);
  assert.equal(shouldBuildFrontend({ RENDER: 'true', SKIP_FRONTEND_BUILD: '1' }), false);
});
