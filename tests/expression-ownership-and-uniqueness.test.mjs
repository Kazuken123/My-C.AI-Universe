import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH ||
    path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR) {
  throw new Error('Run through scripts/run-tests.js to isolate storage and credentials.');
}
// Prevent legacy bootstrap from copying a local dev database.
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const BASE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function makeTaggedPng(tag) {
  return Buffer.concat([BASE_PNG, Buffer.from(`|${tag}|`, 'utf8')]);
}

const PNG_OWNER_A = makeTaggedPng('owner_a_marker_prompt');
const PNG_OWNER_A_SECOND = makeTaggedPng('owner_a_second_prompt');
const PNG_USER_B = makeTaggedPng('user_b_marker_prompt');
const PNG_ADMIN = makeTaggedPng('admin_marker_prompt');
const PNG_DEFAULT = makeTaggedPng('default_prompt');

let serverInstance;
let baseUrl;
let originalFetchImpl;
let imageGenerationService;
let getDatabase;

before(async () => {
  const imgMod = await import('../backend/services/image-generation.service.js');
  imageGenerationService = imgMod.imageGenerationService;
  originalFetchImpl = imageGenerationService.fetchImpl;

  imageGenerationService.fetchImpl = async (url, init) => {
    const raw = `${String(url)} ${String(init?.body || '')}`;
    const decoded = decodeURIComponent(raw);
    let bytes = PNG_DEFAULT;
    if (decoded.includes('owner_a_second_prompt')) bytes = PNG_OWNER_A_SECOND;
    else if (decoded.includes('owner_a_marker_prompt')) bytes = PNG_OWNER_A;
    else if (decoded.includes('user_b_marker_prompt')) bytes = PNG_USER_B;
    else if (decoded.includes('admin_marker_prompt')) bytes = PNG_ADMIN;
    return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
  };

  const dbMod = await import('../backend/db/database.js');
  getDatabase = dbMod.getDatabase;

  const { createApp } = await import('../backend/app.js');
  serverInstance = createApp({ staticWebDir: null });
  const httpServer = serverInstance.start(0);
  if (!httpServer.listening) {
    await once(httpServer, 'listening');
  }
  await serverInstance.dbConnection.ensureReady();
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (imageGenerationService && originalFetchImpl) {
    imageGenerationService.fetchImpl = originalFetchImpl;
  }
  if (serverInstance) {
    await serverInstance.stop();
  }
});

async function registerUser(prefix) {
  const username = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      password: 'StrongPassword123!',
      displayName: prefix
    })
  });
  const data = await res.json();
  assert.equal(res.status, 201, `Expected 201 registering ${username}, got ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

async function createOwnedCharacter(token, name = 'Owned Hero') {
  const res = await fetch(`${baseUrl}/api/character`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      name,
      tagline: 'Ownership test character',
      appearance: 'Silver hair and emerald eyes'
    })
  });
  const data = await res.json();
  assert.equal(res.status, 201, `Expected 201 creating character, got ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

async function fetchAssetBytes(assetUrl) {
  const res = await fetch(`${baseUrl}${assetUrl}`);
  assert.equal(res.status, 200, `Expected 200 fetching ${assetUrl}, got ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

test('non-owner cannot target another user characterId or overwrite existing expression assets', async () => {
  const userA = await registerUser('owner_a');
  const userB = await registerUser('user_b');
  const charA = await createOwnedCharacter(userA.token, 'Alice');

  // 1. User A generates a happy expression for their own character
  const genARes = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expression: 'happy',
      seed: 12345,
      prompt: 'owner_a_marker_prompt'
    })
  });
  const genAData = await genARes.json();
  assert.equal(genARes.status, 200, `Expected 200 for owner, got ${genARes.status}: ${JSON.stringify(genAData)}`);
  assert.match(genAData.url, /^\/assets\/expressions\/expr_[a-zA-Z0-9_-]+_happy_12345_[0-9a-f]{12}\.png$/);

  const assetUrl = genAData.url;
  const initialBytes = await fetchAssetBytes(assetUrl);
  assert.deepEqual(initialBytes, PNG_OWNER_A);

  // 2. User B attempts to target User A's characterId via generate-image -> HTTP 403
  const genBRes = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userB.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expression: 'happy',
      seed: 12345,
      prompt: 'user_b_marker_prompt'
    })
  });
  assert.equal(genBRes.status, 403);
  assert.deepEqual(await fetchAssetBytes(assetUrl), PNG_OWNER_A);

  // 3. User B attempts to target User A's characterId via generate-expressions -> HTTP 403
  const genBSetRes = await fetch(`${baseUrl}/api/character/generate-expressions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userB.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expressions: ['happy'],
      seed: 12345,
      prompt: 'user_b_marker_prompt'
    })
  });
  assert.equal(genBSetRes.status, 403);
  assert.deepEqual(await fetchAssetBytes(assetUrl), PNG_OWNER_A);

  // 4. Repeated generation by owner with identical characterId/expression/seed uses unique filename and does not overwrite
  const genA2Res = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expression: 'happy',
      seed: 12345,
      prompt: 'owner_a_second_prompt'
    })
  });
  const genA2Data = await genA2Res.json();
  assert.equal(genA2Res.status, 200);
  assert.notEqual(genA2Data.url, assetUrl);
  assert.deepEqual(await fetchAssetBytes(assetUrl), PNG_OWNER_A);
  assert.deepEqual(await fetchAssetBytes(genA2Data.url), PNG_OWNER_A_SECOND);
});

test('draft generation without characterId, invalid/missing characterId edge cases, and admin access', async () => {
  const userA = await registerUser('owner_edge');
  const adminUser = await registerUser('admin_edge');
  const charA = await createOwnedCharacter(userA.token, 'Edge Hero');

  // Promote adminUser to admin in SQLite and re-login so JWT/user lookup reflects admin role
  const db = getDatabase();
  await db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(adminUser.user.id);

  // 1. Draft generation omitting characterId succeeds for authenticated users on both endpoints
  const draftImgRes = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`
    },
    body: JSON.stringify({
      name: 'Unsaved Draft',
      expression: 'happy',
      prompt: 'owner_a_marker_prompt'
    })
  });
  const draftImg = await draftImgRes.json();
  assert.equal(draftImgRes.status, 200);
  assert.ok(draftImg.url.startsWith('/assets/expressions/'));

  const draftSetRes = await fetch(`${baseUrl}/api/character/generate-expressions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`
    },
    body: JSON.stringify({
      name: 'Unsaved Draft',
      expressions: ['neutral'],
      prompt: 'owner_a_marker_prompt'
    })
  });
  const draftSet = await draftSetRes.json();
  assert.equal(draftSetRes.status, 200);
  assert.ok(draftSet.expressions.neutral.startsWith('/assets/expressions/'));

  // 2. Non-string characterId is rejected with HTTP 400 on both endpoints
  for (const endpoint of ['/api/character/generate-image', '/api/character/generate-expressions']) {
    const badTypeRes = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`
      },
      body: JSON.stringify({
        characterId: 12345,
        expression: 'happy',
        expressions: ['happy'],
        prompt: 'owner_a_marker_prompt'
      })
    });
    assert.equal(badTypeRes.status, 400, `Expected 400 for non-string characterId on ${endpoint}`);
  }

  // 3. Nonexistent characterId is rejected with HTTP 404 on both endpoints
  for (const endpoint of ['/api/character/generate-image', '/api/character/generate-expressions']) {
    const missingRes = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`
      },
      body: JSON.stringify({
        characterId: 'nonexistent-char-id-404',
        expression: 'happy',
        expressions: ['happy'],
        prompt: 'owner_a_marker_prompt'
      })
    });
    assert.equal(missingRes.status, 404, `Expected 404 for nonexistent characterId on ${endpoint}`);
  }

  // 4. Admin user passes character.canModify(req.user) on both endpoints without overwriting owner's asset
  const ownerSeedRes = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expression: 'happy',
      seed: 7777,
      prompt: 'owner_a_marker_prompt'
    })
  });
  const ownerSeedData = await ownerSeedRes.json();
  assert.equal(ownerSeedRes.status, 200);

  const adminImgRes = await fetch(`${baseUrl}/api/character/generate-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminUser.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expression: 'happy',
      seed: 7777,
      prompt: 'admin_marker_prompt'
    })
  });
  const adminImgData = await adminImgRes.json();
  assert.equal(adminImgRes.status, 200);
  assert.notEqual(adminImgData.url, ownerSeedData.url);
  assert.deepEqual(await fetchAssetBytes(ownerSeedData.url), PNG_OWNER_A);
  assert.deepEqual(await fetchAssetBytes(adminImgData.url), PNG_ADMIN);

  const adminSetRes = await fetch(`${baseUrl}/api/character/generate-expressions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminUser.token}`
    },
    body: JSON.stringify({
      characterId: charA.id,
      expressions: ['happy'],
      seed: 7777,
      prompt: 'admin_marker_prompt'
    })
  });
  assert.equal(adminSetRes.status, 200);
  assert.ok(adminImgRes.headers.get('ratelimit'), 'Expected express-rate-limit header on /api/character/generate-image');
  assert.ok(adminSetRes.headers.get('ratelimit'), 'Expected express-rate-limit header on /api/character/generate-expressions');
  assert.deepEqual(await fetchAssetBytes(ownerSeedData.url), PNG_OWNER_A);
});

test('stripEdgeSlashes removes leading and trailing slashes in linear time without regex backtracking', async () => {
  const { stripEdgeSlashes } = await import('../backend/services/media-asset.store.js');

  assert.equal(stripEdgeSlashes('///folder/file///'), 'folder/file');
  assert.equal(stripEdgeSlashes('/prefix/'), 'prefix');
  assert.equal(stripEdgeSlashes('prefix'), 'prefix');
  assert.equal(stripEdgeSlashes('////'), '');
  assert.equal(stripEdgeSlashes(''), '');

  const pathological = `a${'/'.repeat(60000)}a`;
  const start = performance.now();
  const result = stripEdgeSlashes(pathological);
  const elapsedMs = performance.now() - start;

  assert.equal(result, pathological);
  assert.ok(elapsedMs < 50, `Expected linear-time execution (<50ms), took ${elapsedMs.toFixed(2)}ms`);
});
