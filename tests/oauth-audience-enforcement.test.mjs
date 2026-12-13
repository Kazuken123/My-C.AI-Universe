import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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

const { serverInstance, httpServer } = await import('../server.js');
const { config } = await import('../backend/config/index.js');
const { authService } = await import('../backend/services/auth.service.js');
const { AuthenticationError, ServiceUnavailableError } = await import('../backend/core/errors.js');

if (!httpServer.listening) {
  await new Promise((resolve, reject) => {
    httpServer.once('listening', resolve);
    httpServer.once('error', reject);
  });
}
const address = httpServer.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

after(async () => {
  await serverInstance.stop();
});

test('1. Google social auth fails closed when GOOGLE_CLIENT_ID is unset (unit & route)', async () => {
  const prevGoogleClientId = config.GOOGLE_CLIENT_ID;
  const origFetch = globalThis.fetch;
  config.GOOGLE_CLIENT_ID = '';

  let externalFetchCalls = 0;
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith(baseUrl)) {
      return origFetch(url, init);
    }
    externalFetchCalls += 1;
    if (urlStr.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return new Response(JSON.stringify({
        sub: 'google-victim-sub-1001',
        email: 'google-victim@example.com',
        email_verified: 'true',
        aud: 'unrelated-third-party-app.apps.googleusercontent.com'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('unexpected', { status: 404 });
  };

  try {
    // Route check: Google ID token with foreign aud when GOOGLE_CLIENT_ID="" -> rejected without JWT
    const idTokenRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'google',
        token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJnb29nbGUtdmljdGltLXN1Yi0xMDAxIn0.inert-marker-sig'
      })
    });
    assert.equal(idTokenRes.status, 503);
    const idTokenBody = await idTokenRes.json();
    assert.equal(idTokenBody.token, undefined);
    assert.equal(externalFetchCalls, 0);

    // Route check: Google opaque access token when GOOGLE_CLIENT_ID is whitespace-only -> rejected without JWT
    config.GOOGLE_CLIENT_ID = '   ';
    const accessTokenRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'google',
        token: 'ya29.foreign-app-access-token'
      })
    });
    assert.equal(accessTokenRes.status, 503);
    const accessTokenBody = await accessTokenRes.json();
    assert.equal(accessTokenBody.token, undefined);
    assert.equal(externalFetchCalls, 0);

    // Unit check: AuthService.socialAuth throws ServiceUnavailableError
    config.GOOGLE_CLIENT_ID = '';
    await assert.rejects(
      authService.socialAuth({
        provider: 'google',
        token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJnb29nbGUtdmljdGltLXN1Yi0xMDAxIn0.inert-marker-sig'
      }),
      (err) => err instanceof ServiceUnavailableError && /Google OAuth is not configured/i.test(err.message)
    );

    // Existing deterministic test mock still works when GOOGLE_CLIENT_ID is unset
    const mockRes = await authService.socialAuth({
      provider: 'google',
      token: 'test_mock_google_oauth_token',
      email: 'mock-test-user@example.com',
      name: 'Mock Test User',
      providerId: 'mock-google-sub-1'
    });
    assert.ok(mockRes.token);
    assert.equal(mockRes.user.authProvider, 'google');
  } finally {
    globalThis.fetch = origFetch;
    config.GOOGLE_CLIENT_ID = prevGoogleClientId;
  }
});

test('2. Google social auth enforces aud/azp matching for ID tokens and access tokens', async () => {
  const prevGoogleClientId = config.GOOGLE_CLIENT_ID;
  const origFetch = globalThis.fetch;
  config.GOOGLE_CLIENT_ID = 'our-app-client-id.apps.googleusercontent.com';

  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith(baseUrl)) {
      return origFetch(url, init);
    }

    if (urlStr.startsWith('https://oauth2.googleapis.com/tokeninfo?id_token=')) {
      return new Response(JSON.stringify({
        sub: 'google-victim-sub-1002',
        email: 'google-victim-2@example.com',
        email_verified: 'true',
        aud: 'unrelated-third-party-app.apps.googleusercontent.com'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (urlStr === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({
        sub: 'google-access-sub-1003',
        email: 'google-access@example.com',
        email_verified: true,
        name: 'Google Access User'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (urlStr.startsWith('https://oauth2.googleapis.com/tokeninfo?access_token=')) {
      if (urlStr.includes('mismatch')) {
        return new Response(JSON.stringify({
          sub: 'google-access-sub-1003',
          aud: 'other-app.apps.googleusercontent.com',
          azp: 'other-app.apps.googleusercontent.com'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (urlStr.includes('azp-match')) {
        return new Response(JSON.stringify({
          sub: 'google-access-sub-1003',
          aud: 'some-other-audience',
          azp: 'our-app-client-id.apps.googleusercontent.com'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'invalid_token' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response('unexpected', { status: 404 });
  };

  try {
    // Mismatched ID token aud -> 401
    await assert.rejects(
      authService.socialAuth({
        provider: 'google',
        token: 'eyJhbGciOiJSUzI1NiJ9.payload.sig'
      }),
      (err) => err instanceof AuthenticationError && /audience mismatch/i.test(err.message)
    );

    // Mismatched access token aud/azp -> 401
    const mismatchRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'ya29.mismatch-token' })
    });
    assert.equal(mismatchRes.status, 401);
    const mismatchBody = await mismatchRes.json();
    assert.equal(mismatchBody.token, undefined);
    assert.match(mismatchBody.error.message, /audience mismatch/i);

    // tokeninfo failure for access token -> 401
    const badInfoRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'ya29.invalid-tokeninfo' })
    });
    assert.equal(badInfoRes.status, 401);
    const badInfoBody = await badInfoRes.json();
    assert.equal(badInfoBody.token, undefined);

    // Matching azp on access token -> 201 with JWT
    const okRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'google', token: 'ya29.azp-match-token' })
    });
    assert.equal(okRes.status, 201);
    const okBody = await okRes.json();
    assert.ok(okBody.token);
    assert.equal(okBody.user.email, 'google-access@example.com');
  } finally {
    globalThis.fetch = origFetch;
    config.GOOGLE_CLIENT_ID = prevGoogleClientId;
  }
});

test('3. Facebook social auth fails closed when FACEBOOK_APP_ID or FACEBOOK_APP_SECRET is unset', async () => {
  const prevAppId = config.FACEBOOK_APP_ID;
  const prevAppSecret = config.FACEBOOK_APP_SECRET;
  const origFetch = globalThis.fetch;

  let externalFetchCalls = 0;
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith(baseUrl)) {
      return origFetch(url, init);
    }
    externalFetchCalls += 1;
    return new Response('unexpected', { status: 404 });
  };

  try {
    // Both unset -> 503
    config.FACEBOOK_APP_ID = '';
    config.FACEBOOK_APP_SECRET = '';
    const bothUnsetRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-token-1' })
    });
    assert.equal(bothUnsetRes.status, 503);
    assert.equal((await bothUnsetRes.json()).token, undefined);

    // Only app ID set (missing secret) -> 503
    config.FACEBOOK_APP_ID = '1234567890';
    config.FACEBOOK_APP_SECRET = '';
    await assert.rejects(
      authService.socialAuth({ provider: 'facebook', token: 'fb-token-2' }),
      (err) => err instanceof ServiceUnavailableError && /Facebook OAuth is not configured/i.test(err.message)
    );

    // Only secret set (missing app ID) -> 503
    config.FACEBOOK_APP_ID = '';
    config.FACEBOOK_APP_SECRET = 'fb-secret-xyz';
    await assert.rejects(
      authService.socialAuth({ provider: 'facebook', token: 'fb-token-3' }),
      (err) => err instanceof ServiceUnavailableError && /Facebook OAuth is not configured/i.test(err.message)
    );

    assert.equal(externalFetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
    config.FACEBOOK_APP_ID = prevAppId;
    config.FACEBOOK_APP_SECRET = prevAppSecret;
  }
});

test('4. Facebook social auth verifies /debug_token is_valid, app_id, and user_id before accepting /me', async () => {
  const prevAppId = config.FACEBOOK_APP_ID;
  const prevAppSecret = config.FACEBOOK_APP_SECRET;
  const origFetch = globalThis.fetch;

  config.FACEBOOK_APP_ID = 'our-fb-app-12345';
  config.FACEBOOK_APP_SECRET = 'our-fb-secret-67890';

  const seenUrls = [];
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    if (urlStr.startsWith(baseUrl)) {
      return origFetch(url, init);
    }
    seenUrls.push(urlStr);

    if (urlStr.startsWith('https://graph.facebook.com/debug_token')) {
      const parsed = new URL(urlStr);
      const inputToken = parsed.searchParams.get('input_token');
      const accessToken = parsed.searchParams.get('access_token');
      assert.equal(accessToken, 'our-fb-app-12345|our-fb-secret-67890');

      if (inputToken === 'fb-unrelated-third-party-app-token-marker') {
        return new Response(JSON.stringify({
          data: {
            app_id: 'unrelated-third-party-fb-app-9999',
            is_valid: true,
            user_id: 'fb-victim-id-2002'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (inputToken === 'fb-invalid-token') {
        return new Response(JSON.stringify({
          data: {
            app_id: 'our-fb-app-12345',
            is_valid: false,
            user_id: 'fb-user-2003'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (inputToken === 'fb-debug-http-error') {
        return new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (inputToken === 'fb-user-mismatch-token') {
        return new Response(JSON.stringify({
          data: {
            app_id: 'our-fb-app-12345',
            is_valid: true,
            user_id: 'fb-user-expected-999'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (inputToken === 'fb-valid-app-token') {
        return new Response(JSON.stringify({
          data: {
            app_id: 'our-fb-app-12345',
            is_valid: true,
            user_id: 'fb-valid-user-42'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }

    if (urlStr.startsWith('https://graph.facebook.com/me')) {
      const parsed = new URL(urlStr);
      const token = parsed.searchParams.get('access_token');
      if (token === 'fb-user-mismatch-token') {
        return new Response(JSON.stringify({
          id: 'fb-different-user-888',
          name: 'Spoofed FB User',
          email: 'spoofed-fb@example.com'
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (token === 'fb-valid-app-token') {
        return new Response(JSON.stringify({
          id: 'fb-valid-user-42',
          name: 'Valid FB Pilot',
          email: 'fb-pilot@example.com',
          picture: { data: { url: 'https://graph.facebook.com/fb-valid-user-42/picture' } }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        id: 'fb-victim-id-2002',
        name: 'FB Victim',
        email: 'fb-victim@example.com'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    return new Response('unexpected', { status: 404 });
  };

  try {
    // 4a. Unrelated third-party Facebook app_id -> 401, no JWT, and /me is never called
    const foreignAppRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'facebook',
        token: 'fb-unrelated-third-party-app-token-marker'
      })
    });
    assert.equal(foreignAppRes.status, 401);
    const foreignAppBody = await foreignAppRes.json();
    assert.equal(foreignAppBody.token, undefined);
    assert.match(foreignAppBody.error.message, /app mismatch/i);
    assert.equal(seenUrls.some(u => u.startsWith('https://graph.facebook.com/me')), false);

    // 4b. /debug_token returns is_valid: false -> 401, no JWT
    const invalidRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-invalid-token' })
    });
    assert.equal(invalidRes.status, 401);
    assert.equal((await invalidRes.json()).token, undefined);

    // 4c. /debug_token returns non-OK HTTP status -> 401, no JWT
    const errRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-debug-http-error' })
    });
    assert.equal(errRes.status, 401);
    assert.equal((await errRes.json()).token, undefined);

    // 4d. /debug_token user_id mismatches /me id -> 401, no JWT
    const userMismatchRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-user-mismatch-token' })
    });
    assert.equal(userMismatchRes.status, 401);
    const userMismatchBody = await userMismatchRes.json();
    assert.equal(userMismatchBody.token, undefined);
    assert.match(userMismatchBody.error.message, /user mismatch/i);

    // 4e. Valid token with matching app_id and user_id -> 201 then 200 with JWT
    const validCreateRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-valid-app-token' })
    });
    assert.equal(validCreateRes.status, 201);
    const validCreateBody = await validCreateRes.json();
    assert.ok(validCreateBody.token);
    assert.equal(validCreateBody.isNewUser, true);
    assert.equal(validCreateBody.user.email, 'fb-pilot@example.com');
    assert.equal(validCreateBody.user.authProvider, 'facebook');

    const validLoginRes = await fetch(`${baseUrl}/api/auth/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'facebook', token: 'fb-valid-app-token' })
    });
    assert.equal(validLoginRes.status, 200);
    const validLoginBody = await validLoginRes.json();
    assert.ok(validLoginBody.token);
    assert.equal(validLoginBody.isNewUser, false);
    assert.equal(validLoginBody.user.id, validCreateBody.user.id);
  } finally {
    globalThis.fetch = origFetch;
    config.FACEBOOK_APP_ID = prevAppId;
    config.FACEBOOK_APP_SECRET = prevAppSecret;
  }
});
