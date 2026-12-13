import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuthService, authService } from '../backend/services/auth.service.js';
import { FailedAttemptTracker } from '../backend/services/auth/password-reset.helper.js';
import { verifySocialProviderToken } from '../backend/services/auth/oauth.helper.js';
import { Story } from '../backend/models/Story.js';
import { isSafeImageRef } from '../shared/domain/image-ref.js';
import { validateUsername } from '../shared/domain/username.js';
import { config } from '../backend/config/index.js';
import { getDatabase, closeDatabase } from '../backend/db/database.js';
import { AuthenticationError, ValidationError } from '../backend/core/errors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

test('1. Non-auth controllers do not import AuthService and image validators delegate to shared isSafeImageRef', () => {
  const characterCtrlSrc = fs.readFileSync(
    path.join(repoRoot, 'backend/controllers/character.controller.js'),
    'utf8'
  );
  const storyCtrlSrc = fs.readFileSync(
    path.join(repoRoot, 'backend/controllers/story.controller.js'),
    'utf8'
  );

  assert.equal(/auth\.service\.js/.test(characterCtrlSrc), false, 'character.controller.js must not import auth.service.js');
  assert.equal(/\bAuthService\b/.test(characterCtrlSrc), false, 'character.controller.js must not reference AuthService');
  assert.equal(/auth\.service\.js/.test(storyCtrlSrc), false, 'story.controller.js must not import auth.service.js');
  assert.equal(/\bAuthService\b/.test(storyCtrlSrc), false, 'story.controller.js must not reference AuthService');

  const cases = [
    ['👤', true],
    ['https://example.com/a.png', true],
    ['/assets/avatars/a.webp', true],
    ['data:image/png;base64,AAAA', true],
    ['data:image/svg+xml;base64,PHN2Zz4=', false],
    ['javascript:alert(1)', false],
    ['//evil.com/x.png', false],
    ['', false]
  ];
  for (const [input, expected] of cases) {
    assert.equal(isSafeImageRef(input), expected, `isSafeImageRef(${JSON.stringify(input)})`);
    assert.equal(AuthService.isSafeAvatar(input), expected, `AuthService.isSafeAvatar(${JSON.stringify(input)})`);
    assert.equal(Story.isSafeImageRef(input), expected, `Story.isSafeImageRef(${JSON.stringify(input)})`);
  }
});

test('2. AuthService.updateProfile accepts 26-50 char usernames and dots/dashes while rejecting invalid formats', async () => {
  const ts = Date.now();
  const initialUsername = `long.user-handle_${'a'.repeat(16)}_${String(ts).slice(-6)}`;
  assert.ok(initialUsername.length >= 26 && initialUsername.length <= 50);

  const { user } = await authService.register({
    username: initialUsername,
    email: `long_${ts}@universe.ai`,
    password: 'Password123!',
    displayName: 'Long Handle User'
  });
  assert.equal(user.username, initialUsername);

  // Saving profile with existing 26-50 char dotted/dashed username must succeed
  const updated1 = await authService.updateProfile({
    userId: user.id,
    username: initialUsername,
    displayName: 'Updated Long User'
  });
  assert.equal(updated1.displayName, 'Updated Long User');
  assert.equal(updated1.username, initialUsername);

  // Updating to an exact 50-char username with dots and dashes must succeed
  const exact50 = `u.v-${'b'.repeat(40)}_${String(ts).slice(-5)}`;
  assert.equal(exact50.length, 50);
  const updated2 = await authService.updateProfile({
    userId: user.id,
    username: exact50
  });
  assert.equal(updated2.username, exact50);

  // Invalid formats must still be rejected consistently
  for (const invalid of ['ab', 'a'.repeat(51), 'bad name', 'bad@name', 'bad/name']) {
    assert.equal(validateUsername(invalid).valid, false);
    await assert.rejects(
      () => authService.updateProfile({ userId: user.id, username: invalid }),
      (err) => err instanceof ValidationError && err.field === 'username'
    );
  }
});

test('3. Username-based password reset resolves canonical email across request, verify, and reset steps', async () => {
  const ts = Date.now();
  const username = `reset.by-user_${ts}`;
  const email = `reset_by_user_${ts}@universe.ai`;
  const oldPassword = 'OldPassword123!';
  const newPassword = 'NewPassword456!';

  await authService.register({
    username,
    email,
    password: oldPassword,
    displayName: 'Reset By Username'
  });

  // Step 1: Request reset using USERNAME
  const reqRes = await authService.requestPasswordReset({ email: username });
  assert.equal(reqRes.success, true);
  assert.ok(reqRes.previewCode, 'Test mode must expose previewCode');
  const otp = reqRes.previewCode;

  // Step 2: Verify reset code using USERNAME
  const verifyRes = await authService.verifyResetCode({ email: username, code: otp });
  assert.equal(verifyRes.valid, true);

  // Step 3: Reset password using USERNAME
  const resetRes = await authService.resetPassword({
    email: username,
    code: otp,
    newPassword
  });
  assert.equal(resetRes.success, true);

  // Verify the password_resets row under resolved email is marked used = 1
  const db = getDatabase();
  const row = await db.prepare(
    'SELECT used FROM password_resets WHERE email = ? COLLATE NOCASE AND code = ?'
  ).get(email, otp);
  assert.equal(Number(row?.used), 1, 'OTP row under resolved user.email must be marked used');

  // Replaying the same OTP via username or email must fail
  await assert.rejects(
    () => authService.verifyResetCode({ email: username, code: otp }),
    (err) => err instanceof ValidationError
  );
  await assert.rejects(
    () => authService.verifyResetCode({ email, code: otp }),
    (err) => err instanceof ValidationError
  );

  // Old password rejected, new password accepted
  await assert.rejects(
    () => authService.login({ username, password: oldPassword }),
    (err) => err instanceof AuthenticationError
  );
  const loginRes = await authService.login({ username, password: newPassword });
  assert.ok(loginRes.token);
});

test('4. FailedAttemptTracker enforces TTL expiration, maxEntries oldest eviction, and 5-attempt lockout', async () => {
  let now = 1_000_000;
  const tracker = new FailedAttemptTracker({
    maxEntries: 3,
    ttlMs: 1000,
    nowFn: () => now
  });

  // Fill to capacity (3 entries)
  assert.equal(tracker.increment('a@example.com'), 1);
  assert.equal(tracker.increment('b@example.com'), 1);
  assert.equal(tracker.increment('c@example.com'), 1);
  assert.equal(tracker.size, 3);

  // Adding a 4th key evicts oldest ('a@example.com')
  assert.equal(tracker.increment('d@example.com'), 1);
  assert.equal(tracker.size, 3);
  assert.equal(tracker.get('a@example.com'), 0, 'Oldest entry must be evicted at maxEntries');
  assert.equal(tracker.get('b@example.com'), 1);
  assert.equal(tracker.get('d@example.com'), 1);

  // Advance time past TTL -> entries expire and prune cleanly
  now += 1500;
  assert.equal(tracker.get('b@example.com'), 0);
  assert.equal(tracker.size, 0);

  // Verify 5 failed attempts invalidate active OTP in AuthService (mixing username & email)
  const ts = Date.now();
  const username = `lockout_user_${ts}`;
  const email = `lockout_${ts}@universe.ai`;
  await authService.register({ username, email, password: 'Password123!' });
  const reqRes = await authService.requestPasswordReset({ email: username });
  const validOtp = reqRes.previewCode;

  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      () => authService.verifyResetCode({ email: i % 2 === 0 ? username : email, code: '000000' }),
      (err) => err instanceof ValidationError && /Invalid or previously used/i.test(err.message)
    );
  }
  await assert.rejects(
    () => authService.verifyResetCode({ email: username, code: '000000' }),
    (err) => err instanceof ValidationError && /Too many failed verification attempts/i.test(err.message)
  );
  // Active OTP must now be invalidated
  await assert.rejects(
    () => authService.verifyResetCode({ email, code: validOtp }),
    (err) => err instanceof ValidationError
  );
});

test('5. Token helpers read config.JWT_SECRET dynamically at sign and verify time', () => {
  const prevSecret = config.JWT_SECRET;
  const user = { id: 'u_dyn', username: 'dyn_user', displayName: 'Dyn', role: 'user', passwordHash: 'salt:hash' };
  try {
    config.JWT_SECRET = 'dynamic-secret-key-alpha';
    const tokenAlpha = authService.generateToken(user);
    const decodedAlpha = authService.verifyToken(tokenAlpha);
    assert.equal(decodedAlpha.sub, 'u_dyn');

    // Rotating config.JWT_SECRET immediately invalidates tokens signed with the old key
    config.JWT_SECRET = 'dynamic-secret-key-beta';
    assert.throws(
      () => authService.verifyToken(tokenAlpha),
      (err) => err instanceof AuthenticationError && /Invalid token signature/i.test(err.message)
    );

    const tokenBeta = authService.generateToken(user);
    assert.equal(authService.verifyToken(tokenBeta).sub, 'u_dyn');
  } finally {
    config.JWT_SECRET = prevSecret;
  }
});

test('6. All four OAuth fetch() calls pass AbortSignal.timeout and raise AuthenticationError on timeout', async () => {
  const origFetch = globalThis.fetch;
  const prevGoogleClientId = config.GOOGLE_CLIENT_ID;
  const prevFacebookAppId = config.FACEBOOK_APP_ID;
  const prevFacebookAppSecret = config.FACEBOOK_APP_SECRET;
  config.GOOGLE_CLIENT_ID = 'timeout-test-client.apps.googleusercontent.com';
  config.FACEBOOK_APP_ID = 'timeout-test-fb-app';
  config.FACEBOOK_APP_SECRET = 'timeout-test-fb-secret';

  const observedSignals = [];

  // Mock fetch that respects AbortSignal and stalls until aborted
  // (AbortSignal.timeout uses an unref'd timer in Node 22, so hold a ref'd
  // keepalive timer that is cleared on abort, simulating an open network socket.)
  globalThis.fetch = async (url, init = {}) => {
    observedSignals.push({ url: String(url), signal: init.signal });
    return new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => {}, 5000);
      const onAbort = () => {
        clearTimeout(keepAlive);
        reject(init.signal?.reason || new DOMException('Timed out', 'TimeoutError'));
      };
      if (init.signal?.aborted) {
        onAbort();
        return;
      }
      init.signal?.addEventListener('abort', onAbort, { once: true });
    });
  };

  try {
    // 1. Google JWT id_token endpoint
    await assert.rejects(
      () => verifySocialProviderToken({
        provider: 'google',
        token: 'eyJhbGciOiJSUzI1NiJ9.payload.sig',
        timeoutMs: 25
      }),
      (err) => err instanceof AuthenticationError && /Google OAuth verification service/i.test(err.message)
    );

    // 2 & 3. Google opaque access_token (calls BOTH userinfo and tokeninfo?access_token)
    await assert.rejects(
      () => verifySocialProviderToken({
        provider: 'google',
        token: 'ya29.opaque_access_token',
        timeoutMs: 25
      }),
      (err) => err instanceof AuthenticationError && /Google OAuth verification service/i.test(err.message)
    );

    // 4. Facebook Graph API endpoint
    await assert.rejects(
      () => verifySocialProviderToken({
        provider: 'facebook',
        token: 'fb_opaque_access_token',
        timeoutMs: 25
      }),
      (err) => err instanceof AuthenticationError && /Facebook OAuth verification service/i.test(err.message)
    );

    assert.equal(observedSignals.length, 4, 'Expected all 4 OAuth fetch calls to be exercised');
    for (const call of observedSignals) {
      assert.ok(call.signal instanceof AbortSignal, `Expected AbortSignal on ${call.url}`);
      assert.equal(call.signal.aborted, true, `Expected AbortSignal to have timed out on ${call.url}`);
    }
  } finally {
    globalThis.fetch = origFetch;
    config.GOOGLE_CLIENT_ID = prevGoogleClientId;
    config.FACEBOOK_APP_ID = prevFacebookAppId;
    config.FACEBOOK_APP_SECRET = prevFacebookAppSecret;
  }
});

test.after(async () => {
  await closeDatabase();
});
