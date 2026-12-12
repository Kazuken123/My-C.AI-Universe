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

const { aiOrchestrator } = await import('../backend/ai/index.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const {
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} = await import('../backend/middlewares/security.js');

const capturedPrompts = [];

const deterministicProvider = {
  providerName: 'story-api-test',
  async generateChat(subject, userMsg, memory, options) {
    capturedPrompts.push({ subject, userMsg, options, isStream: false });
    if (options?.storyMode || subject?.mode === 'story') {
      return `**Kana Arima**: "Ai Hoshino is already rehearsing backstage."\n[[STORY_STATE:{"location":"Strawberry Hall","time":"Morning","presentCast":["Kana Arima","Ai Hoshino"],"npcDeltas":{"Kana Arima":{"trust":2,"affinity":3,"disposition":"Warm"}},"eventUpdate":"Studio Rehearsal","divergenceDelta":2,"tensionDelta":3}]]`;
    }
    return `${subject.name}: Standard 1:1 reply.`;
  },
  async *generateChatStream(subject, userMsg, memory, options) {
    capturedPrompts.push({ subject, userMsg, options, isStream: true });
    if (options?.storyMode || subject?.mode === 'story') {
      if (options?.slashCommand?.command === 'recap') {
        yield 'Story Recap: Kana Arima and Ai Hoshino are together at Strawberry Hall.';
        return;
      }
      yield '**Kana Arima**: "Stay sharp during rehearsal today!"\n';
      yield '[[STORY_STATE:{"location":"Main Stage","time":"Afternoon","presentCast":["Kana Arima"],"npcDeltas":{"Kana Arima":{"trust":3,"affinity":2,"disposition":"Focused","note":"Encouraged by user"}},"eventUpdate":"Script Read","divergenceDelta":3,"tensionDelta":4}]]';
      return;
    }
    yield `${subject.name}: Hello `;
    yield 'in 1:1 mode.';
  },
  async generateRaw({ prompt = '', schema = null } = {}) {
    if (schema?.properties?.beatType || String(prompt).toLowerCase().includes('eligible dormant cast')) {
      return JSON.stringify({
        beatType: 'npc_entrance',
        label: 'Director Entrance',
        activatedCastIds: [],
        eventHook: { title: 'Producer Visit', description: 'A producer steps inside.', ttlTurns: 3 },
        directorDirective: 'Keep altered canon intact.',
        divergenceDelta: 4,
        tensionDelta: 5
      });
    }
    return '{"summary":"Updated","worldPremise":"Ai Hoshino thrives."}';
  }
};

aiOrchestrator.registerProvider('gemini', deterministicProvider);
aiOrchestrator.registerProvider('ollama', deterministicProvider);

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

async function readSse(endpoint, { token, body }) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
  const raw = await res.text();
  const events = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data: ')) continue;
    try {
      events.push(JSON.parse(line.slice(6)));
    } catch {}
  }
  return { status: res.status, events };
}

describe('Story Mode API Integration (CRUD, Pipeline, Director, Memory & 1:1 Isolation)', () => {
  let ownerToken;
  let otherToken;
  let storyId;
  let sessionId;
  let charId;

  test('setup: register two users and fetch a seeded character', async () => {
    resetLimiters();
    const u1 = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: `st_owner_${Date.now()}`, password: 'Password123!', displayName: 'Story Owner' }
    });
    assert.equal(u1.status, 201);
    ownerToken = u1.data.token;

    const u2 = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: `st_other_${Date.now()}`, password: 'Password123!', displayName: 'Story Player' }
    });
    assert.equal(u2.status, 201);
    otherToken = u2.data.token;

    const chars = await jsonReq('/api/characters');
    assert.equal(chars.status, 200);
    charId = chars.data[0].id;
  });

  test('the public Oshi no Ko world opens and resumes each of its four canon roles and a custom persona', async () => {
    resetLimiters();
    const catalog = await jsonReq('/api/stories?origin=wiki&q=Oshi%20no%20Ko');
    assert.equal(catalog.status, 200);
    assert.ok(catalog.data.stories.some(story => story.id === 'oshi-no-ko'));

    const storyPath = '/api/stories/oshi-no-ko';
    const detail = await jsonReq(storyPath);
    assert.equal(detail.status, 200);
    const { story } = detail.data;
    assert.equal(story.coverImage, '/assets/story/oshi-no-ko/cover.webp');
    assert.equal(story.ownerUserId, null);
    assert.deepEqual(story.cast.map(member => member.name), ['Ruby Hoshino', 'Kana Arima', 'MEM-cho', 'Aqua Hoshino']);
    assert.ok(story.cast.every(member => member.isPlayableCanon));
    assert.match(story.arcs[0].startingScene, /camera take.*three minutes/s);
    assert.match(story.arcs[0].startingScene, /Aqua’s review monitor/);
    assert.ok(story.eventDeck.some(event => event.title === 'Tight Camera Frame' && event.triggerHint));

    const guestLaunch = await jsonReq(`${storyPath}/sessions`, { method: 'POST', body: {} });
    assert.equal(guestLaunch.status, 401);
    const unauthorizedEdit = await jsonReq(storyPath, {
      method: 'PUT',
      token: ownerToken,
      body: { title: 'Changed title' }
    });
    assert.equal(unauthorizedEdit.status, 403);

    const sessionIds = new Set();
    for (const member of story.cast) {
      const launch = await jsonReq(`${storyPath}/sessions`, {
        method: 'POST',
        token: ownerToken,
        body: { playerRoleType: 'canon', canonCastId: member.id, startingArcId: story.arcs[0].id }
      });
      assert.equal(launch.status, 201);
      const { session } = launch.data;
      sessionIds.add(session.id);
      assert.equal(session.storyConfig.playerRoleType, 'canon');
      assert.equal(session.storyConfig.canonCastId, member.id);
      assert.equal(session.messages[0].content, story.arcs[0].startingScene);
      const npcIds = story.cast.filter(castMember => castMember.id !== member.id).map(castMember => castMember.id);
      assert.deepEqual(session.narrativeState.story.presentCastIds, npcIds);
      assert.deepEqual(Object.keys(session.narrativeState.story.npcRelations), npcIds);

      const resumed = await jsonReq(`/api/chats/${session.id}`, { token: ownerToken });
      assert.equal(resumed.status, 200);
      assert.equal(resumed.data.storyConfig.canonCastId, member.id);
    }
    assert.equal(sessionIds.size, 4);

    const persona = await jsonReq('/api/personas', {
      method: 'POST',
      token: ownerToken,
      body: { name: 'Festival Sound Technician', description: 'Helps with the soundcheck.' }
    });
    assert.equal(persona.status, 201);
    const originalRole = await jsonReq(`${storyPath}/sessions`, {
      method: 'POST',
      token: ownerToken,
      body: { playerRoleType: 'oc', personaId: persona.data.id }
    });
    assert.equal(originalRole.status, 201);
    assert.equal(originalRole.data.session.storyConfig.playerRoleType, 'oc');
    assert.equal(originalRole.data.session.storyConfig.canonCastId, null);
    assert.equal(originalRole.data.session.personaId, persona.data.id);
    assert.deepEqual(originalRole.data.session.narrativeState.story.presentCastIds, story.cast.map(member => member.id));
  });

  test('mixed canon rosters enforce playable marks while unmarked legacy rosters remain usable', async () => {
    resetLimiters();
    const created = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Canon Eligibility',
        originType: 'wiki',
        cast: [
          { name: 'Playable Lead', isPlayableCanon: true },
          { name: 'Supporting Cast', isPlayableCanon: false }
        ]
      }
    });
    assert.equal(created.status, 201);
    const { story } = created.data;
    const sessionsPath = `/api/stories/${story.id}/sessions`;
    const canonRequest = id => ({ method: 'POST', token: ownerToken, body: { playerRoleType: 'canon', canonCastId: id } });

    assert.equal((await jsonReq(sessionsPath, canonRequest(story.cast[0].id))).status, 201);
    assert.equal((await jsonReq(sessionsPath, canonRequest(story.cast[1].id))).status, 400);
    assert.equal((await jsonReq(sessionsPath, canonRequest('oshi-no-ko-ruby'))).status, 400);

    const unmarked = await jsonReq(`/api/stories/${story.id}`, {
      method: 'PUT',
      token: ownerToken,
      body: { cast: story.cast.map(member => ({ ...member, isPlayableCanon: false })) }
    });
    assert.equal(unmarked.status, 200);
    assert.equal((await jsonReq(sessionsPath, canonRequest(story.cast[1].id))).status, 201);
  });

  test('Story CRUD + Canon Overrides + owner RBAC', async () => {
    const createRes = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        originType: 'wiki',
        title: 'Oshi no Ko Alternate Cut',
        tagline: 'Rewritten fate under the spotlight',
        worldPremise: 'Strawberry Productions prepares for a dome tour.',
        canonOverrides: [
          { id: 'ov_del', type: 'delete_event', target: "Ai Hoshino's murder", replacement: 'Ai Hoshino survived.' },
          { id: 'ov_rel', type: 'alter_relationship', target: 'Kana Arima & User', replacement: 'User is Kana Arima\'s husband.' }
        ],
        arcs: [{
          id: 'arc_1',
          title: 'Dome Rehearsal',
          summary: 'Pre-concert preparations',
          startingScene: 'The rehearsal room smells like warm coffee.',
          canonMilestones: ["Ai Hoshino's murder", 'Soundcheck starts'],
          activeCastNames: ['Kana Arima', 'Ai Hoshino']
        }],
        cast: [
          { name: 'Kana Arima', roleTier: 'lead', personality: 'Sharp-tongued', motivation: 'Shine on stage', isPlayableCanon: true },
          { name: 'Ai Hoshino', roleTier: 'lead', personality: 'Radiant idol', motivation: 'Protect twins', isPlayableCanon: true },
          { name: 'Akane Kurokawa', roleTier: 'supporting', personality: 'Analytical', motivation: 'Method acting', isPlayableCanon: true }
        ],
        lorebooks: [
          { title: 'Strawberry Stage', category: 'location', keywords: ['stage', 'rehearsal'], content: 'Main studio hall.', priority: 8, cooldownTurns: 2 }
        ]
      }
    });
    assert.equal(createRes.status, 201);
    storyId = createRes.data.story.id;
    assert.equal(createRes.data.story.canonOverrides.length, 2);

    const forbiddenPut = await jsonReq(`/api/stories/${storyId}`, {
      method: 'PUT',
      token: otherToken,
      body: { title: 'Tampered Title' }
    });
    assert.equal(forbiddenPut.status, 403);
  });

  test('Pre-play session creation + streaming Story turn emits { director }, { token }, { done } and isolates story_memories', async () => {
    resetLimiters();
    const sessRes = await jsonReq(`/api/stories/${storyId}/sessions`, {
      method: 'POST',
      token: ownerToken,
      body: {
        startingArcId: 'arc_1',
        playerRoleType: 'oc',
        canonStrictness: 'butterfly',
        sessionOverrides: [{ id: 's_ov1', type: 'add_fact', target: 'Studio', replacement: 'Morning rehearsal begins early.' }]
      }
    });
    assert.equal(sessRes.status, 201);
    sessionId = sessRes.data.session.id;
    assert.equal(sessRes.data.session.mode, 'story');
    assert.equal(sessRes.data.session.characterId, null);

    const sse = await readSse('/api/chat?stream=true', {
      token: ownerToken,
      body: { sessionId, message: 'Walk onto the rehearsal stage with coffee for Kana.' }
    });
    assert.equal(sse.status, 200);
    assert.ok(sse.events.some(e => e.director), 'Expected director SSE frame');
    assert.ok(sse.events.some(e => e.token), 'Expected token SSE frames');

    const done = sse.events.find(e => e.done);
    assert.ok(done, 'Expected terminal done frame');
    assert.ok(!done.response.includes('STORY_STATE'), 'Done response must strip STORY_STATE');
    assert.equal(done.storyState.location, 'Main Stage');
    assert.ok(done.messageMetadata?.speakers?.includes('Kana Arima'));

    // MemoryController GET /api/memories?sessionId=... returns story_memories and 0 character_memories
    const memRes = await jsonReq(`/api/memories?sessionId=${encodeURIComponent(sessionId)}`, { token: ownerToken });
    assert.equal(memRes.status, 200);
    assert.ok(Array.isArray(memRes.data.memories) && memRes.data.memories.length >= 1);

    const db = getDatabase();
    const cross = await db.prepare('SELECT COUNT(*) AS c FROM character_memories WHERE session_id = ?').get(sessionId);
    assert.equal(Number(cross.c), 0);
  });

  test('autoPlay, /summon, /recap, regenerate, rewind, and 1:1 Character isolation work cleanly', async () => {
    resetLimiters();
    const beforeSess = await jsonReq(`/api/chats/${sessionId}`, { token: ownerToken });
    const beforeUserMsgs = beforeSess.data.messages.filter(m => m.role === 'user').length;
    const anchorMsgId = beforeSess.data.messages[beforeSess.data.messages.length - 1].id;
    const anchorTurnIndex = beforeSess.data.narrativeState.story.turnIndex;

    const autoSse = await readSse('/api/chat?stream=true', {
      token: ownerToken,
      body: { sessionId, autoPlay: true }
    });
    assert.equal(autoSse.status, 200);
    assert.ok(autoSse.events.find(e => e.done)?.autoPlay === true);

    const afterAuto = await jsonReq(`/api/chats/${sessionId}`, { token: ownerToken });
    assert.equal(afterAuto.data.messages.filter(m => m.role === 'user').length, beforeUserMsgs);

    const summonSse = await readSse('/api/chat?stream=true', {
      token: ownerToken,
      body: { sessionId, message: '/summon Akane Kurokawa' }
    });
    assert.equal(summonSse.status, 200);
    assert.ok(summonSse.events.some(e => e.director?.beatType === 'npc_entrance' || e.director));

    const rewindRes = await jsonReq(`/api/chats/${sessionId}/rewind`, {
      method: 'POST',
      token: ownerToken,
      body: { messageId: anchorMsgId }
    });
    assert.equal(rewindRes.status, 200);
    assert.equal(rewindRes.data.narrativeState.story.turnIndex, anchorTurnIndex);

    const regenRes = await jsonReq('/api/chat', {
      method: 'POST',
      token: ownerToken,
      body: { sessionId, regenerate: true, messageId: anchorMsgId }
    });
    assert.equal(regenRes.status, 200);
    assert.equal(regenRes.data.regenerated, true);
    assert.equal(regenRes.data.message.variants.length, 2);

    // 1:1 Character chat still returns relationship metrics & 0 director frames
    const charTurn = await readSse('/api/chat?stream=true', {
      token: ownerToken,
      body: { charId, message: 'Hi there!' }
    });
    assert.equal(charTurn.status, 200);
    assert.equal(charTurn.events.some(e => e.director), false);
    assert.ok(charTurn.events.find(e => e.done)?.relationship);
  });

  test('POST /api/chat enforces draft story ownership for JSON and SSE requests', async () => {
    resetLimiters();
    const db = getDatabase();

    // Register an admin user
    const adminReg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: `st_admin_${Date.now()}`, password: 'Password123!', displayName: 'Story Admin' }
    });
    assert.equal(adminReg.status, 201);
    const adminToken = adminReg.data.token;
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminReg.data.user.id);

    // Owner creates a private draft story with canary text
    const canary = 'DRAFT_CANARY_TEXT_9F3A';
    const draftCreate = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Private Draft Story',
        visibility: 'draft',
        originType: 'original',
        worldPremise: `Secret: ${canary}`
      }
    });
    assert.equal(draftCreate.status, 201);
    const draftStoryId = draftCreate.data.story.id;
    assert.equal(draftCreate.data.story.visibility, 'draft');

    // 1. Non-owner attempting JSON POST /api/chat with draft storyId -> 403 and no session created
    const nonOwnerJson = await jsonReq('/api/chat', {
      method: 'POST',
      token: otherToken,
      body: { storyId: draftStoryId, message: '/recap' }
    });
    assert.equal(nonOwnerJson.status, 403);
    assert.equal(nonOwnerJson.data?.sessionId, undefined);
    assert.ok(!JSON.stringify(nonOwnerJson.data).includes(canary), 'Draft canary must not leak in 403 response');

    // 2. Non-owner attempting SSE POST /api/chat?stream=true with draft storyId -> 403 before streaming starts
    const nonOwnerSse = await readSse('/api/chat?stream=true', {
      token: otherToken,
      body: { storyId: draftStoryId, message: '/recap' }
    });
    assert.equal(nonOwnerSse.status, 403);
    assert.equal(nonOwnerSse.events.length, 0);

    const leakedSessions = await db.prepare('SELECT COUNT(*) AS c FROM chat_sessions WHERE story_id = ?').get(draftStoryId);
    assert.equal(Number(leakedSessions.c), 0, 'No ChatSession should be created for rejected draft access');

    // 3. Story owner playing their own draft story -> 200
    const ownerPlay = await jsonReq('/api/chat', {
      method: 'POST',
      token: ownerToken,
      body: { storyId: draftStoryId, message: 'Begin my draft scene.' }
    });
    assert.equal(ownerPlay.status, 200);
    assert.ok(ownerPlay.data.sessionId);

    // 4. Admin playing another user's draft story -> 200
    const adminPlay = await jsonReq('/api/chat', {
      method: 'POST',
      token: adminToken,
      body: { storyId: draftStoryId, message: 'Admin review turn.' }
    });
    assert.equal(adminPlay.status, 200);
    assert.ok(adminPlay.data.sessionId);

    // 5. Non-owner attempting to continue an existing session after a public story is reverted to draft -> 403
    const publicCreate = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Soon To Be Draft',
        visibility: 'public',
        originType: 'original',
        worldPremise: 'Publicly visible at launch.'
      }
    });
    assert.equal(publicCreate.status, 201);
    const revertStoryId = publicCreate.data.story.id;

    const otherSessionRes = await jsonReq(`/api/stories/${revertStoryId}/sessions`, {
      method: 'POST',
      token: otherToken,
      body: { playerRoleType: 'oc' }
    });
    assert.equal(otherSessionRes.status, 201);
    const otherSessionId = otherSessionRes.data.session.id;

    // Owner reverts the story back to draft
    const revertRes = await jsonReq(`/api/stories/${revertStoryId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { visibility: 'draft' }
    });
    assert.equal(revertRes.status, 200);
    assert.equal(revertRes.data.story.visibility, 'draft');

    // Non-owner trying to continue existing session via JSON or SSE must now get 403
    const continueJson = await jsonReq('/api/chat', {
      method: 'POST',
      token: otherToken,
      body: { sessionId: otherSessionId, message: 'Continue playing after revert.' }
    });
    assert.equal(continueJson.status, 403);

    const continueSse = await readSse('/api/chat?stream=true', {
      token: otherToken,
      body: { sessionId: otherSessionId, message: 'Continue streaming after revert.' }
    });
    assert.equal(continueSse.status, 403);
    assert.equal(continueSse.events.length, 0);
  });

  test('POST /api/stories/:id/like blocks non-owners from liking or probing private draft stories', async () => {
    resetLimiters();
    const db = getDatabase();
    const { storyRepository } = await import('../backend/repositories/StoryRepository.js');

    // Register an admin user for draft access verification
    const adminReg = await jsonReq('/api/auth/register', {
      method: 'POST',
      body: { username: `st_like_admin_${Date.now()}`, password: 'Password123!', displayName: 'Like Admin' }
    });
    assert.equal(adminReg.status, 201);
    const adminToken = adminReg.data.token;
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminReg.data.user.id);

    // Owner creates a private draft story
    const draftCreate = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Private Draft For Like Check',
        visibility: 'draft',
        originType: 'original',
        worldPremise: 'Private draft premise.'
      }
    });
    assert.equal(draftCreate.status, 201);
    const draftId = draftCreate.data.story.id;
    assert.equal(draftCreate.data.story.likes, 0);

    // 1. Non-owner attempting to like private draft receives 404 (indistinguishable from missing story)
    const nonOwnerLike = await jsonReq(`/api/stories/${draftId}/like`, {
      method: 'POST',
      token: otherToken,
      body: { liked: true }
    });
    assert.equal(nonOwnerLike.status, 404);
    assert.equal(nonOwnerLike.data.error?.message, 'Story not found');

    const missingLike = await jsonReq('/api/stories/nonexistent_story_id_999/like', {
      method: 'POST',
      token: otherToken,
      body: { liked: true }
    });
    assert.equal(missingLike.status, 404);
    assert.deepEqual(nonOwnerLike.data, missingLike.data);

    // Non-owner implicit toggle also returns 404 and leaves likes untouched
    const nonOwnerToggle = await jsonReq(`/api/stories/${draftId}/like`, {
      method: 'POST',
      token: otherToken,
      body: {}
    });
    assert.equal(nonOwnerToggle.status, 404);

    const draftAfterNonOwner = await jsonReq(`/api/stories/${draftId}`, { token: ownerToken });
    assert.equal(draftAfterNonOwner.status, 200);
    assert.equal(draftAfterNonOwner.data.story.likes, 0);
    const likeRowsAfterNonOwner = await db.prepare('SELECT COUNT(*) AS c FROM story_likes WHERE story_id = ?').get(draftId);
    assert.equal(Number(likeRowsAfterNonOwner.c), 0);

    // 2. Repository-level race-condition guard rejects non-owner likes on drafts directly
    const otherUserRow = await db.prepare("SELECT id FROM users WHERE display_name = 'Story Player' LIMIT 1").get();
    const repoRejected = await storyRepository.toggleUserLikeAtomic(draftId, otherUserRow.id, true);
    assert.equal(repoRejected, null);
    const draftAfterRepo = await db.prepare('SELECT likes FROM stories WHERE id = ?').get(draftId);
    assert.equal(Number(draftAfterRepo.likes), 0);

    // 3. Owner and admin can still like/unlike their draft story
    const ownerLike = await jsonReq(`/api/stories/${draftId}/like`, {
      method: 'POST',
      token: ownerToken,
      body: { liked: true }
    });
    assert.equal(ownerLike.status, 200);
    assert.equal(ownerLike.data.liked, true);
    assert.equal(ownerLike.data.likes, 1);

    const adminLike = await jsonReq(`/api/stories/${draftId}/like`, {
      method: 'POST',
      token: adminToken,
      body: { liked: true }
    });
    assert.equal(adminLike.status, 200);
    assert.equal(adminLike.data.liked, true);
    assert.equal(adminLike.data.likes, 2);

    const ownerUnlike = await jsonReq(`/api/stories/${draftId}/like`, {
      method: 'POST',
      token: ownerToken,
      body: { liked: false }
    });
    assert.equal(ownerUnlike.status, 200);
    assert.equal(ownerUnlike.data.liked, false);
    assert.equal(ownerUnlike.data.likes, 1);

    // 4. Public story likes remain unchanged for all authenticated users, and reverting to draft blocks subsequent non-owner likes
    const publicCreate = await jsonReq('/api/stories', {
      method: 'POST',
      token: ownerToken,
      body: {
        title: 'Public Then Draft Story',
        visibility: 'public',
        originType: 'original',
        worldPremise: 'Public premise.'
      }
    });
    assert.equal(publicCreate.status, 201);
    const publicId = publicCreate.data.story.id;

    const otherPublicLike = await jsonReq(`/api/stories/${publicId}/like`, {
      method: 'POST',
      token: otherToken,
      body: { liked: true }
    });
    assert.equal(otherPublicLike.status, 200);
    assert.equal(otherPublicLike.data.liked, true);
    assert.equal(otherPublicLike.data.likes, 1);

    // Revert story to draft
    const revertToDraft = await jsonReq(`/api/stories/${publicId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { visibility: 'draft' }
    });
    assert.equal(revertToDraft.status, 200);
    assert.equal(revertToDraft.data.story.visibility, 'draft');
    assert.equal(revertToDraft.data.story.likes, 1);

    // Subsequent non-owner unlike/like must be rejected with 404 and preserve existing likes
    const otherPostRevertUnlike = await jsonReq(`/api/stories/${publicId}/like`, {
      method: 'POST',
      token: otherToken,
      body: { liked: false }
    });
    assert.equal(otherPostRevertUnlike.status, 404);
    const storyAfterRevert = await jsonReq(`/api/stories/${publicId}`, { token: ownerToken });
    assert.equal(storyAfterRevert.status, 200);
    assert.equal(storyAfterRevert.data.story.likes, 1);
  });
});
