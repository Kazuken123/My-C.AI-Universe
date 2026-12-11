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
});
