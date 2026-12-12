import test, { after } from 'node:test';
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
  throw Error('Use scripts/run-tests.js for isolated storage.');
}
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });

const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { chatSessionRepository: sessionsRepo } = await import('../backend/repositories/ChatSessionRepository.js');
const { characterRepository: charsRepo } = await import('../backend/repositories/CharacterRepository.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { Character } = await import('../backend/models/Character.js');
const { ChatController } = await import('../backend/controllers/chat.controller.js');
const { relationshipService } = await import('../backend/services/relationship.service.js');
const { snapshot } = await import('../backend/services/chat-turn.pipeline.js');

const db = getDatabase();
after(closeDatabase);

let seq = 0;
async function createUsersAndSession() {
  const n = ++seq;
  const userA = { id: `allowlist_user_a_${n}`, username: `allowlist_a_${n}`, role: 'user' };
  const userB = { id: `allowlist_user_b_${n}`, username: `allowlist_b_${n}`, role: 'user' };

  await db
    .prepare("INSERT INTO users (id,username,password_hash,display_name,role,created_at,updated_at) VALUES (?,?,'hash','User A','user','now','now')")
    .run(userA.id, userA.username);
  await db
    .prepare("INSERT INTO users (id,username,password_hash,display_name,role,created_at,updated_at) VALUES (?,?,'hash','User B','user','now','now')")
    .run(userB.id, userB.username);

  const character = new Character({
    id: `allowlist_char_b_${n}`,
    creatorId: userB.id,
    name: `Character B ${n}`,
    tagline: 'Original tagline',
    personality: 'Steady and calm.',
    systemPrompt: 'Stay in character.'
  });
  await charsRepo.save(character);

  const session = new ChatSession({
    userId: userB.id,
    characterId: character.id,
    affinity: 10,
    trust: 10,
    strain: 0,
    relationshipStage: 'Acquaintance'
  });
  const greeting = session.addMessage({ role: 'model', content: 'Original greeting from B.' });
  session.pendingEvent = { kind: 'initial', messageId: greeting.id, position: 0, before: snapshot(session) };
  await sessionsRepo.save(session);

  return { userA, userB, character, session, greeting };
}

function createMockResponse() {
  return {
    statusCode: 200,
    headersSent: false,
    headers: {},
    events: [],
    setHeader(k, v) { this.headers[k] = v; },
    flushHeaders() { this.headersSent = true; },
    write(s) { this.events.push(s); },
    end() { this.ended = true; },
    status(n) { this.statusCode = n; return this; },
    json(v) { this.body = v; return this; }
  };
}

function createController(orchestrator) {
  return new ChatController(
    sessionsRepo,
    charsRepo,
    { findDefault: async () => null, findById: async () => null },
    {
      retrieveRelevantMemories: async () => [],
      getSessionStorySummary: async () => '',
      updateRollingStorySummary: async () => null,
      detectAndStoreFromTurn: async () => {}
    },
    orchestrator || { chat: async () => 'Safe reply.' },
    relationshipService,
    { appraise: async () => null }
  );
}

test('1. updateChatMessage ignores spoofed body.userId, body.sessionId, and body.messageId', async () => {
  const { userA, userB, session, greeting } = await createUsersAndSession();
  const controller = createController();

  const spoofRes = createMockResponse();
  await controller.updateChatMessage(
    {
      user: userA,
      params: { sessionId: session.id, messageId: greeting.id },
      body: {
        userId: userB.id,
        sessionId: session.id,
        messageId: greeting.id,
        content: 'spoofed-edit-by-user-a'
      }
    },
    spoofRes
  );

  assert.equal(spoofRes.statusCode, 404);

  const unchanged = await sessionsRepo.findById(session.id, userB.id);
  assert.equal(unchanged.messages[0].content, 'Original greeting from B.');

  // Owner edit still works normally
  const ownerRes = createMockResponse();
  await controller.updateChatMessage(
    {
      user: userB,
      params: { sessionId: session.id, messageId: greeting.id },
      body: {
        userId: userA.id,
        content: 'Legitimate edit by owner',
        isPinned: true,
        rating: 4
      }
    },
    ownerRes
  );

  assert.equal(ownerRes.statusCode, 200);
  const updated = await sessionsRepo.findById(session.id, userB.id);
  assert.equal(updated.messages[0].content, 'Legitimate edit by owner');
  assert.equal(updated.messages[0].isPinned, true);
  assert.equal(updated.messages[0].rating, 4);
});

test('2. updateSessionRelationship ignores spoofed body.userId and body.sessionId', async () => {
  const { userA, userB, session } = await createUsersAndSession();
  const controller = createController();

  const spoofRes = createMockResponse();
  await controller.updateSessionRelationship(
    {
      user: userA,
      params: { sessionId: session.id },
      body: {
        userId: userB.id,
        sessionId: session.id,
        affinity: 42
      }
    },
    spoofRes
  );

  assert.equal(spoofRes.statusCode, 404);

  const unchanged = await sessionsRepo.findById(session.id, userB.id);
  assert.equal(unchanged.affinity, 10);

  // Owner relationship update still works normally
  const ownerRes = createMockResponse();
  await controller.updateSessionRelationship(
    {
      user: userB,
      params: { sessionId: session.id },
      body: {
        userId: userA.id,
        affinity: 65,
        trust: 70,
        strain: 5,
        relationshipMood: 'Warm'
      }
    },
    ownerRes
  );

  assert.equal(ownerRes.statusCode, 200);
  const updated = await sessionsRepo.findById(session.id, userB.id);
  assert.equal(updated.affinity, 65);
  assert.equal(updated.trust, 70);
  assert.equal(updated.strain, 5);
  assert.equal(updated.relationshipMood, 'Warm');
});

test('3. sendChatMessage ignores spoofed body.user admin role on /update and colab_glm provider check', async () => {
  const { userA, userB, character, session } = await createUsersAndSession();
  let observedProvider = null;
  const controller = createController({
    chat: async (_char, _msg, _history, options) => {
      observedProvider = options?.provider;
      return 'Provider check reply.';
    }
  });

  // 3a. Non-admin spoofing body.user.role='admin' on /update must get 403
  const slashRes = createMockResponse();
  await controller.sendChatMessage(
    {
      user: userA,
      query: {},
      headers: {},
      body: {
        charId: character.id,
        message: '/update tagline: spoofed-admin-marker',
        user: { id: userA.id, role: 'admin' },
        userId: userB.id
      }
    },
    slashRes
  );

  assert.equal(slashRes.statusCode, 403);
  const reloadedChar = await charsRepo.findById(character.id);
  assert.equal(reloadedChar.tagline, 'Original tagline');

  // 3b. Non-admin spoofing body.userId to access User B's session must get 404
  const crossSessionRes = createMockResponse();
  await controller.sendChatMessage(
    {
      user: userA,
      query: {},
      headers: {},
      body: {
        charId: character.id,
        sessionId: session.id,
        message: 'Trying to hijack session',
        user: userB,
        userId: userB.id
      }
    },
    crossSessionRes
  );

  assert.equal(crossSessionRes.statusCode, 404);

  // 3c. Non-admin spoofing body.user.role='admin' to request colab_glm is downgraded to gemini
  const providerRes = createMockResponse();
  await controller.sendChatMessage(
    {
      user: userA,
      query: {},
      headers: {},
      body: {
        charId: character.id,
        message: 'Hello there',
        provider: 'colab_glm',
        user: { id: userA.id, role: 'admin' },
        stream: true
      }
    },
    providerRes
  );

  assert.equal(providerRes.statusCode, 200);
  assert.equal(observedProvider, 'gemini');
  assert.equal(providerRes.headers['Content-Type'], undefined);
});

test('4. End-to-end HTTP endpoints reject spoofed body.userId and body.user across users', async () => {
  const { serverInstance } = await import('../server.js');
  if (!serverInstance.httpServer.listening) await once(serverInstance.httpServer, 'listening');

  try {
    const port = serverInstance.httpServer.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const registerUser = async (username) => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password: 'TestPassword123!',
          displayName: username
        })
      });
      assert.equal(res.status, 201, `Expected 201 registering ${username}`);
      return await res.json();
    };

    const userA = await registerUser('spoof_http_user_a');
    const userB = await registerUser('spoof_http_user_b');

    // User B creates a character
    const charRes = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`
      },
      body: JSON.stringify({
        name: 'User B Private Hero',
        tagline: 'Untouched tagline',
        description: 'A character owned by User B.',
        greeting: 'Hello from User B character.'
      })
    });
    assert.equal(charRes.status, 201);
    const charB = await charRes.json();

    // User B creates a chat session
    const sessRes = await fetch(`${baseUrl}/api/chats`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`
      },
      body: JSON.stringify({ characterId: charB.id })
    });
    assert.equal(sessRes.status, 201);
    const sessionB = await sessRes.json();
    const messageBId = sessionB.messages[0].id;

    // 1. Cross-user PUT /api/chats/:sessionId/relationship with spoofed body.userId -> 404
    const relRes = await fetch(`${baseUrl}/api/chats/${sessionB.id}/relationship`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`
      },
      body: JSON.stringify({ userId: userB.user.id, affinity: 42 })
    });
    assert.equal(relRes.status, 404);

    // 2. Cross-user PUT /api/chats/:sessionId/messages/:messageId with spoofed body.userId -> 404
    const msgRes = await fetch(`${baseUrl}/api/chats/${sessionB.id}/messages/${messageBId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`
      },
      body: JSON.stringify({ userId: userB.user.id, content: 'marker-edited-by-user-a' })
    });
    assert.equal(msgRes.status, 404);

    // 3. Non-admin POST /api/chat with spoofed body.user admin role attempting /update -> 403
    const updateRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`
      },
      body: JSON.stringify({
        charId: charB.id,
        message: '/update tagline: verification-marker',
        user: { id: userA.user.id, role: 'admin' }
      })
    });
    assert.equal(updateRes.status, 403);

    // Confirm User B's session and character remain intact
    const verifySessRes = await fetch(`${baseUrl}/api/chats/${sessionB.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` }
    });
    assert.equal(verifySessRes.status, 200);
    const verifiedSession = await verifySessRes.json();
    assert.notEqual(verifiedSession.affinity, 42);
    assert.equal(verifiedSession.messages[0].content, 'Hello from User B character.');

    const verifyCharRes = await fetch(`${baseUrl}/api/characters/${charB.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` }
    });
    assert.equal(verifyCharRes.status, 200);
    const verifiedChar = await verifyCharRes.json();
    assert.equal(verifiedChar.tagline, 'Untouched tagline');
  } finally {
    serverInstance.httpServer?.closeAllConnections?.();
    await serverInstance.stop();
  }
});
