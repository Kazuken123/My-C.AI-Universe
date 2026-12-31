import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { DEFAULT_SITE_ORIGIN, resolveSiteOrigin } from '../shared/site-origin.js';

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
  writeFile(dir, 'stories/_shell.txt', '0:{"shell":"story"}');
  writeFile(dir, 'chat.html', '<html>Chat Page</html>');
  writeFile(dir, 'chat/_shell.html', '<html>Chat Shell</html>');
  writeFile(dir, 'chat/_shell.txt', '0:{"shell":"chat"}');
  writeFile(dir, 'chat/story.html', '<html>Story Chat Page</html>');
  writeFile(dir, 'chat/story/_shell.html', '<html>Story Chat Shell</html>');
  writeFile(dir, 'chat/story/_shell.txt', '0:{"shell":"story-chat"}');
  writeFile(dir, 'characters.html', '<html>Characters Page</html>');
  writeFile(dir, 'auth.html', '<html>Auth Page</html>');
  writeFile(dir, 'chats.html', '<html>Chats Page</html>');
  writeFile(dir, 'personas.html', '<html>Personas Page</html>');
  writeFile(dir, 'profile.html', '<html>Profile Page</html>');
  writeFile(dir, 'profile-setup.html', '<html>Profile Setup Page</html>');
  writeFile(dir, 'reset-password.html', '<html>Reset Password Page</html>');
  writeFile(dir, 'admin.html', '<html>Protected Admin Page</html>');
  writeFile(dir, 'admin.txt', '0:["$","title",null,{"children":"Protected Admin RSC Payload"}]');
  writeFile(dir, 'admin/index.html', '<html>Protected Admin Index Page</html>');
  writeFile(dir, 'response-lab.html', '<html>Protected Response Lab Page</html>');
  writeFile(dir, 'response-lab.txt', '0:["$","title",null,{"children":"Protected Response Lab RSC Payload"}]');
  writeFile(dir, 'response-lab/index.html', '<html>Protected Response Lab Index Page</html>');
  writeFile(dir, 'js/admin-page.js', 'console.log("protected admin script");');
  writeFile(dir, 'css/admin.css', 'body { color: red; }');
  writeFile(dir, '_next/static/chunk.js', 'console.log(1)');
  writeFile(dir, '_next/static/css/app.css', 'body { color: white; }');
  writeFile(dir, 'non-hashed.js', 'console.log("unhashed")');
  writeFile(dir, 'non-hashed.css', 'body { margin: 0; }');
  return dir;
}

test('Express serves a Next.js static export with clean URLs, aliases, 404 page, entity validation, and _shell blocking', async () => {
  const { createApp } = await import('../backend/app.js');
  const { characterRepository, storyRepository, userRepository } = await import('../backend/repositories/index.js');
  const { authService } = await import('../backend/services/auth.service.js');
  const { User } = await import('../backend/models/User.js');
  const staticDir = makeNextExportLayout();
  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);

  const charId = 'kana-arima';
  const publicStoryId = 'oshi-no-ko';
  const draftStoryId = 'secret-draft-story';
  const ownerUserId = 'usr_static_export_owner';
  const otherUserId = 'usr_static_export_other';
  const adminUserId = 'usr_static_export_admin';

  try {
    if (!srv.listening) await once(srv, 'listening');

    const ownerUser = await userRepository.create(new User({
      id: ownerUserId,
      username: 'storyowner',
      email: 'storyowner@example.com',
      displayName: 'Story Owner',
      role: 'user',
      passwordHash: 'hash_owner'
    }));
    const otherUser = await userRepository.create(new User({
      id: otherUserId,
      username: 'othervisitor',
      email: 'othervisitor@example.com',
      displayName: 'Other Visitor',
      role: 'user',
      passwordHash: 'hash_other'
    }));
    const adminUser = await userRepository.create(new User({
      id: adminUserId,
      username: 'staticadmin',
      email: 'staticadmin@example.com',
      displayName: 'Static Admin',
      role: 'admin',
      passwordHash: 'hash_admin'
    }));

    const ownerToken = authService.generateToken(ownerUser);
    const otherToken = authService.generateToken(otherUser);
    const adminToken = authService.generateToken(adminUser);

    await characterRepository.save({
      id: charId,
      name: 'Kana Arima',
      tagline: 'Former child prodigy actress',
      greeting: 'Hey there!'
    });
    await storyRepository.save({
      id: publicStoryId,
      originType: 'original',
      title: 'Oshi no Ko Stage',
      tagline: 'Public story world',
      visibility: 'public',
      ownerUserId: ownerUser.id,
      creator: '@storyowner'
    });
    await storyRepository.save({
      id: draftStoryId,
      originType: 'original',
      title: 'Secret Draft World',
      tagline: 'Private draft story',
      visibility: 'draft',
      ownerUserId: ownerUser.id,
      creator: '@storyowner'
    });

    const base = `http://127.0.0.1:${srv.address().port}`;
    const page = async (p, extraHeaders = {}) => {
      const res = await fetch(`${base}${p}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html', ...extraHeaders }
      });
      return {
        status: res.status,
        location: res.headers.get('location'),
        robots: res.headers.get('x-robots-tag'),
        cacheControl: res.headers.get('cache-control') || '',
        csp: res.headers.get('content-security-policy') || '',
        robotsTag: res.headers.get('x-robots-tag'),
        body: await res.text()
      };
    };

    const home = await page('/');
    assert.equal(home.status, 200);
    assert.equal(home.body, '<html>Discover Page</html>');
    assert.equal(home.robotsTag, null);
    assert.equal(home.cacheControl, 'no-cache, must-revalidate');
    assert.match(home.csp, /https:\/\/api\.fontshare\.com/);
    assert.match(home.csp, /https:\/\/cdn\.fontshare\.com/);

    const publicPages = [
      ['/stories', '<html>Stories Page</html>'],
      [`/stories?id=${publicStoryId}`, '<html>Stories Page</html>'],
      ['/stories/create', '<html>Story Create Page</html>'],
      ['/chat', '<html>Chat Page</html>'],
      [`/chat?id=${charId}`, '<html>Chat Page</html>'],
      [`/chat/story?id=${publicStoryId}`, '<html>Story Chat Page</html>'],
      ['/characters', '<html>Characters Page</html>'],
    ];
    for (const [route, expectedBody] of publicPages) {
      const res = await page(route);
      assert.equal(res.status, 200, `Expected 200 on public route ${route}`);
      assert.equal(res.body, expectedBody);
      assert.equal(res.robotsTag, null, `Expected no X-Robots-Tag on public route ${route}`);
      assert.equal(res.cacheControl, 'no-cache, must-revalidate', `Expected no-cache on ${route}`);
    }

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
    const aliasExpectations = [
      ['/dashboard', '/'],
      ['/dashboard/', '/'],
      ['/login', '/auth'],
      ['/login?return=%2Fprofile', '/auth?return=%2Fprofile'],
      ['/setup', '/profile-setup'],
      ['/forgot-password', '/reset-password'],
      ['/create-story', '/stories/create'],
      ['/story', '/stories'],
      [`/story?id=${publicStoryId}`, `/stories?id=${publicStoryId}`]
    ];
    for (const [aliasPath, expectedLocation] of aliasExpectations) {
      const aliasRes = await page(aliasPath);
      assert.equal(aliasRes.status, 301, `Expected 301 for alias ${aliasPath}`);
      assert.equal(aliasRes.location, expectedLocation, `Expected Location ${expectedLocation} for alias ${aliasPath}`);
      if (/^\/(login|setup|forgot-password)([/?]|$)/.test(aliasPath)) {
        assert.equal(aliasRes.robotsTag, 'noindex, nofollow');
      }
    }

    // Valid dynamic entity deep links redirect with preserved query params
    const deepChat = await page(`/chat/${charId}?opener=hello`);
    assert.equal(deepChat.status, 302);
    assert.equal(deepChat.location, `/chat?id=${charId}&opener=hello`);

    const deepStoryChat = await page(`/chat/story/${publicStoryId}?session=s1`);
    assert.equal(deepStoryChat.status, 302);
    assert.equal(deepStoryChat.location, `/chat/story?id=${publicStoryId}&session=s1`);

    const deepStoryLobby = await page(`/stories/${publicStoryId}`);
    assert.equal(deepStoryLobby.status, 302);
    assert.equal(deepStoryLobby.location, `/stories?id=${publicStoryId}`);

    // Nonexistent dynamic entity deep links return HTTP 404 directly (no 302)
    for (const missingPath of ['/stories/nonexistent', '/chat/nonexistent', '/chat/story/nonexistent']) {
      const res = await page(missingPath);
      assert.equal(res.status, 404, `Expected 404 for ${missingPath}`);
      assert.equal(res.location, null, `Expected no Location header for ${missingPath}`);
      assert.equal(res.body, '<html>Not Found Page</html>');
    }

    // Nonexistent query-parameter entity IDs return HTTP 404
    for (const missingQuery of [
      '/stories?id=nonexistent',
      '/stories.html?id=nonexistent',
      '/chat?id=nonexistent',
      '/chat.html?id=nonexistent',
      '/chat/story?id=nonexistent',
      '/chat/story.html?id=nonexistent'
    ]) {
      const res = await page(missingQuery);
      assert.equal(res.status, 404, `Expected 404 for ${missingQuery}`);
      assert.equal(res.body, '<html>Not Found Page</html>');
    }

    // Internal _shell routes return HTTP 404 with X-Robots-Tag: noindex, nofollow
    for (const shellPath of [
      '/stories/_shell',
      '/stories/_shell.html',
      '/stories/_shell.txt',
      '/chat/_shell',
      '/chat/_shell.html',
      '/chat/_shell.txt',
      '/chat/story/_shell',
      '/chat/story/_shell.html',
      '/chat/story/_shell.txt'
    ]) {
      const res = await page(shellPath);
      assert.equal(res.status, 404, `Expected 404 for ${shellPath}`);
      assert.equal(res.robots, 'noindex, nofollow', `Expected X-Robots-Tag on ${shellPath}`);
      assert.equal(res.body, '<html>Not Found Page</html>');
    }

    // Draft story visibility: hidden from unauthenticated & other users, visible to owner & admin
    assert.equal((await page(`/stories/${draftStoryId}`)).status, 404);
    assert.equal((await page(`/stories?id=${draftStoryId}`)).status, 404);
    assert.equal((await page(`/chat/story/${draftStoryId}`)).status, 404);
    assert.equal((await page(`/stories/${draftStoryId}`, { Authorization: `Bearer ${otherToken}` })).status, 404);

    const ownerDraftRedirect = await page(`/stories/${draftStoryId}`, { Authorization: `Bearer ${ownerToken}` });
    assert.equal(ownerDraftRedirect.status, 302);
    assert.equal(ownerDraftRedirect.location, `/stories?id=${draftStoryId}`);

    const ownerDraftQuery = await page(`/stories?id=${draftStoryId}`, { Cookie: `cai_auth_token=${ownerToken}` });
    assert.equal(ownerDraftQuery.status, 200);

    const adminDraftRedirect = await page(`/chat/story/${draftStoryId}`, { Authorization: `Bearer ${adminToken}` });
    assert.equal(adminDraftRedirect.status, 302);
    assert.equal(adminDraftRedirect.location, `/chat/story?id=${draftStoryId}`);

    // Malformed URL encoding fails safe with HTTP 400 via canonicalizeWebPath guard rather than 500
    assert.equal((await page('/stories/%E0%A4%A')).status, 400);
    assert.equal((await page('/chat/%E0%A4%A')).status, 400);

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

    // Preloaded static HTML and 404 responses perform zero per-request filesystem checks
    let perRequestFsCalls = 0;
    const origExistsSync = fs.existsSync;
    const origStatSync = fs.statSync;
    fs.existsSync = (...args) => {
      perRequestFsCalls += 1;
      return origExistsSync(...args);
    };
    fs.statSync = (...args) => {
      perRequestFsCalls += 1;
      return origStatSync(...args);
    };
    try {
      assert.equal((await page('/stories')).status, 200);
      assert.equal((await page('/dashboard')).status, 301);
      assert.equal((await page('/does-not-exist')).status, 404);
      assert.equal((await page('/stories/_shell')).status, 404);
      assert.equal((await page('/stories/nonexistent')).status, 404);
      assert.equal(perRequestFsCalls, 0, 'Expected zero per-request fs.existsSync/statSync calls');
    } finally {
      fs.existsSync = origExistsSync;
      fs.statSync = origStatSync;
    }
  } finally {
    await storyRepository.deleteById(publicStoryId).catch(() => {});
    await storyRepository.deleteById(draftStoryId).catch(() => {});
    await characterRepository.deleteById(charId).catch(() => {});
    await userRepository.deleteById(ownerUserId).catch(() => {});
    await userRepository.deleteById(otherUserId).catch(() => {});
    await userRepository.deleteById(adminUserId).catch(() => {});
    srv.closeAllConnections?.();
    await appServer.stop();
    fs.rmSync(staticDir, { recursive: true, force: true });
  }
});

test('Admin web guard decodes and canonicalizes paths to block unauthenticated bypass variants while allowing admins', async () => {
  const { createApp, canonicalizeWebPath, isProtectedAdminWebPath } = await import('../backend/app.js');
  const { authService } = await import('../backend/services/auth.service.js');
  const { User } = await import('../backend/models/User.js');
  const { getDatabase } = await import('../backend/db/database.js');

  assert.equal(canonicalizeWebPath('/%61dmin'), '/admin');
  assert.equal(canonicalizeWebPath('/admin//'), '/admin');
  assert.equal(canonicalizeWebPath('/./admin/index.html'), '/admin/index.html');
  assert.equal(canonicalizeWebPath('/admin\\index.html'), '/admin/index.html');
  assert.equal(canonicalizeWebPath('/admin.html. '), '/admin.html');
  assert.equal(canonicalizeWebPath('/%E0%A4%A'), null);
  assert.equal(canonicalizeWebPath('/admin%00'), null);
  assert.equal(isProtectedAdminWebPath('/%61dmin/index.html'), true);
  assert.equal(isProtectedAdminWebPath('/%72esponse-lab.html'), true);
  assert.equal(isProtectedAdminWebPath('/js/admin-page.js'), true);
  assert.equal(isProtectedAdminWebPath('/css/admin.css'), true);
  assert.equal(isProtectedAdminWebPath('/stories'), false);
  assert.equal(isProtectedAdminWebPath('/admin-public'), false);

  // Verify linear-time canonicalization on adversarial repeated-character inputs (no ReDoS)
  const start = performance.now();
  assert.equal(canonicalizeWebPath(`/${'/'.repeat(50000)}admin///`), '/admin');
  assert.equal(canonicalizeWebPath(`/admin${'\t'.repeat(50000)}`), '/admin');
  assert.equal(canonicalizeWebPath(`/${'\t'.repeat(50000)}a`).length, 50002);
  assert.ok(performance.now() - start < 500, 'canonicalizeWebPath should run in linear time');

  const { adminWebRateLimiter } = await import('../backend/middlewares/security.js');
  adminWebRateLimiter.resetAll();

  const staticDir = makeNextExportLayout();
  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;

    const blockedHtmlPaths = [
      '/admin',
      '/admin/',
      '/admin//',
      '/admin/index.html',
      '/./admin/index.html',
      '/%61dmin',
      '/%61dmin.html',
      '/%61dmin/index.html',
      '/ADMIN/INDEX.HTML',
      '/response-lab',
      '/response-lab/',
      '/response-lab/index.html',
      '/%72esponse-lab',
      '/%72esponse-lab.html',
      '/%72esponse-lab/index.html'
    ];

    for (const reqPath of blockedHtmlPaths) {
      const res = await fetch(`${base}${reqPath}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' }
      });
      const body = await res.text();
      assert.ok(
        res.status === 302 || res.status === 403,
        `Expected 302 or 403 for unauthenticated ${reqPath}, got ${res.status}`
      );
      assert.doesNotMatch(body, /Protected (Admin|Response Lab)/);
    }

    for (const assetPath of [
      '/js/admin-page.js',
      '/%6as/admin-page.js',
      '/css/admin.css',
      '/%63ss/admin.css',
      '/admin.txt',
      '/%61dmin.txt',
      '/response-lab.txt',
      '/%72esponse-lab.txt'
    ]) {
      const res = await fetch(`${base}${assetPath}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' }
      });
      const body = await res.text();
      assert.equal(res.status, 403, `Expected 403 for unauthenticated asset ${assetPath}, got ${res.status}`);
      assert.doesNotMatch(body, /protected admin script|color: red|Protected (Admin|Response Lab) RSC Payload/);
    }

    const malformed = await fetch(`${base}/%E0%A4%A`, {
      redirect: 'manual',
      headers: { Accept: 'text/html' }
    });
    assert.equal(malformed.status, 400);

    // Authenticated admin sessions continue to access protected pages and assets
    const db = getDatabase();
    await db
      .prepare("INSERT OR REPLACE INTO users (id,username,password_hash,display_name,role,created_at,updated_at) VALUES (?,?,?,?,?,'now','now')")
      .run('static_admin_1', 'static_admin_1', 'hash_admin', 'Static Admin', 'admin');
    const adminToken = authService.generateToken(
      new User({
        id: 'static_admin_1',
        username: 'static_admin_1',
        displayName: 'Static Admin',
        role: 'admin',
        passwordHash: 'hash_admin'
      })
    );
    const adminHeaders = {
      Accept: 'text/html',
      Cookie: `cai_auth_token=${encodeURIComponent(adminToken)}`
    };

    const adminPage = await fetch(`${base}/admin`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(adminPage.status, 200);
    assert.ok(Number(adminPage.headers.get('x-ratelimit-limit')) > 0, 'Expected rate-limit header on /admin');
    assert.match(await adminPage.text(), /Protected Admin Page/);

    const adminIndex = await fetch(`${base}/admin/index.html`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(adminIndex.status, 200);
    assert.match(await adminIndex.text(), /Protected Admin Index Page/);

    const labIndex = await fetch(`${base}/response-lab/index.html`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(labIndex.status, 200);
    assert.match(await labIndex.text(), /Protected Response Lab Index Page/);

    const adminJs = await fetch(`${base}/js/admin-page.js`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(adminJs.status, 200);
    assert.match(await adminJs.text(), /protected admin script/);

    const adminCss = await fetch(`${base}/css/admin.css`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(adminCss.status, 200);
    assert.match(await adminCss.text(), /color: red/);

    const adminRsc = await fetch(`${base}/admin.txt`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(adminRsc.status, 200);
    assert.match(await adminRsc.text(), /Protected Admin RSC Payload/);

    const labRsc = await fetch(`${base}/response-lab.txt`, { redirect: 'manual', headers: adminHeaders });
    assert.equal(labRsc.status, 200);
    assert.match(await labRsc.text(), /Protected Response Lab RSC Payload/);
  } finally {
    adminWebRateLimiter.resetAll();
    srv.closeAllConnections?.();
    await appServer.stop();
    fs.rmSync(staticDir, { recursive: true, force: true });
  }
});

test('Express serves discovery endpoints (robots.txt, sitemap.xml, llms.txt, llms-full.txt) with accurate headers and content', async () => {
  const { createApp } = await import('../backend/app.js');
  const staticDir = makeNextExportLayout();
  const originalPublicBaseUrl = process.env.PUBLIC_BASE_URL;
  process.env.PUBLIC_BASE_URL = 'https://public.example.test///';

  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;
    const expectedOrigin = 'https://public.example.test';

    const robotsRes = await fetch(`${base}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.equal(robotsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(robotsRes.headers.get('cache-control'), 'public, max-age=3600');
    const robotsBody = await robotsRes.text();
    assert.match(robotsBody, /^User-agent: \*\nAllow: \/\n/m);
    assert.ok(
      robotsBody.includes('Allow: /api/characters\n'),
      'Expected robots.txt to allow public catalog API /api/characters for homepage crawler rendering'
    );
    assert.ok(
      !robotsBody.includes('Allow: /api/stories\n'),
      'Expected robots.txt not to allow /api/stories while /stories stays hidden from search'
    );
    for (const disallowed of [
      '/api/',
      '/admin',
      '/response-lab',
      '/create',
      '/characters/create',
      '/stories/create',
      '/chat$',
      '/chat/',
      '/chat?',
      '/chat.html'
    ]) {
      assert.ok(robotsBody.includes(`Disallow: ${disallowed}\n`), `Expected robots.txt to disallow ${disallowed}`);
    }
    for (const route of ['/stories', '/auth', '/reset-password', '/profile', '/profile-setup', '/personas', '/chats']) {
      assert.ok(!robotsBody.includes(`Disallow: ${route}\n`), `${route} must remain crawlable so bots can read noindex`);
    }
    assert.ok(robotsBody.includes(`Sitemap: ${expectedOrigin}/sitemap.xml`));

    for (const apiPath of ['/api/test', '/api/characters', '/api/stories']) {
      const apiRes = await fetch(`${base}${apiPath}`);
      assert.equal(apiRes.status, 200, `Expected ${apiPath} to return 200`);
      assert.equal(
        apiRes.headers.get('x-robots-tag'),
        'noindex, nofollow',
        `Expected ${apiPath} to send X-Robots-Tag: noindex, nofollow`
      );
    }

    const sitemapRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.equal(sitemapRes.headers.get('content-type'), 'application/xml; charset=utf-8');
    assert.equal(sitemapRes.headers.get('cache-control'), 'public, max-age=3600');
    const sitemapBody = await sitemapRes.text();
    assert.ok(sitemapBody.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(sitemapBody.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
    assert.deepEqual([...sitemapBody.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, loc]) => loc), [
      `${expectedOrigin}/`
    ]);
    assert.ok(sitemapBody.includes('</urlset>'));

    const llmsRes = await fetch(`${base}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    assert.equal(llmsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(llmsRes.headers.get('cache-control'), 'public, max-age=3600');
    const llmsBody = await llmsRes.text();
    assert.ok(llmsBody.startsWith('# My C.AI Universe — Relational Character Studio'));
    assert.ok(llmsBody.includes('Interactive character roleplay directory backed by relational SQL persistence, semantic recall, and multi-variant scene branching.'));
    assert.ok(!llmsBody.includes(`${expectedOrigin}/characters`));
    assert.ok(!llmsBody.includes(`${expectedOrigin}/stories`));
    assert.ok(llmsBody.includes(`${expectedOrigin}/llms-full.txt`));

    const llmsFullRes = await fetch(`${base}/llms-full.txt`);
    assert.equal(llmsFullRes.status, 200);
    assert.equal(llmsFullRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(llmsFullRes.headers.get('cache-control'), 'public, max-age=3600');
    const llmsFullBody = await llmsFullRes.text();
    assert.ok(llmsFullBody.startsWith('# My C.AI Universe — Relational Character Studio'));
    assert.ok(llmsFullBody.includes('## Public Routes'));
    assert.ok(llmsFullBody.includes(`${expectedOrigin}/`));
    assert.ok(!llmsFullBody.includes(`${expectedOrigin}/characters`));
    assert.ok(!llmsFullBody.includes(`${expectedOrigin}/stories`));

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

    const alternateHostResponse = await fetch(`${base}/sitemap.xml`, {
      headers: { host: 'other.example.test', 'x-forwarded-proto': 'http' }
    });
    assert.equal(alternateHostResponse.status, 200);
    assert.equal(await alternateHostResponse.text(), sitemapBody);
    assert.equal(resolveSiteOrigin('file:///tmp', 'https://preview.example.test/path'), 'https://preview.example.test');
    assert.equal(resolveSiteOrigin('invalid'), DEFAULT_SITE_ORIGIN);
  } finally {
    if (originalPublicBaseUrl === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = originalPublicBaseUrl;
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

test('GET /healthz returns RENDER_GIT_COMMIT when set or null when unset', async () => {
  const { createApp } = await import('../backend/app.js');
  const prevCommit = process.env.RENDER_GIT_COMMIT;
  const appServer = createApp({ staticWebDir: null });
  const srv = appServer.start(0);
  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;

    delete process.env.RENDER_GIT_COMMIT;
    const unsetRes = await fetch(`${base}/healthz`);
    assert.equal(unsetRes.status, 200);
    const unsetBody = await unsetRes.json();
    assert.equal(unsetBody.status, 'ok');
    assert.equal(unsetBody.commit, null);

    process.env.RENDER_GIT_COMMIT = '0123456789abcdef0123456789abcdef01234567';
    const setRes = await fetch(`${base}/healthz`);
    assert.equal(setRes.status, 200);
    const setBody = await setRes.json();
    assert.equal(setBody.status, 'ok');
    assert.equal(setBody.commit, '0123456789abcdef0123456789abcdef01234567');
  } finally {
    if (prevCommit === undefined) {
      delete process.env.RENDER_GIT_COMMIT;
    } else {
      process.env.RENDER_GIT_COMMIT = prevCommit;
    }
    srv.closeAllConnections?.();
    await appServer.stop();
  }
});

test('Render Blueprint and root package.json use explicit build:web instead of postinstall', () => {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.postinstall, undefined);
  assert.match(pkg.scripts['build:web'] || '', /npm --prefix nextjs-frontend ci --include=dev && npm --prefix nextjs-frontend run build:app/);
  assert.equal(fs.existsSync(path.join(rootDir, 'scripts', 'render-postinstall.mjs')), false);

  const renderYaml = fs.readFileSync(path.join(rootDir, 'render.yaml'), 'utf8');
  assert.match(renderYaml, /buildCommand:\s*npm ci && npm run build:web/);
  assert.match(renderYaml, /startCommand:\s*npm start/);
  assert.match(renderYaml, /healthCheckPath:\s*\/healthz/);
  assert.match(renderYaml, /autoDeploy:\s*false/);
  assert.match(renderYaml, /key:\s*SKIP_NEXT_BUILD_CHECKS\s*\n\s*value:\s*['"]?1['"]?/);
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
  assert.match(rootLayout, /PUBLIC_BASE_URL/);
  const origin = resolveSiteOrigin(
    process.env.TEST_STATIC_SITE_ORIGIN,
    process.env.PUBLIC_BASE_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.RENDER_EXTERNAL_URL
  );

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
  const noindexFiles = new Set([
    'stories.html', 'auth.html', 'chats.html', 'personas.html', 'profile.html',
    'profile-setup.html', 'reset-password.html', 'settings.html'
  ]);
  for (const htmlFile of htmlFiles) {
    const rel = path.relative(outDir, htmlFile).replaceAll(path.sep, '/');
    const html = fs.readFileSync(htmlFile, 'utf8');
    const matches = [...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]+)"\s*\/?>/g)];
    assert.equal(matches.length, 1, `Expected exactly one canonical link in ${rel}, found ${matches.length}`);
    if (rel === 'index.html') {
      const expected = rootLayout.match(/verification:\s*\{\s*google:\s*'([A-Za-z0-9_-]+)'/);
      assert.ok(expected, 'Expected a Google Search Console value in the root metadata');
      const head = html.slice(0, html.indexOf('</head>'));
      const verificationTags = [...head.matchAll(/<meta name="google-site-verification" content="([^"]+)"\s*\/?>/g)];
      assert.equal(verificationTags.length, 1, 'Expected exactly one Search Console tag in the homepage head');
      assert.ok(verificationTags[0][1] === expected[1], 'Search Console tag must match the configured value');
    }
    if (noindexFiles.has(rel)) {
      assert.match(html, /<meta name="robots" content="noindex, nofollow"\s*\/?>/, `Expected noindex in ${rel}`);
    }
    const href = matches[0][1];
    assert.equal(new URL(href).origin, origin, `Unexpected canonical origin in ${rel}`);
    canonicalByRel.set(rel, href);
  }

  const expectedCanonicals = {
    'index.html': `${origin}`,
    'characters.html': `${origin}`,
    'create.html': `${origin}/create`,
    'characters/create.html': `${origin}/create`,
    'stories.html': `${origin}/stories`,
    'stories/create.html': `${origin}/stories/create`,
    'auth.html': `${origin}/auth`,
    'personas.html': `${origin}/personas`,
    'profile.html': `${origin}/profile`,
    'settings.html': `${origin}/settings`,
    'profile-setup.html': `${origin}/profile-setup`,
    'reset-password.html': `${origin}/reset-password`,
    'chat.html': `${origin}/chat`,
    'chat/story.html': `${origin}/chat/story`,
    'chats.html': `${origin}/chats`,
    'admin.html': `${origin}/admin`,
    'response-lab.html': `${origin}/response-lab`
  };

  for (const [rel, expectedHref] of Object.entries(expectedCanonicals)) {
    assert.equal(new URL(canonicalByRel.get(rel)).href, new URL(expectedHref).href, `Unexpected canonical URL for ${rel}`);
  }
});
