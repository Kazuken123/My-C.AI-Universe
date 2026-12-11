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
  writeFile(dir, 'admin.html', '<html>Protected Admin Page</html>');
  writeFile(dir, 'admin/index.html', '<html>Protected Admin Index Page</html>');
  writeFile(dir, 'response-lab.html', '<html>Protected Response Lab Page</html>');
  writeFile(dir, 'response-lab/index.html', '<html>Protected Response Lab Index Page</html>');
  writeFile(dir, 'js/admin-page.js', 'console.log("protected admin script");');
  writeFile(dir, 'css/admin.css', 'body { color: red; }');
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
    assert.equal((await page('/login')).body, '<html>Auth Page</html>');
    assert.equal((await page('/setup')).body, '<html>Profile Setup Page</html>');
    assert.equal((await page('/dashboard')).body, '<html>Discover Page</html>');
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

    for (const assetPath of ['/js/admin-page.js', '/%6as/admin-page.js', '/css/admin.css', '/%63ss/admin.css']) {
      const res = await fetch(`${base}${assetPath}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' }
      });
      const body = await res.text();
      assert.equal(res.status, 403, `Expected 403 for unauthenticated asset ${assetPath}, got ${res.status}`);
      assert.doesNotMatch(body, /protected admin script|color: red/);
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
  } finally {
    adminWebRateLimiter.resetAll();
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
