import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { once } from 'node:events';
import path from 'node:path';

if (
  process.env.NODE_ENV !== 'test' ||
  !process.env.SQLITE_PATH ||
  process.env.TURSO_DATABASE_URL?.trim() ||
  !process.env.DOTENV_CONFIG_PATH ||
  path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR
) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}

writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { Character } = await import('../backend/models/Character.js');
const { Story } = await import('../backend/models/Story.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { userRepository } = await import('../backend/repositories/index.js');
const {
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} = await import('../backend/middlewares/security.js');

const serverModule = await import('../server.js');
const { httpServer } = serverModule;
if (!httpServer.listening) {
  await once(httpServer, 'listening');
}
const BASE_URL = `http://127.0.0.1:${httpServer.address().port}`;

after(async () => {
  await new Promise(resolve => httpServer.close(() => resolve()));
  closeDatabase();
});

function resetLimiters() {
  globalRateLimiter.buckets?.clear?.();
  authRateLimiter.buckets?.clear?.();
  sensitiveEndpointLimiter.buckets?.clear?.();
}

async function jsonReq(endpoint, { method = 'GET', token = null, body } = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe('SEC-07: Explicit ownerUserId enforcement in canModify and user deletion cleanup', () => {
  test('unit: Character.canModify and Story.canModify reject username fallback when ownerUserId is null', () => {
    const aliceNew = { id: 'user_b', username: 'alice_demo', role: 'user', isAdmin: () => false };
    const aliceOriginal = { id: 'user_a', username: 'alice_demo', role: 'user', isAdmin: () => false };
    const admin = { id: 'user_admin', username: 'admin_op', role: 'admin', isAdmin: () => true };

    const orphanedChar = new Character({
      id: 'char_orphan',
      name: 'Orphaned Character',
      creator: '@alice_demo',
      ownerUserId: null
    });
    assert.equal(orphanedChar.canModify(aliceNew), false);
    assert.equal(orphanedChar.canModify(admin), true);

    const ownedChar = new Character({
      id: 'char_owned',
      name: 'Owned Character',
      creator: '@alice_demo',
      ownerUserId: 'user_a'
    });
    assert.equal(ownedChar.canModify(aliceOriginal), true);
    assert.equal(ownedChar.canModify(aliceNew), false);

    const orphanedStory = new Story({
      id: 'story_orphan',
      title: 'Orphaned Draft',
      visibility: 'draft',
      creator: '@alice_demo',
      ownerUserId: null
    });
    assert.equal(orphanedStory.canModify(aliceNew), false);
    assert.equal(orphanedStory.canModify(admin), true);

    const ownedStory = new Story({
      id: 'story_owned',
      title: 'Owned Draft',
      visibility: 'draft',
      creator: '@alice_demo',
      ownerUserId: 'user_a'
    });
    assert.equal(ownedStory.canModify(aliceOriginal), true);
    assert.equal(ownedStory.canModify(aliceNew), false);
  });

  test('integration: deleting User A scrubs drafts, anonymizes public assets, and blocks re-registered User B', async () => {
    resetLimiters();

    // 1. Register admin account and promote via repository
    const adminReg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: 'sec07_admin', password: 'Password123!', displayName: 'Sec07 Admin' }
    });
    assert.equal(adminReg.status, 201);
    await userRepository.updateRole(adminReg.data.user.id, 'admin');

    const adminLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { username: 'sec07_admin', password: 'Password123!' }
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    // 2. Register User A (alice_demo)
    const userAReg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: 'alice_demo', password: 'Password123!', displayName: 'Alice A' }
    });
    assert.equal(userAReg.status, 201);
    const userAId = userAReg.data.user.id;
    const userAToken = userAReg.data.token;

    // 3. User A creates a draft story, a public story, and a character
    const draftStoryRes = await jsonReq('/api/stories', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Alice Private Draft',
        tagline: 'Secret draft',
        worldPremise: 'Private world premise.',
        visibility: 'draft'
      }
    });
    assert.equal(draftStoryRes.status, 201);
    const draftStoryId = draftStoryRes.data.story.id;

    const publicStoryRes = await jsonReq('/api/stories', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Alice Public Story',
        tagline: 'Public story',
        worldPremise: 'Public world premise.',
        visibility: 'public'
      }
    });
    assert.equal(publicStoryRes.status, 201);
    const publicStoryId = publicStoryRes.data.story.id;

    const charRes = await jsonReq('/api/characters', {
      method: 'POST',
      token: userAToken,
      body: {
        name: 'Alice Hero',
        tagline: 'Original tagline',
        personality: 'Brave and kind'
      }
    });
    assert.equal(charRes.status, 201);
    const charId = charRes.data.id;

    // 4. Admin deletes User A
    const delUserRes = await jsonReq(`/api/admin/users/${userAId}`, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(delUserRes.status, 200);

    // 5. Verify draft story is gone and public story + character are anonymized to @deleted
    const adminReadDraft = await jsonReq(`/api/stories/${draftStoryId}`, { token: adminToken });
    assert.equal(adminReadDraft.status, 404);

    const publicStoryAfter = await jsonReq(`/api/stories/${publicStoryId}`);
    assert.equal(publicStoryAfter.status, 200);
    assert.equal(publicStoryAfter.data.story.creator, '@deleted');
    assert.equal(publicStoryAfter.data.story.ownerUserId, null);

    const charAfter = await jsonReq(`/api/characters/${charId}`);
    assert.equal(charAfter.status, 200);
    assert.equal(charAfter.data.creator, '@deleted');
    assert.equal(charAfter.data.ownerUserId, null);

    // 6. User B registers the deleted username "alice_demo"
    resetLimiters();
    const userBReg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: 'alice_demo', password: 'Password123!', displayName: 'Alice B' }
    });
    assert.equal(userBReg.status, 201);
    const userBToken = userBReg.data.token;

    // 7. User B cannot read/modify/delete the deleted draft (404) or modify/delete public assets (403)
    const readDeletedDraft = await jsonReq(`/api/stories/${draftStoryId}`, { token: userBToken });
    assert.equal(readDeletedDraft.status, 404);

    const updateDeletedDraft = await jsonReq(`/api/stories/${draftStoryId}`, {
      method: 'PUT',
      token: userBToken,
      body: { title: 'Claimed Draft By User B' }
    });
    assert.equal(updateDeletedDraft.status, 404);

    const updatePublicStory = await jsonReq(`/api/stories/${publicStoryId}`, {
      method: 'PUT',
      token: userBToken,
      body: { title: 'Claimed Public Story By User B' }
    });
    assert.equal(updatePublicStory.status, 403);

    const deletePublicStory = await jsonReq(`/api/stories/${publicStoryId}`, {
      method: 'DELETE',
      token: userBToken
    });
    assert.equal(deletePublicStory.status, 403);

    const updateChar = await jsonReq(`/api/characters/${charId}`, {
      method: 'PUT',
      token: userBToken,
      body: { tagline: 'Modified By User B' }
    });
    assert.equal(updateChar.status, 403);

    const deleteChar = await jsonReq(`/api/characters/${charId}`, {
      method: 'DELETE',
      token: userBToken
    });
    assert.equal(deleteChar.status, 403);

    // 8. Defense-in-depth: pre-existing orphaned rows (owner_user_id = NULL, creator = '@alice_demo')
    //    must still return HTTP 403 for User B on GET/PUT/DELETE draft and PUT/DELETE character.
    const db = getDatabase();
    const now = new Date().toISOString();
    const legacyDraftId = 'story_legacy_orphan_draft';
    const legacyCharId = 'char_legacy_orphan';

    await db.prepare(`
      INSERT INTO stories (id, origin_type, title, tagline, world_premise, visibility, creator, owner_user_id, created_at, updated_at)
      VALUES (?, 'original', 'Legacy Orphan Draft', 'Legacy', 'Legacy premise', 'draft', '@alice_demo', NULL, ?, ?)
    `).run(legacyDraftId, now, now);

    await db.prepare(`
      INSERT INTO characters (id, name, tagline, system_prompt, creator, owner_user_id, created_at, updated_at)
      VALUES (?, 'Legacy Orphan Char', 'Legacy tagline', 'System prompt', '@alice_demo', NULL, ?, ?)
    `).run(legacyCharId, now, now);

    const readOrphanDraft = await jsonReq(`/api/stories/${legacyDraftId}`, { token: userBToken });
    assert.equal(readOrphanDraft.status, 403);

    const updateOrphanDraft = await jsonReq(`/api/stories/${legacyDraftId}`, {
      method: 'PUT',
      token: userBToken,
      body: { title: 'Hijacked Legacy Draft' }
    });
    assert.equal(updateOrphanDraft.status, 403);

    const deleteOrphanDraft = await jsonReq(`/api/stories/${legacyDraftId}`, {
      method: 'DELETE',
      token: userBToken
    });
    assert.equal(deleteOrphanDraft.status, 403);

    const updateOrphanChar = await jsonReq(`/api/characters/${legacyCharId}`, {
      method: 'PUT',
      token: userBToken,
      body: { tagline: 'Hijacked Legacy Char' }
    });
    assert.equal(updateOrphanChar.status, 403);

    const deleteOrphanChar = await jsonReq(`/api/characters/${legacyCharId}`, {
      method: 'DELETE',
      token: userBToken
    });
    assert.equal(deleteOrphanChar.status, 403);

    // Admins retain full moderation access to orphaned rows
    const adminReadOrphanDraft = await jsonReq(`/api/stories/${legacyDraftId}`, { token: adminToken });
    assert.equal(adminReadOrphanDraft.status, 200);

    const adminUpdateOrphanChar = await jsonReq(`/api/characters/${legacyCharId}`, {
      method: 'PUT',
      token: adminToken,
      body: { tagline: 'Moderated by Admin' }
    });
    assert.equal(adminUpdateOrphanChar.status, 200);
  });
});
