import test from 'node:test';
import assert from 'node:assert/strict';

const EXPECTED_RESERVED_USERNAMES = [
  'admin',
  'community',
  'system',
  'administrator',
  'moderator',
  'root',
  'support',
  'kazuken',
  'guest',
  'you',
  'universe',
];

// =========================================================================
// TEST SUITE 1: 3-STEP PASSWORD RESET STATE TRANSITIONS & VALIDATIONS
// =========================================================================

test('M2 Reset Flow: Deep-link query parameter parsing & initial step determination', async () => {
  const {
    createInitialResetPasswordState,
    syncResetPasswordParams,
  } = await import('../../lib/reset-password-state.ts');

  // 1. Both email and code present -> Step 'reset', pre-populated fields
  const s1 = createInitialResetPasswordState({ email: 'pilot@universe.ai', code: '123456' });
  assert.equal(s1.step, 'reset');
  assert.equal(s1.email, 'pilot@universe.ai');
  assert.equal(s1.code, '123456');

  // 2. Only email present -> Step 'request', pre-populated email, empty code
  const s2 = createInitialResetPasswordState({ email: 'pilot@universe.ai' });
  assert.equal(s2.step, 'request');
  assert.equal(s2.email, 'pilot@universe.ai');
  assert.equal(s2.code, '');

  // 3. Only code present -> Step 'request' (requires email to proceed)
  const s3 = createInitialResetPasswordState({ code: '654321' });
  assert.equal(s3.step, 'request');
  assert.equal(s3.email, '');
  assert.equal(s3.code, '654321');

  // 4. Neither present -> Step 'request', all empty
  const s4 = createInitialResetPasswordState({});
  assert.equal(s4.step, 'request');
  assert.equal(s4.email, '');
  assert.equal(s4.code, '');

  // 5. Query parameters change after mount (client navigation with new query params)
  const synced = syncResetPasswordParams(s4, { email: 'nova@universe.ai', code: '888999' });
  assert.equal(synced.step, 'reset');
  assert.equal(synced.email, 'nova@universe.ai');
  assert.equal(synced.code, '888999');

  // 6. Syncing only email populates empty email without changing step
  const emailOnly = syncResetPasswordParams(s4, { email: 'solo@universe.ai' });
  assert.equal(emailOnly.step, 'request');
  assert.equal(emailOnly.email, 'solo@universe.ai');
});

test('M2 Reset Flow: Step 1 (Request Code) email boundaries & state transition', async () => {
  const {
    createInitialResetPasswordState,
    validateResetCodeRequest,
    applyResetCodeRequestSuccess,
    transitionResetStep,
  } = await import('../../lib/reset-password-state.ts');

  // 1. Empty and whitespace email rejection
  assert.equal(validateResetCodeRequest(''), 'Please enter your email address.');
  assert.equal(validateResetCodeRequest('   '), 'Please enter your email address.');

  // 2. Invalid email formats
  const invalidEmails = [
    'plainaddress',
    '#@%^%#$@#$@#.com',
    '@example.com',
    'Joe Smith <email@example.com>',
    'email.example.com',
    'email@example@example.com',
    'email@example',
  ];
  for (const inv of invalidEmails) {
    assert.equal(
      validateResetCodeRequest(inv),
      'Please enter a valid email address.',
      `Expected ${inv} to be rejected`
    );
  }

  // 3. Valid email -> passes validation and transitions to 'reset' with previewCode
  assert.equal(validateResetCodeRequest('pilot@universe.ai'), null);
  const initial = createInitialResetPasswordState({ email: 'pilot@universe.ai' });
  const afterRequest = applyResetCodeRequestSuccess(initial, {
    message: 'OTP dispatched',
    previewCode: '777888',
  });
  assert.equal(afterRequest.step, 'reset');
  assert.equal(afterRequest.code, '777888');
  assert.equal(afterRequest.devPreviewCode, '777888');
  assert.equal(afterRequest.info, 'OTP dispatched');
  assert.equal(afterRequest.error, null);

  // 4. Navigation button: "I already have a code"
  const manualTransition = transitionResetStep(
    { ...createInitialResetPasswordState({}), error: 'Previous error' },
    'reset'
  );
  assert.equal(manualTransition.step, 'reset');
  assert.equal(manualTransition.error, null);
});

test('M2 Reset Flow: Step 2 6-digit OTP code input sanitizer and boundary validation', async () => {
  const { sanitizeResetCode } = await import('../../lib/reset-password-state.ts');

  assert.equal(sanitizeResetCode('123456'), '123456');
  assert.equal(sanitizeResetCode('123456789'), '123456', 'Sanitizer must slice to max 6 digits');
  assert.equal(sanitizeResetCode('12a-34#56'), '123456', 'Sanitizer must strip letters and symbols');
  assert.equal(sanitizeResetCode('abcdef'), '', 'Sanitizer reduces non-numeric to empty');
  assert.equal(sanitizeResetCode(null), '');
});

test('M2 Reset Flow: Step 2 (Reset Password) input validations & success transition', async () => {
  const {
    createInitialResetPasswordState,
    validateResetPasswordSubmission,
    applyResetPasswordSuccess,
  } = await import('../../lib/reset-password-state.ts');

  // 1. Missing email
  assert.equal(
    validateResetPasswordSubmission({
      email: '',
      code: '123456',
      newPassword: 'newPassword123',
      confirmPassword: 'newPassword123',
    }),
    'Please enter both your email and the 6-digit verification code.'
  );

  // 2. Missing code
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '',
      newPassword: 'newPassword123',
      confirmPassword: 'newPassword123',
    }),
    'Please enter both your email and the 6-digit verification code.'
  );

  // 3. Code length boundaries: 5 digits, 7 digits, non-numeric
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '12345',
      newPassword: 'newPassword123',
      confirmPassword: 'newPassword123',
    }),
    'Verification code must be exactly 6 digits.'
  );
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '1234567',
      newPassword: 'newPassword123',
      confirmPassword: 'newPassword123',
    }),
    'Verification code must be exactly 6 digits.'
  );
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '12a456',
      newPassword: 'newPassword123',
      confirmPassword: 'newPassword123',
    }),
    'Verification code must be exactly 6 digits.'
  );

  // 4. Short password (< 6 chars)
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '123456',
      newPassword: '12345',
      confirmPassword: '12345',
    }),
    'New password must contain at least 6 characters.'
  );

  // 5. Password mismatch (including case sensitivity)
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '123456',
      newPassword: 'newPassword123',
      confirmPassword: 'mismatchPassword',
    }),
    'Passwords do not match. Please verify.'
  );
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '123456',
      newPassword: 'Password123',
      confirmPassword: 'password123',
    }),
    'Passwords do not match. Please verify.'
  );

  // 6. Valid submission & transition to 'success'
  assert.equal(
    validateResetPasswordSubmission({
      email: 'pilot@universe.ai',
      code: '112233',
      newPassword: 'validPassword123',
      confirmPassword: 'validPassword123',
    }),
    null
  );
  const resetState = createInitialResetPasswordState({ email: 'pilot@universe.ai', code: '112233' });
  const successState = applyResetPasswordSuccess(resetState);
  assert.equal(successState.step, 'success');
  assert.equal(successState.error, null);
});

// =========================================================================
// TEST SUITE 2: LOGIN & REGISTER BOUNDARY VALIDATIONS
// =========================================================================

test('M2 Register Validation: Enforces all 11 shared reserved usernames case-insensitively', async () => {
  const { RESERVED_USERNAMES, validateRegisterFields } = await import('../../lib/auth-validation.ts');

  assert.equal(RESERVED_USERNAMES.size, 11);
  for (const reserved of EXPECTED_RESERVED_USERNAMES) {
    assert.ok(RESERVED_USERNAMES.has(reserved), `RESERVED_USERNAMES must contain "${reserved}"`);
    assert.equal(
      validateRegisterFields({ username: reserved, password: 'password123', confirmPassword: 'password123' }),
      'This username is reserved. Please choose another.',
      `Expected lowercase reserved handle "${reserved}" to be rejected`
    );
    assert.equal(
      validateRegisterFields({ username: reserved.toUpperCase(), password: 'password123', confirmPassword: 'password123' }),
      'This username is reserved. Please choose another.',
      `Expected uppercase reserved handle "${reserved.toUpperCase()}" to be rejected`
    );
  }

  // Substring inclusion is allowed (e.g., admin_hero, community_hub)
  assert.equal(validateRegisterFields({ username: 'admin_hero', password: 'password123', confirmPassword: 'password123' }), null);
  assert.equal(validateRegisterFields({ username: 'cai_community', password: 'password123', confirmPassword: 'password123' }), null);
});

test('M2 Register Validation: Username length boundary values (2, 3, 50, 51 chars)', async () => {
  const { validateRegisterFields } = await import('../../lib/auth-validation.ts');
  const pass = 'Password123!';

  assert.equal(validateRegisterFields({ username: '', password: pass, confirmPassword: pass }), 'Please choose a username.');
  assert.equal(validateRegisterFields({ username: '   ', password: pass, confirmPassword: pass }), 'Please choose a username.');
  assert.equal(validateRegisterFields({ username: 'a', password: pass, confirmPassword: pass }), 'Username must be at least 3 characters.');
  assert.equal(validateRegisterFields({ username: 'ab', password: pass, confirmPassword: pass }), 'Username must be at least 3 characters.');
  assert.equal(validateRegisterFields({ username: 'abc', password: pass, confirmPassword: pass }), null);
  assert.equal(validateRegisterFields({ username: 'a'.repeat(50), password: pass, confirmPassword: pass }), null);
  assert.equal(validateRegisterFields({ username: 'a'.repeat(51), password: pass, confirmPassword: pass }), 'Username must not exceed 50 characters.');
});

test('M2 Register Validation: Special characters & charset enforcement', async () => {
  const { validateRegisterFields } = await import('../../lib/auth-validation.ts');
  const pass = 'Password123!';

  assert.equal(validateRegisterFields({ username: 'pilot_007', password: pass, confirmPassword: pass }), null);
  assert.equal(validateRegisterFields({ username: 'ALPHA_OMEGA_99', password: pass, confirmPassword: pass }), null);

  assert.equal(validateRegisterFields({ username: 'user name', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');
  assert.equal(validateRegisterFields({ username: ' user', password: pass, confirmPassword: pass }), null, 'Leading space gets trimmed, "user" is valid');
  assert.equal(validateRegisterFields({ username: ' u ser ', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');

  const forbiddenChars = ['-', '.', '@', '!', '#', '$', '%', '^', '&', '*', '(', ')', '+', '=', '[', ']', '{', '}', ';', ':', ',', '<', '>', '/', '?', '\\', '|', '~', '`'];
  for (const char of forbiddenChars) {
    const u = `user${char}name`;
    assert.equal(
      validateRegisterFields({ username: u, password: pass, confirmPassword: pass }),
      'Username may only contain letters, numbers, and underscores.',
      `Expected symbol "${char}" in "${u}" to be rejected`
    );
  }

  assert.equal(validateRegisterFields({ username: 'pilot🚀', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');
  assert.equal(validateRegisterFields({ username: 'user👤', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');
  assert.equal(validateRegisterFields({ username: 'user\nname', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');
  assert.equal(validateRegisterFields({ username: 'user\tname', password: pass, confirmPassword: pass }), 'Username may only contain letters, numbers, and underscores.');
});

test('M2 Register Validation: Password, display name, and email boundaries', async () => {
  const { validateRegisterFields } = await import('../../lib/auth-validation.ts');

  assert.equal(validateRegisterFields({ username: 'pilot', password: '', confirmPassword: '' }), 'Please enter a password.');
  assert.equal(validateRegisterFields({ username: 'pilot', password: '12345', confirmPassword: '12345' }), 'Password must contain at least 6 characters.');
  assert.equal(validateRegisterFields({ username: 'pilot', password: '123456', confirmPassword: '123456' }), null);
  assert.equal(validateRegisterFields({ username: 'pilot', password: 'password123', confirmPassword: 'password456' }), 'Passwords do not match.');
  assert.equal(validateRegisterFields({ username: 'pilot', displayName: 'D'.repeat(51), password: 'password123', confirmPassword: 'password123' }), 'Display name must not exceed 50 characters.');
  assert.equal(validateRegisterFields({ username: 'pilot', email: 'invalid-email', password: 'password123', confirmPassword: 'password123' }), 'Please enter a valid email address.');
});

test('M2 Login Validation: Boundary conditions', async () => {
  const { validateLoginFields } = await import('../../lib/auth-validation.ts');

  assert.equal(validateLoginFields({ username: '', password: 'password123' }), 'Please enter your username.');
  assert.equal(validateLoginFields({ username: '   ', password: 'password123' }), 'Please enter your username.');
  assert.equal(validateLoginFields({ username: 'pilot', password: '' }), 'Please enter your password.');
  assert.equal(validateLoginFields({ username: 'pilot', password: 'password123' }), null);
});

// =========================================================================
// TEST SUITE 3: PROFILE EDITOR BOUNDARIES
// =========================================================================

test('M2 Profile Editor: Display name, username length/charset, and all 11 reserved usernames', async () => {
  const { validateProfileFields } = await import('../../lib/auth-validation.ts');

  // 1. Display name 50 chars accepted, 51 rejected, empty rejected
  assert.deepEqual(validateProfileFields({ displayName: '   ', username: 'pilot' }), {
    field: 'displayName',
    message: 'Display name is required (between 1 and 50 characters).',
  });
  assert.equal(validateProfileFields({ displayName: 'D'.repeat(50), username: 'pilot' }), null);
  assert.deepEqual(validateProfileFields({ displayName: 'D'.repeat(51), username: 'pilot' }), {
    field: 'displayName',
    message: 'Display name must not exceed 50 characters.',
  });

  // 2. Profile username: 3-25 chars
  assert.deepEqual(validateProfileFields({ displayName: 'Pilot', username: '' }), {
    field: 'username',
    message: 'Username is required.',
  });
  assert.equal(validateProfileFields({ displayName: 'Pilot', username: 'u'.repeat(25) }), null);
  assert.deepEqual(validateProfileFields({ displayName: 'Pilot', username: 'u'.repeat(26) }), {
    field: 'username',
    message: 'Username must be 3 to 25 characters and contain only letters, numbers, and underscores.',
  });

  // 3. Profile username: all 11 reserved handles blocked for normal users (case-insensitive)
  for (const reserved of EXPECTED_RESERVED_USERNAMES) {
    assert.deepEqual(
      validateProfileFields({ displayName: 'Pilot', username: reserved, role: 'user' }),
      {
        field: 'username',
        message: `Username handle "${reserved}" is reserved.`,
      },
      `Expected profile update with reserved handle "${reserved}" to be rejected`
    );
    assert.deepEqual(
      validateProfileFields({ displayName: 'Pilot', username: reserved.toUpperCase(), role: 'user' }),
      {
        field: 'username',
        message: `Username handle "${reserved}" is reserved.`,
      },
      `Expected profile update with uppercase reserved handle "${reserved.toUpperCase()}" to be rejected`
    );
  }

  // 4. Admin user can retain/claim reserved handles
  assert.equal(validateProfileFields({ displayName: 'Pilot', username: 'admin', role: 'admin' }), null);
});
