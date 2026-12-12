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
  writeFile(dir, 'chats.html', '<html>Chats Page</html>');
  writeFile(dir, 'personas.html', '<html>Personas Page</html>');
  writeFile(dir, 'profile.html', '<html>Profile Page</html>');
  writeFile(dir, 'profile-setup.html', '<html>Profile Setup Page</html>');
  writeFile(dir, 'reset-password.html', '<html>Reset Password Page</html>');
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
        robotsTag: res.headers.get('x-robots-tag'),
        body: await res.text()
      };
    };

    const home = await page('/');
    assert.equal(home.status, 200);
    assert.equal(home.body, '<html>Discover Page</html>');
    assert.equal(home.robotsTag, null);
    assert.match(home.csp, /https:\/\/api\.fontshare\.com/);
    assert.match(home.csp, /https:\/\/cdn\.fontshare\.com/);

    const publicPages = [
      ['/stories', '<html>Stories Page</html>'],
      ['/stories?id=oshi-no-ko', '<html>Stories Page</html>'],
      ['/stories/create', '<html>Story Create Page</html>'],
      ['/chat?id=kana', '<html>Chat Page</html>'],
      ['/chat/story?id=oshi', '<html>Story Chat Page</html>'],
      ['/characters', '<html>Characters Page</html>'],
      ['/dashboard', '<html>Discover Page</html>']
    ];
    for (const [route, expectedBody] of publicPages) {
      const res = await page(route);
      assert.equal(res.body, expectedBody);
      assert.equal(res.robotsTag, null, `Expected no X-Robots-Tag on public route ${route}`);
    }

    const staticAsset = await page('/_next/static/chunk.js');
    assert.equal(staticAsset.status, 200);
    assert.equal(staticAsset.robotsTag, null);

    const noindexPages = [
      ['/auth', '<html>Auth Page</html>'],
      ['/auth.html', '<html>Auth Page</html>'],
      ['/auth/', '<html>Auth Page</html>'],
      ['///auth///', '<html>Auth Page</html>'],
      ['/chats', '<html>Chats Page</html>'],
      ['/chats.html', '<html>Chats Page</html>'],
      ['/chats/', '<html>Chats Page</html>'],
      ['/personas', '<html>Personas Page</html>'],
      ['/personas.html', '<html>Personas Page</html>'],
      ['/profile', '<html>Profile Page</html>'],
      ['/profile.html', '<html>Profile Page</html>'],
      ['/profile-setup', '<html>Profile Setup Page</html>'],
      ['/profile-setup.html', '<html>Profile Setup Page</html>'],
      ['/reset-password', '<html>Reset Password Page</html>'],
      ['/reset-password.html', '<html>Reset Password Page</html>'],
      ['/login', '<html>Auth Page</html>'],
      ['/setup', '<html>Profile Setup Page</html>'],
      ['/forgot-password', '<html>Reset Password Page</html>']
    ];
    for (const [route, expectedBody] of noindexPages) {
      const res = await page(route);
      assert.equal(res.status, 200, `Expected 200 on ${route}`);
      assert.equal(res.body, expectedBody);
      assert.equal(res.robotsTag, 'noindex, nofollow', `Expected X-Robots-Tag on ${route}`);
    }

    for (const variant of ['/AUTH', '/AUTH.HTML', '/PROFILE/', '/LOGIN', '/SETUP', '/FORGOT-PASSWORD']) {
      const res = await page(variant);
      assert.equal(res.robotsTag, 'noindex, nofollow', `Expected X-Robots-Tag on variant ${variant}`);
    }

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

test('Express serves discovery endpoints (robots.txt, sitemap.xml, llms.txt, llms-full.txt) with accurate headers and content', async () => {
  const { createApp } = await import('../backend/app.js');
  const { config } = await import('../backend/config/index.js');
  const staticDir = makeNextExportLayout();
  const originalPublicBaseUrl = config.PUBLIC_BASE_URL;
  config.PUBLIC_BASE_URL = 'https://my-c-ai-universe.onrender.com///';

  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;
    const expectedOrigin = 'https://my-c-ai-universe.onrender.com';

    const robotsRes = await fetch(`${base}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.equal(robotsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(robotsRes.headers.get('cache-control'), 'public, max-age=3600');
    const robotsBody = await robotsRes.text();
    assert.match(robotsBody, /^User-agent: \*\nAllow: \/\n/m);
    for (const disallowed of [
      '/api/',
      '/admin',
      '/response-lab',
      '/auth',
      '/reset-password',
      '/profile',
      '/profile-setup',
      '/personas',
      '/chats',
      '/create',
      '/characters/create',
      '/stories/create',
      '/chat'
    ]) {
      assert.ok(robotsBody.includes(`Disallow: ${disallowed}\n`), `Expected robots.txt to disallow ${disallowed}`);
    }
    assert.ok(robotsBody.includes(`Sitemap: ${expectedOrigin}/sitemap.xml`));

    const sitemapRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.equal(sitemapRes.headers.get('content-type'), 'application/xml; charset=utf-8');
    assert.equal(sitemapRes.headers.get('cache-control'), 'public, max-age=3600');
    const sitemapBody = await sitemapRes.text();
    assert.ok(sitemapBody.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(sitemapBody.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
    assert.ok(sitemapBody.includes(`<loc>${expectedOrigin}/</loc>`));
    assert.ok(sitemapBody.includes(`<loc>${expectedOrigin}/characters</loc>`));
    assert.ok(sitemapBody.includes(`<loc>${expectedOrigin}/stories</loc>`));
    assert.ok(sitemapBody.includes('</urlset>'));

    const llmsRes = await fetch(`${base}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    assert.equal(llmsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(llmsRes.headers.get('cache-control'), 'public, max-age=3600');
    const llmsBody = await llmsRes.text();
    assert.ok(llmsBody.startsWith('# My C.AI Universe — Relational Character Studio'));
    assert.ok(llmsBody.includes('Interactive character roleplay directory backed by relational SQL persistence, semantic recall, and multi-variant scene branching.'));
    assert.ok(llmsBody.includes(`${expectedOrigin}/characters`));
    assert.ok(llmsBody.includes(`${expectedOrigin}/stories`));
    assert.ok(llmsBody.includes(`${expectedOrigin}/llms-full.txt`));

    const llmsFullRes = await fetch(`${base}/llms-full.txt`);
    assert.equal(llmsFullRes.status, 200);
    assert.equal(llmsFullRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(llmsFullRes.headers.get('cache-control'), 'public, max-age=3600');
    const llmsFullBody = await llmsFullRes.text();
    assert.ok(llmsFullBody.startsWith('# My C.AI Universe — Relational Character Studio'));
    assert.ok(llmsFullBody.includes('## Public Routes'));
    assert.ok(llmsFullBody.includes(`${expectedOrigin}/`));
    assert.ok(llmsFullBody.includes(`${expectedOrigin}/characters`));
    assert.ok(llmsFullBody.includes(`${expectedOrigin}/stories`));

    // HEAD requests receive valid discovery headers and empty body
    for (const [routePath, expectedType] of [
      ['/robots.txt', 'text/plain; charset=utf-8'],
      ['/sitemap.xml', 'application/xml; charset=utf-8'],
      ['/llms.txt', 'text/plain; charset=utf-8'],
      ['/llms-full.txt', 'text/plain; charset=utf-8']
    ]) {
      const headRes = await fetch(`${base}${routePath}`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get('content-type'), expectedType);
      assert.equal(headRes.headers.get('cache-control'), 'public, max-age=3600');
      assert.equal(await headRes.text(), '');
    }

    // Non-GET/HEAD methods on discovery routes are rejected cleanly with 405
    const postRobots = await fetch(`${base}/robots.txt`, { method: 'POST' });
    assert.equal(postRobots.status, 405);
    assert.equal(postRobots.headers.get('allow'), 'GET, HEAD');

    // Default or invalid PUBLIC_BASE_URL falls back to request Host/protocol headers
    config.PUBLIC_BASE_URL = 'http://localhost:3000';
    const defaultFallbackRes = await fetch(`${base}/robots.txt`, {
      headers: { 'x-forwarded-proto': 'https' }
    });
    assert.equal(defaultFallbackRes.status, 200);
    assert.ok((await defaultFallbackRes.text()).includes(`Sitemap: https://127.0.0.1:${srv.address().port}/sitemap.xml`));

    config.PUBLIC_BASE_URL = 'not-a-valid-url';
    const invalidFallbackRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(invalidFallbackRes.status, 200);
    assert.ok((await invalidFallbackRes.text()).includes(`<loc>${base}/</loc>`));
  } finally {
    config.PUBLIC_BASE_URL = originalPublicBaseUrl;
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
