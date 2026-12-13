import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

function createTestJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

describe('SharedClientCore — Slice 1: auth-token', () => {
  let prevWindow;
  let prevDocument;
  let prevLocalStorage;

  beforeEach(() => {
    prevWindow = globalThis.window;
    prevDocument = globalThis.document;
    prevLocalStorage = globalThis.localStorage;
  });

  afterEach(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.localStorage = prevLocalStorage;
  });

  it('uses 14-day (1209600s) cookie max-age and syncs token between localStorage and cookie', async () => {
    const mod = await import('../shared/client/auth-token.js');
    assert.equal(mod.AUTH_COOKIE_MAX_AGE_SECONDS, 1209600);

    const store = new Map();
    const cookieWrites = [];
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    globalThis.window = { location: { protocol: 'https:' } };
    globalThis.document = {
      _cookie: '',
      get cookie() {
        return this._cookie;
      },
      set cookie(val) {
        cookieWrites.push(val);
        this._cookie = val.split(';')[0];
      },
    };

    mod.setAuthToken('tok.abc.123');
    assert.equal(mod.getAuthToken(), 'tok.abc.123');
    assert.match(cookieWrites[0], /cai_auth_token=tok\.abc\.123/);
    assert.match(cookieWrites[0], /max-age=1209600/);
    assert.match(cookieWrites[0], /Secure/);

    // syncAuthCookie only writes if cookie is missing
    globalThis.document._cookie = '';
    mod.syncAuthCookie('tok.abc.123');
    assert.equal(cookieWrites.length, 2);
    assert.match(cookieWrites[1], /max-age=1209600/);

    mod.removeAuthToken();
    assert.equal(mod.getAuthToken(), null);
    assert.match(cookieWrites[2], /max-age=0/);
  });

  it('validates JWT expiration and extracts token from cookie headers', async () => {
    const mod = await import('../shared/client/auth-token.js');
    const expired = createTestJwt({ sub: 'u1', exp: Date.now() - 1000 });
    const valid = createTestJwt({ sub: 'u1', exp: Date.now() + 60000 });

    assert.equal(mod.isTokenExpired(expired), true);
    assert.equal(mod.isTokenExpired(valid), false);
    assert.equal(mod.isTokenExpired('bad'), true);

    assert.equal(
      mod.extractTokenFromCookieHeader('foo=1; cai_auth_token=abc%2Edef; bar=2'),
      'abc.def'
    );
    assert.equal(mod.extractTokenFromCookieHeader(''), null);
  });
});

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  let idx = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          async read() {
            if (idx >= chunks.length) return { done: true, value: undefined };
            return { done: false, value: encoder.encode(chunks[idx++]) };
          },
        };
      },
    },
  };
}

describe('SharedClientCore — Slice 2: sse-stream', () => {
  it('parses CRLF frames, ignores keepalives, flushes trailing EOF frame, and enforces done guard', async () => {
    const { consumeSseStream } = await import('../shared/client/sse-stream.js');

    const tokens = [];
    let doneChunk = null;
    await consumeSseStream(
      makeSseResponse([
        ': connected\r\n\r\n',
        'data: {"token":"Hel"}\r\n\r\n',
        ': keepalive\r\n\r\n',
        'data: {"token":"lo"}\r\n\r\n',
        'data: {"done":true,"response":"Hello"}',
      ]),
      {
        onToken: (t) => tokens.push(t),
        onDone: (d) => { doneChunk = d; },
      }
    );

    assert.equal(tokens.join(''), 'Hello');
    assert.equal(doneChunk?.done, true);
    assert.equal(doneChunk?.response, 'Hello');

    await assert.rejects(
      () => consumeSseStream(makeSseResponse(['data: {"token":"partial"}\n\n']), { onToken: () => {} }),
      /Stream ended before the turn was saved/
    );

    await assert.rejects(
      () => consumeSseStream(makeSseResponse(['data: {"error":{"message":"Provider failed"}}\n\n']), { onToken: () => {} }),
      /Provider failed/
    );
  });

  it('handles data: [DONE] sentinels without duplicate onDone calls and skips malformed JSON frames', async () => {
    const { consumeSseStream } = await import('../shared/client/sse-stream.js');

    // 1. Standalone data: [DONE] sentinel completes stream and invokes onDone once
    const sentinelTokens = [];
    let sentinelDoneCount = 0;
    await consumeSseStream(
      makeSseResponse([
        'data: {"token":"Hi"}\n\n',
        'data: [DONE]\n\n',
      ]),
      {
        onToken: (t) => sentinelTokens.push(t),
        onDone: () => { sentinelDoneCount += 1; },
      }
    );
    assert.equal(sentinelTokens.join(''), 'Hi');
    assert.equal(sentinelDoneCount, 1);

    // 2. data: [DONE] arriving after {"done": true} does not invoke onDone twice
    let dedupDoneCount = 0;
    let dedupPayload = null;
    await consumeSseStream(
      makeSseResponse([
        'data: {"token":"Done"}\n\n',
        'data: {"done":true,"response":"Done"}\n\n',
        'data: [DONE]\n\n',
      ]),
      {
        onToken: () => {},
        onDone: (d) => {
          dedupDoneCount += 1;
          dedupPayload = d;
        },
      }
    );
    assert.equal(dedupDoneCount, 1);
    assert.equal(dedupPayload?.response, 'Done');

    // 3. Truncated / malformed JSON frames are skipped with a warning while valid frames and errors still work
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const recoveredTokens = [];
      let recoveredDone = false;
      await consumeSseStream(
        makeSseResponse([
          'data: {"token":"Safe"}\n\n',
          'data: {"token":"trun\n\n',
          'data: not-json-at-all\n\n',
          'data: {"token":"!"}\n\n',
          'data: {"done":true,"response":"Safe!"}\n\n',
        ]),
        {
          onToken: (t) => recoveredTokens.push(t),
          onDone: () => { recoveredDone = true; },
        }
      );
      assert.equal(recoveredTokens.join(''), 'Safe!');
      assert.equal(recoveredDone, true);
      assert.equal(warnings.length, 2);

      // Real server error frame after a malformed frame still rejects
      await assert.rejects(
        () =>
          consumeSseStream(
            makeSseResponse([
              'data: {"broken\n\n',
              'data: {"error":{"message":"Quota exceeded"}}\n\n',
            ]),
            { onToken: () => {} }
          ),
        /Quota exceeded/
      );
    } finally {
      console.warn = origWarn;
    }
  });
});

describe('SharedClientCore — Slice 3: session-store', () => {
  let prevLocalStorage;

  beforeEach(() => {
    prevLocalStorage = globalThis.localStorage;
  });

  afterEach(() => {
    globalThis.localStorage = prevLocalStorage;
  });

  it('tracks active session per character, deduplicates newest-first, and removes by id', async () => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };

    const mod = await import('../shared/client/session-store.js');
    mod.setActiveSessionForCharacter('char_a', 'sess_old');
    assert.equal(mod.getActiveSessionForCharacter('char_a'), 'sess_old');

    const sessions = [
      { id: 'sess_old', characterId: 'char_a', updatedAt: '2026-10-01T00:00:00Z' },
      { id: 'sess_new', characterId: 'char_a', updatedAt: '2026-10-03T00:00:00Z' },
      { id: 'sess_b', characterId: 'char_b', updatedAt: '2026-10-02T00:00:00Z' },
    ];

    const deduped = mod.deduplicateSessionsByCharacter(sessions);
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].id, 'sess_b');
    assert.equal(deduped[1].id, 'sess_old');
    assert.equal(deduped[1].threadCount, 2);
    assert.equal(deduped[1].chatCount, 2);

    // Expected-session guard prevents clobbering a newer active session
    mod.clearActiveSessionForCharacter('char_a', 'sess_other');
    assert.equal(mod.getActiveSessionForCharacter('char_a'), 'sess_old');

    mod.clearActiveSessionForCharacter('char_a', 'sess_old');
    assert.equal(mod.getActiveSessionForCharacter('char_a'), null);

    const remaining = mod.removeSessionById(sessions, 'sess_old');
    assert.deepEqual(remaining.map((s) => s.id), ['sess_new', 'sess_b']);
  });
});

describe('SharedClientCore — Slice 4: text-sanitize & relationship-contract', () => {
  it('strips streaming REL_STATE and extracts spoken dialogue aligned with VoiceService', async () => {
    const mod = await import('../shared/domain/text-sanitize.js');

    assert.equal(mod.stripStreamingRelState('Hello [[REL_'), 'Hello');
    assert.equal(
      mod.stripStreamingRelState('Hi! [[REL_STATE: {"affinity": 10}]]'),
      'Hi!'
    );

    // VOICE-04: bold must be unwrapped BEFORE italic stage actions are stripped
    const raw = 'Kana: *sighs softly* "What are you **doing** here?!" _walks away_ [Scene: Hallway] [[REL_STATE: {"mood":"Warm"}]]';
    assert.equal(mod.sanitizeTextForSpeech(raw), 'What are you doing here?!');
    assert.equal(mod.sanitizeTextForSpeech('*only stage action*'), '');
  });

  it('exposes key, trust, and defaultMood on every RELATIONSHIP_PRESETS entry', async () => {
    const { RELATIONSHIP_PRESETS } = await import('../shared/domain/relationship-contract.js');
    assert.equal(RELATIONSHIP_PRESETS.length, 11);
    for (const preset of RELATIONSHIP_PRESETS) {
      assert.equal(typeof preset.key, 'string');
      assert.ok(preset.key.length > 0);
      assert.equal(typeof preset.defaultMood, 'string');
      assert.ok(preset.defaultMood.length > 0);
      assert.equal(typeof preset.trust, 'number');
    }
    const lover = RELATIONSHIP_PRESETS.find((p) => p.key === 'lover');
    assert.equal(lover?.stage, 'Deep Love / Devoted');
    assert.equal(lover?.defaultMood, 'Warm');
  });
});

describe('SharedClientCore — Slice 5: UniverseClient & ApiError', () => {
  it('injects auth headers, triggers onRequestStart/onRequestEnd hooks, and parses structured ApiError', async () => {
    const { UniverseClient, ApiError } = await import('../shared/client/universe-client.js');

    const hookEvents = [];
    const requests = [];
    const client = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'jwt_123',
      onRequestStart: ({ url, silent }) => hookEvents.push(`start:${url}:${silent}`),
      onRequestEnd: ({ url, silent }) => hookEvents.push(`end:${url}:${silent}`),
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        if (url.endsWith('/api/fail')) {
          return {
            ok: false,
            status: 400,
            headers: { get: () => 'application/json' },
            json: async () => ({ error: { message: 'Bad payload', code: 4001, field: 'name' } }),
            text: async () => '',
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ ok: true }),
          text: async () => '',
        };
      },
    });

    const ok = await client.request('/api/characters');
    assert.deepEqual(ok, { ok: true });
    assert.equal(requests[0].init.headers.Authorization, 'Bearer jwt_123');
    assert.deepEqual(hookEvents, [
      'start:/api/characters:false',
      'end:/api/characters:false',
    ]);

    // Chat endpoints are silent by default (no loadingBar hooks fired)
    await client.sendChatMessage({ charId: 'c1', message: 'hi' });
    assert.equal(hookEvents.length, 2);

    await assert.rejects(
      () => client.request('/api/fail'),
      (err) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.message, 'Bad payload');
        assert.equal(err.status, 400);
        assert.equal(err.code, 4001);
        assert.equal(err.field, 'name');
        return true;
      }
    );

    const storyMem = await client.getStoryMemories('sess/with spaces');
    assert.deepEqual(storyMem, { ok: true });
    assert.equal(
      requests[requests.length - 1].url,
      'http://localhost:3000/api/memories?sessionId=sess%2Fwith%20spaces'
    );
  });
});

describe('SharedClientCore — Slice 6: ChatSessionModel & barrel index', () => {
  it('performs 0ms optimistic swipeVariant with 250ms debounced sync and deduplicated stream finalization', async () => {
    const { ChatSessionModel } = await import('../shared/client/index.js');

    const updateCalls = [];
    const cleared = [];
    const activated = [];

    const fakeClient = {
      updateChatMessage: async (sessionId, messageId, payload) => {
        updateCalls.push({ sessionId, messageId, payload });
        return { success: true };
      },
      deleteChatSession: async () => ({ success: true }),
    };

    const model = new ChatSessionModel({
      client: fakeClient,
      debounceMs: 25,
      setActiveSession: (charId, sessId) => activated.push({ charId, sessId }),
      clearActiveSession: (charId, sessId) => cleared.push({ charId, sessId }),
    });

    model.setSession({
      id: 'sess_1',
      characterId: 'char_1',
      provider: 'gemini',
      affinity: 10,
      messages: [
        {
          id: 'm1',
          role: 'model',
          content: 'Take 1',
          selectedVariantIndex: 0,
          variants: [
            { id: 'v1', text: 'Take 1' },
            { id: 'v2', text: 'Take 2' },
            { id: 'v3', text: 'Take 3' },
          ],
        },
      ],
    });

    assert.deepEqual(activated, [{ charId: 'char_1', sessId: 'sess_1' }]);

    // 0ms optimistic swipe: rapid double-swipe only syncs final index once
    const swiped1 = model.swipeVariant('m1', 1);
    assert.equal(swiped1.selectedVariantIndex, 1);
    assert.equal(swiped1.content, 'Take 2');
    assert.equal(updateCalls.length, 0);

    const swiped2 = model.swipeVariant('m1', 1);
    assert.equal(swiped2.selectedVariantIndex, 2);
    assert.equal(swiped2.content, 'Take 3');
    assert.equal(updateCalls.length, 0);

    await new Promise((r) => setTimeout(r, 50));
    assert.equal(updateCalls.length, 1);
    assert.deepEqual(updateCalls[0], {
      sessionId: 'sess_1',
      messageId: 'm1',
      payload: { selectedVariantIndex: 2 },
    });

    // applyStreamDone replaces tempUserMsgId and appends aiMessage without duplication
    model.setSession({
      id: 'sess_1',
      characterId: 'char_1',
      messages: [{ id: 'temp_u1', role: 'user', content: 'Hi' }],
    });
    const donePayload = {
      sessionId: 'sess_1',
      userMessage: { id: 'u1', role: 'user', content: 'Hi' },
      aiMessage: { id: 'a1', role: 'model', content: 'Hello!', selectedVariantIndex: 0, variants: [{ id: 'va1', text: 'Hello!' }] },
      relationship: { affinity: 15, trust: 12, strain: 0, relationshipStage: 'Acquaintance / Comrade', relationshipMood: 'Warm' },
    };
    model.applyStreamDone(donePayload, { tempUserMsgId: 'temp_u1' });
    model.applyStreamDone(donePayload, { tempUserMsgId: 'temp_u1' });

    const st = model.getState();
    assert.equal(st.session.messages.length, 2);
    assert.equal(st.session.messages[0].id, 'u1');
    assert.equal(st.session.messages[1].id, 'a1');
    assert.equal(st.session.affinity, 15);

    // deleteSession clears active session for character
    await model.deleteSession('sess_1', 'char_1');
    assert.deepEqual(cleared, [{ charId: 'char_1', sessId: 'sess_1' }]);
    assert.equal(model.getState().session, null);
    model.destroy();
  });
});

describe('SharedClientCore — Slice 7: UniverseClient cache, in-flight deduplication, storyId filter & invalidation', () => {
  function jsonResponse(payload, status = 200) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => 'application/json' },
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  }

  it('supports legacy characterId string and { characterId, storyId } options in getChatSessions', async () => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    const urls = [];
    const client = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok_a',
      fetchImpl: async (url) => {
        urls.push(url);
        return jsonResponse([]);
      },
    });

    await client.getChatSessions();
    await client.getChatSessions('char_1');
    await client.getChatSessions({ storyId: 'story_9' });
    await client.getChatSessions({ characterId: 'char_2', storyId: 'story_3' });

    assert.deepEqual(urls, [
      'http://localhost:3000/api/chats',
      'http://localhost:3000/api/chats?characterId=char_1',
      'http://localhost:3000/api/chats?storyId=story_9',
      'http://localhost:3000/api/chats?characterId=char_2&storyId=story_3',
    ]);
  });

  it('coalesces concurrent GET /api/personas and GET /api/chats calls, caches within TTL, and isolates clones', async () => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    let nowMs = 1000;
    let fetchCount = 0;
    let releasePersonas;
    const personasGate = new Promise((resolve) => {
      releasePersonas = resolve;
    });

    const client = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok_user1',
      cacheTtlMs: 30000,
      now: () => nowMs,
      fetchImpl: async (url) => {
        fetchCount += 1;
        if (url.endsWith('/api/personas')) {
          await personasGate;
          return jsonResponse([{ id: 'p1', name: 'Traveler', isDefault: true }]);
        }
        return jsonResponse([{ id: 's1', characterId: 'c1' }]);
      },
    });

    // Two concurrent getPersonas calls coalesce into 1 fetch
    const pReq1 = client.getPersonas();
    const pReq2 = client.getPersonas();
    assert.equal(fetchCount, 1);
    releasePersonas();
    const [p1, p2] = await Promise.all([pReq1, pReq2]);
    assert.equal(fetchCount, 1);
    assert.deepEqual(p1, [{ id: 'p1', name: 'Traveler', isDefault: true }]);
    assert.deepEqual(p2, [{ id: 'p1', name: 'Traveler', isDefault: true }]);

    // Mutating caller's copy does not corrupt cached data
    p1.push({ id: 'mutated' });
    const p3 = await client.getPersonas();
    assert.equal(fetchCount, 1);
    assert.equal(p3.length, 1);

    // Concurrent getChatSessions calls coalesce into 1 fetch
    const [c1, c2] = await Promise.all([client.getChatSessions(), client.getChatSessions()]);
    assert.equal(fetchCount, 2);
    assert.equal(c1.length, 1);
    assert.equal(c2.length, 1);

    // Within TTL -> cache hit
    nowMs += 29999;
    await client.getPersonas();
    await client.getChatSessions();
    assert.equal(fetchCount, 2);

    // After TTL expires -> refetches
    nowMs += 2;
    await client.getPersonas();
    assert.equal(fetchCount, 3);
  });

  it('scopes cache by auth token and clears cache on setToken and logout', async () => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    let activeToken = 'tok_alice';
    const fetchedTokens = [];

    const client = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => activeToken,
      setToken: (t) => {
        activeToken = t || null;
      },
      removeToken: () => {
        activeToken = null;
      },
      fetchImpl: async (url, init) => {
        const auth = init.headers?.Authorization || '';
        fetchedTokens.push(`${url}:${auth}`);
        if (url.endsWith('/api/auth/logout')) return jsonResponse({ ok: true });
        return jsonResponse([{ id: auth.includes('alice') ? 'alice_chat' : 'bob_chat' }]);
      },
    });

    const aliceChats = await client.getChatSessions();
    assert.equal(aliceChats[0].id, 'alice_chat');
    assert.equal(fetchedTokens.length, 1);

    // Switching token via setToken clears cache and prevents leaking Alice's chats to Bob
    client.setToken('tok_bob');
    const bobChats = await client.getChatSessions();
    assert.equal(bobChats[0].id, 'bob_chat');
    assert.equal(fetchedTokens.length, 2);

    // Logout clears cache
    await client.logout();
    assert.equal(activeToken, null);
    client.setToken('tok_bob');
    await client.getChatSessions();
    assert.equal(fetchedTokens.length, 4);
  });

  it('invalidates chats and personas caches on mutations, notifies listeners, and blocks stale in-flight writes', async () => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    let chatsVersion = 1;
    let personasVersion = 1;
    let chatGetCalls = 0;
    let personaGetCalls = 0;
    const events = [];

    const client = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok_mut',
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'GET' && url.includes('/api/chats')) {
          chatGetCalls += 1;
          return jsonResponse([{ id: `chat_v${chatsVersion}` }]);
        }
        if (method === 'GET' && url.includes('/api/personas')) {
          personaGetCalls += 1;
          return jsonResponse([{ id: `persona_v${personasVersion}`, isDefault: true }]);
        }
        if (url.includes('/api/chat?stream=true')) {
          return makeSseResponse([
            'data: {"token":"Hi"}\n\n',
            'data: {"done":true,"response":"Hi"}\n\n',
          ]);
        }
        return jsonResponse({ ok: true });
      },
    });

    const unsubscribe = client.onCacheInvalidate((resource) => events.push(resource));

    // Warm caches
    assert.equal((await client.getChatSessions())[0].id, 'chat_v1');
    assert.equal((await client.getPersonas())[0].id, 'persona_v1');
    assert.equal(chatGetCalls, 1);
    assert.equal(personaGetCalls, 1);

    // Chat mutations invalidate only chats
    chatsVersion = 2;
    await client.createChatSession({ characterId: 'c1' });
    assert.equal((await client.getChatSessions())[0].id, 'chat_v2');
    assert.equal(chatGetCalls, 2);
    assert.equal(personaGetCalls, 1);

    chatsVersion = 3;
    await client.createStorySession('story_1', { provider: 'gemini' });
    assert.equal((await client.getChatSessions({ storyId: 'story_1' }))[0].id, 'chat_v3');
    assert.equal(chatGetCalls, 3);

    chatsVersion = 4;
    await client.deleteChatSession('s1');
    assert.equal((await client.getChatSessions())[0].id, 'chat_v4');
    assert.equal(chatGetCalls, 4);

    chatsVersion = 5;
    await client.sendChatMessage({ sessionId: 's1', message: 'hello' });
    assert.equal((await client.getChatSessions())[0].id, 'chat_v5');
    assert.equal(chatGetCalls, 5);

    chatsVersion = 6;
    await client.sendChatMessageStream({ sessionId: 's1', message: 'stream' }, () => {}, () => {});
    assert.equal((await client.getChatSessions())[0].id, 'chat_v6');
    assert.equal(chatGetCalls, 6);

    chatsVersion = 7;
    await client.sendStoryTurnStream({ sessionId: 's1', storyId: 'story_1', message: 'turn' }, () => {}, () => {});
    assert.equal((await client.getChatSessions())[0].id, 'chat_v7');
    assert.equal(chatGetCalls, 7);

    // Persona mutations invalidate only personas
    personasVersion = 2;
    await client.createPersona({ name: 'Hero' });
    assert.equal((await client.getPersonas())[0].id, 'persona_v2');
    assert.equal(personaGetCalls, 2);
    assert.equal(chatGetCalls, 7);

    personasVersion = 3;
    await client.updatePersona('p1', { name: 'Hero 2' });
    assert.equal((await client.getPersonas())[0].id, 'persona_v3');
    assert.equal(personaGetCalls, 3);

    personasVersion = 4;
    await client.setDefaultPersona('p1');
    assert.equal((await client.getPersonas())[0].id, 'persona_v4');
    assert.equal(personaGetCalls, 4);

    personasVersion = 5;
    await client.deletePersona('p2');
    assert.equal((await client.getPersonas())[0].id, 'persona_v5');
    assert.equal(personaGetCalls, 5);

    assert.deepEqual(events, [
      'chats', 'chats', 'chats', 'chats', 'chats', 'chats',
      'personas', 'personas', 'personas', 'personas',
    ]);
    unsubscribe();

    // Unsubscribed listener no longer receives events
    await client.deletePersona('p3');
    assert.equal(events.length, 10);

    // Stale in-flight GET started before a mutation must not populate cache with pre-mutation data
    let releaseStaleGet;
    const staleGate = new Promise((resolve) => {
      releaseStaleGet = resolve;
    });
    let staleClientGets = 0;
    const staleClient = new UniverseClient({
      baseUrl: 'http://localhost:3000',
      getToken: () => 'tok_race',
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'GET' && url.includes('/api/chats')) {
          staleClientGets += 1;
          const callNum = staleClientGets;
          if (callNum === 1) {
            await staleGate;
            return jsonResponse([{ id: 'stale_list' }]);
          }
          return jsonResponse([{ id: 'fresh_list' }]);
        }
        return jsonResponse({ ok: true });
      },
    });

    const staleReq = staleClient.getChatSessions();
    await staleClient.deleteChatSession('deleted_id');
    releaseStaleGet();
    const staleResult = await staleReq;
    assert.equal(staleResult[0].id, 'stale_list');

    const freshResult = await staleClient.getChatSessions();
    assert.equal(freshResult[0].id, 'fresh_list');
    assert.equal(staleClientGets, 2);
  });
});
