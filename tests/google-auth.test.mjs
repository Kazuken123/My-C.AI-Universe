import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';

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

const { serverInstance, httpServer } = await import('../server.js');
const { config } = await import('../backend/config/index.js');
const { applyMemoryPrivacyMigration } = await import('../backend/db/migrations/20261027-memory-privacy.js');
const { applyTurnStateMigration } = await import('../backend/db/migrations/20261028-turn-state.js');
const { applyStoryModeMigration } = await import('../backend/db/migrations/20261127-story-mode.js');
const {
  DEFAULT_GOOGLE_CLIENT_ID,
  formatGoogleAuthError,
  resolveGoogleClientId,
  createGoogleOAuthSession
} = await import('../shared/client/google-auth.js');

if (!httpServer.listening) {
  await new Promise((resolve, reject) => {
    httpServer.once('listening', resolve);
    httpServer.once('error', reject);
  });
}
const address = httpServer.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

const tempDirs = [];

after(async () => {
  await serverInstance.stop();
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // scripts/run-tests.js removes DATA_DIR cleanly on exit
    }
  }
});

test('1. Story Mode migration avoids PRAGMA legacy_alter_table while keeping FKs and triggers intact', async () => {
  const migSrc = readFileSync(path.resolve('backend/db/migrations/20261127-story-mode.js'), 'utf8');
  assert.equal(/PRAGMA\s+legacy_alter_table\s*=/i.test(migSrc), false, 'Must not use PRAGMA legacy_alter_table (Turso HTTP 400)');

  const dir = mkdtempSync(path.join(process.env.DATA_DIR, 'turso-compat-'));
  tempDirs.push(dir);
  const client = createClient({ url: `file:${path.join(dir, 'mig.sqlite')}` });

  try {
    await client.executeMultiple(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL);
      CREATE TABLE characters (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE user_personas (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE chat_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        persona_id TEXT REFERENCES user_personas(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'gemini',
        affinity INTEGER NOT NULL DEFAULT 0,
        trust INTEGER NOT NULL DEFAULT 0,
        strain INTEGER NOT NULL DEFAULT 0,
        relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral',
        relationship_mood TEXT NOT NULL DEFAULT 'Calm',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE character_memories (
        id TEXT PRIMARY KEY,
        character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        session_id TEXT REFERENCES chat_sessions(id) ON DELETE SET NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    await applyMemoryPrivacyMigration(client);
    await applyTurnStateMigration(client);

    // Simulate Turso Hrana rejecting PRAGMA legacy_alter_table
    const origExecMulti = client.executeMultiple.bind(client);
    client.executeMultiple = async (sql) => {
      if (/legacy_alter_table/i.test(sql)) {
        throw new Error('SERVER_ERROR: Server returned HTTP status 400');
      }
      return origExecMulti(sql);
    };

    await applyStoryModeMigration(client);

    const cols = await client.execute('PRAGMA table_info(chat_sessions)');
    const charCol = cols.rows.find(r => r.name === 'character_id');
    assert.equal(Number(charCol?.notnull), 0);

    const triggers = (await client.execute("SELECT name FROM sqlite_master WHERE type='trigger'")).rows.map(r => r.name);
    for (const expected of [
      'memory_privacy_delete_character',
      'memory_privacy_delete_session',
      'memory_privacy_delete_user',
      'memory_privacy_insert',
      'memory_privacy_update',
      'story_memories_delete_session'
    ]) {
      assert.ok(triggers.includes(expected), `Expected trigger ${expected} to survive migration`);
    }
  } finally {
    client.close();
  }
});

test('2. GET /api/auth/config returns public Google Client ID plus GSI CSP & COOP headers', async () => {
  const prevClientId = config.GOOGLE_CLIENT_ID;
  config.GOOGLE_CLIENT_ID = 'unit-test-google-client.apps.googleusercontent.com';
  try {
    const res = await fetch(`${baseUrl}/api/auth/config`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.googleClientId, 'unit-test-google-client.apps.googleusercontent.com');
    assert.equal(Object.keys(body).length, 1);

    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp.includes('style-src') && csp.includes('https://accounts.google.com'), 'CSP style-src must allow accounts.google.com');
    assert.ok(csp.includes('connect-src') && csp.includes('https://www.googleapis.com'), 'CSP connect-src must allow www.googleapis.com');
  } finally {
    config.GOOGLE_CLIENT_ID = prevClientId;
  }
});

test('3. POST /api/auth/social handles Google id_token, audience validation, and opaque access_token containing dots', async () => {
  const prevClientId = config.GOOGLE_CLIENT_ID;
  const origFetch = globalThis.fetch;
  config.GOOGLE_CLIENT_ID = 'unit-test-google-client.apps.googleusercontent.com';

  const seenUrls = [];
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith(baseUrl)) {
      return origFetch(url, init);
    }
    seenUrls.push({ url: urlStr, headers: init?.headers || {} });

    if (urlStr.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      if (urlStr.includes('bad-aud') || urlStr.includes('third_party')) {
        return new Response(JSON.stringify({
          aud: 'wrong-client.apps.googleusercontent.com',
          azp: 'wrong-client.apps.googleusercontent.com',
          email: 'pilot@example.com',
          email_verified: 'true',
          sub: 'sub-1'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        aud: 'unit-test-google-client.apps.googleusercontent.com',
        azp: 'unit-test-google-client.apps.googleusercontent.com',
        email: 'gguser@example.com',
        email_verified: 'true',
        name: 'GG Pilot',
        picture: 'https://lh3.googleusercontent.com/a/avatar.png',
        sub: 'google-sub-123'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (urlStr === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({
        email: 'gguser@example.com',
        email_verified: true,
        name: 'GG Pilot',
        picture: 'https://lh3.googleusercontent.com/a/avatar.png',
        sub: 'google-sub-123'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response('unexpected', { status: 404 });
  };

  try {
    // 3a. JWT ID token with mismatched audience -> 401
    const badRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'eyJhbGciOiJSUzI1NiJ9.bad-aud.sig' })
    });
    assert.equal(badRes.status, 401);
    const badBody = await badRes.json();
    assert.match(badBody.error.message, /audience mismatch/i);

    // 3b. Valid JWT ID token creates Google user (201)
    const createRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'eyJhbGciOiJSUzI1NiJ9.good-payload.sig' })
    });
    assert.equal(createRes.status, 201);
    const createBody = await createRes.json();
    assert.equal(createBody.isNewUser, true);
    assert.equal(createBody.user.email, 'gguser@example.com');
    assert.ok(createBody.token);

    // 3c. Opaque access_token containing 2 dots must verify BOTH userinfo and tokeninfo audience -> 200
    const opaqueRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'ya29.opaque.token_with_dots' })
    });
    assert.equal(opaqueRes.status, 200);
    const opaqueBody = await opaqueRes.json();
    assert.equal(opaqueBody.isNewUser, false);
    assert.equal(opaqueBody.user.id, createBody.user.id);

    const userinfoCall = seenUrls.find(c => c.url === 'https://www.googleapis.com/oauth2/v3/userinfo');
    assert.ok(userinfoCall);
    assert.equal(userinfoCall.headers.Authorization, 'Bearer ya29.opaque.token_with_dots');
    assert.ok(
      seenUrls.some(c => c.url === 'https://oauth2.googleapis.com/tokeninfo?access_token=ya29.opaque.token_with_dots'),
      'Opaque access_token must also verify aud/azp via tokeninfo'
    );

    // 3d. Opaque access_token issued to a third-party app must be rejected with 401 audience mismatch
    const wrongAppOpaqueRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'ya29.third_party.token' })
    });
    assert.equal(wrongAppOpaqueRes.status, 401);
    const wrongAppBody = await wrongAppOpaqueRes.json();
    assert.match(wrongAppBody.error.message, /audience mismatch/i);
  } finally {
    globalThis.fetch = origFetch;
    config.GOOGLE_CLIENT_ID = prevClientId;
  }
});

test('4. Shared google-auth helper & Express / Next.js /auth pages wire OAuth error_callback without stubs', async () => {
  assert.match(formatGoogleAuthError({ type: 'popup_failed_to_open' }), /popup was blocked/i);
  assert.match(formatGoogleAuthError({ type: 'popup_closed' }), /closed before completing/i);

  const clientId = await resolveGoogleClientId({
    fetchConfig: async () => ({ googleClientId: 'dynamic-id.apps.googleusercontent.com' }),
    fallbackClientId: 'fallback-id'
  });
  assert.equal(clientId, 'dynamic-id.apps.googleusercontent.com');

  let registeredErrorCb = null;
  let capturedErrorMsg = null;
  let requestedAccessToken = false;

  const session = createGoogleOAuthSession({
    clientId: 'dynamic-id.apps.googleusercontent.com',
    enableOneTap: false,
    accounts: {
      id: { initialize: () => {}, prompt: () => {} },
      oauth2: {
        initTokenClient: (cfg) => {
          registeredErrorCb = cfg.error_callback;
          return {
            requestAccessToken: () => {
              requestedAccessToken = true;
            }
          };
        }
      }
    },
    onToken: () => {},
    onError: (msg) => {
      capturedErrorMsg = msg;
    }
  });

  session.triggerSignIn();
  assert.equal(requestedAccessToken, true);
  assert.equal(typeof registeredErrorCb, 'function');
  registeredErrorCb({ type: 'popup_failed_to_open' });
  assert.match(capturedErrorMsg, /popup was blocked/i);

  const sharedGoogleSrc = readFileSync(path.resolve('shared/client/google-auth.js'), 'utf8');
  assert.match(sharedGoogleSrc, /createGoogleOAuthSession/);
  assert.match(sharedGoogleSrc, /error_callback/);

  const nextAuthSrc = readFileSync(path.resolve('nextjs-frontend/app/auth/client-entry.tsx'), 'utf8');
  assert.equal(nextAuthSrc.includes('Google OAuth client integration initialized'), false, 'Next.js /auth must not retain the stub notice');
  assert.match(nextAuthSrc, /createNextGoogleOAuthSession/);
  assert.match(nextAuthSrc, /handleGoogleTokenRef\.current\(token\)/);
  assert.match(nextAuthSrc, /socialAuth\(/);

  const nextAuthCtxSrc = readFileSync(path.resolve('nextjs-frontend/context/auth-context.tsx'), 'utf8');
  assert.match(nextAuthCtxSrc, /socialAuth:\s*\(payload:\s*SocialAuthPayload\)/);
});

test('5. Backend config aligns with shared DEFAULT_GOOGLE_CLIENT_ID when env is unset/blank in production, supports explicit disable, and stays empty in test mode', () => {
  const probeBackendGoogleClientId = (envOverrides) => {
    const childEnv = {
      PATH: process.env.PATH,
      SYSTEMROOT: process.env.SYSTEMROOT,
      DOTENV_CONFIG_PATH: process.env.DOTENV_CONFIG_PATH,
      DOTENV_CONFIG_QUIET: 'true',
      JWT_SECRET: 'probe-jwt-secret-for-google-client-id-test',
      ...envOverrides
    };
    const stdout = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'import { config } from "./backend/config/index.js"; process.stdout.write(JSON.stringify(config.GOOGLE_CLIENT_ID));'
      ],
      { cwd: path.resolve('.'), env: childEnv, encoding: 'utf8' }
    );
    return JSON.parse(stdout);
  };

  // Production with GOOGLE_CLIENT_ID completely unset (e.g. Render deploy without explicit env var)
  assert.equal(
    probeBackendGoogleClientId({ NODE_ENV: 'production' }),
    DEFAULT_GOOGLE_CLIENT_ID,
    'Production without GOOGLE_CLIENT_ID env var must align with frontend DEFAULT_GOOGLE_CLIENT_ID'
  );

  // Production with blank GOOGLE_CLIENT_ID="" (e.g. pasted from .env.example)
  assert.equal(
    probeBackendGoogleClientId({ NODE_ENV: 'production', GOOGLE_CLIENT_ID: '   ' }),
    DEFAULT_GOOGLE_CLIENT_ID,
    'Production with blank GOOGLE_CLIENT_ID env var must align with frontend DEFAULT_GOOGLE_CLIENT_ID'
  );

  // Production with explicit custom GOOGLE_CLIENT_ID override
  assert.equal(
    probeBackendGoogleClientId({
      NODE_ENV: 'production',
      GOOGLE_CLIENT_ID: '  custom-prod-client.apps.googleusercontent.com  '
    }),
    'custom-prod-client.apps.googleusercontent.com'
  );

  // Explicit opt-out disables Google OAuth (so backend fails closed with 503)
  for (const sentinel of ['disabled', 'OFF', 'false', 'none']) {
    assert.equal(
      probeBackendGoogleClientId({ NODE_ENV: 'production', GOOGLE_CLIENT_ID: sentinel }),
      '',
      `GOOGLE_CLIENT_ID=${sentinel} must disable Google OAuth`
    );
  }

  // Test environment with blank GOOGLE_CLIENT_ID stays empty for hermetic test isolation
  assert.equal(
    probeBackendGoogleClientId({ NODE_ENV: 'test', GOOGLE_CLIENT_ID: '' }),
    '',
    'NODE_ENV=test with empty GOOGLE_CLIENT_ID must remain empty'
  );
});
