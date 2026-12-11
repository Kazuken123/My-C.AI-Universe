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
  writeFile(dir, 'chat/_shell.html', '<html>Chat Shell</html>');
  writeFile(dir, 'chat/story.html', '<html>Story Chat Page</html>');
  writeFile(dir, 'chat/story/_shell.html', '<html>Story Chat Shell</html>');
  writeFile(dir, 'characters.html', '<html>Characters Page</html>');
  writeFile(dir, 'auth.html', '<html>Auth Page</html>');
  writeFile(dir, 'profile-setup.html', '<html>Profile Setup Page</html>');
  writeFile(dir, '_next/static/chunk.js', 'console.log(1)');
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
    assert.equal((await page(`/stories?id=${publicStoryId}`)).status, 200);
    assert.equal((await page(`/stories?id=${publicStoryId}`)).body, '<html>Stories Page</html>');
    assert.equal((await page('/stories/create')).body, '<html>Story Create Page</html>');
    assert.equal((await page('/chat')).body, '<html>Chat Page</html>');
    assert.equal((await page(`/chat?id=${charId}`)).status, 200);
    assert.equal((await page(`/chat?id=${charId}`)).body, '<html>Chat Page</html>');
    assert.equal((await page(`/chat/story?id=${publicStoryId}`)).status, 200);
    assert.equal((await page(`/chat/story?id=${publicStoryId}`)).body, '<html>Story Chat Page</html>');
    assert.equal((await page('/characters')).body, '<html>Characters Page</html>');
    assert.equal((await page('/login')).body, '<html>Auth Page</html>');
    assert.equal((await page('/setup')).body, '<html>Profile Setup Page</html>');
    assert.equal((await page('/dashboard')).body, '<html>Discover Page</html>');
    assert.equal((await page('/_next/static/chunk.js')).status, 200);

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
      '/chat/_shell',
      '/chat/_shell.html',
      '/chat/story/_shell',
      '/chat/story/_shell.html'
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

    // Malformed URL encoding fails safe with HTTP 404 rather than 500
    assert.equal((await page('/stories/%E0%A4%A')).status, 404);
    assert.equal((await page('/chat/%E0%A4%A')).status, 404);

    const missing = await page('/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.body, '<html>Not Found Page</html>');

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
      assert.equal((await page('/dashboard')).status, 200);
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

test('Render postinstall builds the static frontend only on Render and can be skipped', async () => {
  const { shouldBuildFrontend } = await import('../scripts/render-postinstall.mjs');
  assert.equal(shouldBuildFrontend({}), false);
  assert.equal(shouldBuildFrontend({ CI: 'true' }), false);
  assert.equal(shouldBuildFrontend({ RENDER: 'true' }), true);
  assert.equal(shouldBuildFrontend({ RENDER: 'true', SKIP_FRONTEND_BUILD: '1' }), false);
});
