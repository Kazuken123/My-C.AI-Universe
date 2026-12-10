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
        csp: res.headers.get('content-security-policy') || '',
        body: await res.text()
      };
    };

    const home = await page('/');
    assert.equal(home.status, 200);
    assert.equal(home.body, '<html>Discover Page</html>');
    assert.match(home.csp, /https:\/\/api\.fontshare\.com/);
    assert.match(home.csp, /https:\/\/cdn\.fontshare\.com/);

    assert.equal((await page('/stories')).body, '<html>Stories Page</html>');
    assert.equal((await page('/stories?id=oshi-no-ko')).body, '<html>Stories Page</html>');
    assert.equal((await page('/stories/create')).body, '<html>Story Create Page</html>');
    assert.equal((await page('/chat?id=kana')).body, '<html>Chat Page</html>');
    assert.equal((await page('/chat/story?id=oshi')).body, '<html>Story Chat Page</html>');
    assert.equal((await page('/characters')).body, '<html>Characters Page</html>');

    const aliasExpectations = [
      ['/dashboard', '/'],
      ['/dashboard/', '/'],
      ['/login', '/auth'],
      ['/login?return=%2Fprofile', '/auth?return=%2Fprofile'],
      ['/setup', '/profile-setup'],
      ['/forgot-password', '/reset-password'],
      ['/create-story', '/stories/create'],
      ['/story', '/stories'],
      ['/story?id=oshi-no-ko', '/stories?id=oshi-no-ko']
    ];
    for (const [aliasPath, expectedLocation] of aliasExpectations) {
      const aliasRes = await page(aliasPath);
      assert.equal(aliasRes.status, 301, `Expected 301 for alias ${aliasPath}`);
      assert.equal(aliasRes.location, expectedLocation, `Expected Location ${expectedLocation} for alias ${aliasPath}`);
    }

    assert.equal((await page('/_next/static/chunk.js')).status, 200);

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

test('Render postinstall builds the static frontend only on Render and can be skipped', async () => {
  const { shouldBuildFrontend } = await import('../scripts/render-postinstall.mjs');
  assert.equal(shouldBuildFrontend({}), false);
  assert.equal(shouldBuildFrontend({ CI: 'true' }), false);
  assert.equal(shouldBuildFrontend({ RENDER: 'true' }), true);
  assert.equal(shouldBuildFrontend({ RENDER: 'true', SKIP_FRONTEND_BUILD: '1' }), false);
});

function walkFiles(dir, predicate, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, results);
    } else if (predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test('Next.js routes configure metadataBase and canonical tags in source and static export HTML', () => {
  const frontendDir = path.resolve(process.cwd(), 'nextjs-frontend');
  const appDir = path.join(frontendDir, 'app');
  const rootLayout = fs.readFileSync(path.join(appDir, 'layout.tsx'), 'utf8');
  assert.match(rootLayout, /metadataBase:/);
  assert.match(rootLayout, /NEXT_PUBLIC_SITE_URL/);
  assert.match(rootLayout, /RENDER_EXTERNAL_URL/);
  assert.match(rootLayout, /https:\/\/my-c-ai-universe\.onrender\.com/);

  const pageFiles = walkFiles(appDir, (_full, name) => name === 'page.tsx');
  assert.ok(pageFiles.length > 0, 'Expected Next.js page.tsx files');
  for (const pageFile of pageFiles) {
    const content = fs.readFileSync(pageFile, 'utf8');
    const siblingLayout = path.join(path.dirname(pageFile), 'layout.tsx');
    const layoutContent = fs.existsSync(siblingLayout) ? fs.readFileSync(siblingLayout, 'utf8') : '';
    const hasCanonical =
      /alternates:\s*\{[^}]*canonical\b/s.test(content) ||
      /alternates:\s*\{[^}]*canonical\b/s.test(layoutContent) ||
      /export\s*\{[^}]*metadata[^}]*\}\s*from\s+['"]@\/app\//.test(content);
    assert.equal(
      hasCanonical,
      true,
      `Expected canonical metadata in ${path.relative(process.cwd(), pageFile)} or sibling layout.tsx`
    );
  }

  const outDir = path.join(frontendDir, 'out');
  if (!fs.existsSync(outDir)) return;

  const htmlFiles = walkFiles(outDir, (full, name) => {
    if (!name.endsWith('.html')) return false;
    const rel = path.relative(outDir, full).replaceAll(path.sep, '/');
    return rel !== '404.html' && rel !== '404/index.html' && rel !== '_not-found.html';
  });
  assert.ok(htmlFiles.length > 0, 'Expected exported HTML files in nextjs-frontend/out');

  const canonicalByRel = new Map();
  for (const htmlFile of htmlFiles) {
    const rel = path.relative(outDir, htmlFile).replaceAll(path.sep, '/');
    const html = fs.readFileSync(htmlFile, 'utf8');
    const matches = [...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?>/g)];
    assert.equal(matches.length, 1, `Expected exactly one canonical link in ${rel}, found ${matches.length}`);
    const href = matches[0][1];
    assert.match(href, /^https:\/\/my-c-ai-universe\.onrender\.com(\/.*)?$/, `Expected absolute canonical URL in ${rel}`);
    canonicalByRel.set(rel, href);
  }

  const expectedCanonicals = {
    'index.html': 'https://my-c-ai-universe.onrender.com',
    'characters.html': 'https://my-c-ai-universe.onrender.com',
    'create.html': 'https://my-c-ai-universe.onrender.com/create',
    'characters/create.html': 'https://my-c-ai-universe.onrender.com/create',
    'stories.html': 'https://my-c-ai-universe.onrender.com/stories',
    'stories/create.html': 'https://my-c-ai-universe.onrender.com/stories/create',
    'auth.html': 'https://my-c-ai-universe.onrender.com/auth',
    'personas.html': 'https://my-c-ai-universe.onrender.com/personas',
    'profile.html': 'https://my-c-ai-universe.onrender.com/profile',
    'profile-setup.html': 'https://my-c-ai-universe.onrender.com/profile-setup',
    'reset-password.html': 'https://my-c-ai-universe.onrender.com/reset-password',
    'chat.html': 'https://my-c-ai-universe.onrender.com/chat',
    'chat/story.html': 'https://my-c-ai-universe.onrender.com/chat/story',
    'chats.html': 'https://my-c-ai-universe.onrender.com/chats',
    'admin.html': 'https://my-c-ai-universe.onrender.com/admin',
    'response-lab.html': 'https://my-c-ai-universe.onrender.com/response-lab'
  };

  for (const [rel, expectedHref] of Object.entries(expectedCanonicals)) {
    assert.equal(canonicalByRel.get(rel), expectedHref, `Unexpected canonical URL for ${rel}`);
  }
});
