import test from 'node:test';
import assert from 'node:assert/strict';

// Test token generator helper
function createTestToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = 'test_signature';
  return `${header}.${body}.${signature}`;
}

test('ApiError maintains proper attributes and inheritance', async () => {
  const { ApiError } = await import('../../types/api.ts');
  const err = new ApiError('Username taken', 400, 4001, 'username', { detail: 'already exists' });

  assert.equal(err.message, 'Username taken');
  assert.equal(err.status, 400);
  assert.equal(err.code, 4001);
  assert.equal(err.field, 'username');
  assert.deepEqual(err.data, { detail: 'already exists' });
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ApiError);
});

test('cn merges classes and resolves tailwind conflicts', async () => {
  const { cn } = await import('../../lib/utils.ts');
  const result = cn('px-4 py-2', 'px-6', { 'text-white': true, 'bg-black': false });
  assert.equal(result, 'py-2 px-6 text-white');
});

test('isTokenExpired correctly validates token expiration against epoch in ms', async () => {
  const { isTokenExpired } = await import('../../lib/auth.ts');

  // Expired token (exp in the past)
  const expiredToken = createTestToken({
    sub: 'user_123',
    exp: Date.now() - 60000,
  });
  assert.equal(isTokenExpired(expiredToken), true);

  // Active valid token (exp in the future)
  const validToken = createTestToken({
    sub: 'user_123',
    exp: Date.now() + 600000,
  });
  assert.equal(isTokenExpired(validToken), false);

  // Malformed tokens
  assert.equal(isTokenExpired(''), true);
  assert.equal(isTokenExpired('not.a.valid.jwt'), true);
});

test('extractTokenFromCookieHeader parses cai_auth_token cookie', async () => {
  const { extractTokenFromCookieHeader } = await import('../../lib/auth.ts');

  const cookieHeader = 'session_id=abc; cai_auth_token=jwt-token-123%2E456; theme=dark';
  const extracted = extractTokenFromCookieHeader(cookieHeader);
  assert.equal(extracted, 'jwt-token-123.456');

  assert.equal(extractTokenFromCookieHeader(''), null);
  assert.equal(extractTokenFromCookieHeader('other_cookie=value'), null);
});

test('M2: PRESET_AVATARS exports the expected 8 avatar glyphs', async () => {
  const { PRESET_AVATARS } = await import('../../types/auth.ts');
  assert.equal(PRESET_AVATARS.length, 8);
  assert.deepEqual([...PRESET_AVATARS], ['👤', '🚀', '🌟', '🛡️', '⚔️', '🎭', '🧙', '🐺']);
});

test('M2: Username validation accurately enforces length, charset, and reserved rules', () => {
  const isUsernameValid = (u) => {
    const trimmed = (u || '').trim();
    if (trimmed.length < 3 || trimmed.length > 50) return false;
    if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) return false;
    const lower = trimmed.toLowerCase();
    if (lower === 'admin' || lower === 'community') return false;
    return true;
  };

  assert.equal(isUsernameValid('nova_pilot'), true);
  assert.equal(isUsernameValid('abc'), true);
  assert.equal(isUsernameValid('ab'), false); // Too short
  assert.equal(isUsernameValid('a'.repeat(51)), false); // Too long
  assert.equal(isUsernameValid('user name'), false); // Spaces forbidden
  assert.equal(isUsernameValid('user@name'), false); // Special chars forbidden
  assert.equal(isUsernameValid('admin'), false); // Reserved
  assert.equal(isUsernameValid('ADMIN'), false); // Reserved case-insensitive
  assert.equal(isUsernameValid('community'), false); // Reserved
});

test('M2: OTP verification code validation requires exactly 6 numeric digits', () => {
  const isValidOtp = (code) => /^\d{6}$/.test((code || '').trim());

  assert.equal(isValidOtp('123456'), true);
  assert.equal(isValidOtp('000000'), true);
  assert.equal(isValidOtp('12345'), false); // 5 digits
  assert.equal(isValidOtp('1234567'), false); // 7 digits
  assert.equal(isValidOtp('12a456'), false); // Non-digit
  assert.equal(isValidOtp(''), false);
});
test('M3: formatCount formats integers, thousands, millions, and edge cases', async () => {
  const { formatCount } = await import('../../lib/character-utils.ts');
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(42), '42');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1000), '1.0k');
  assert.equal(formatCount(12500), '12.5k');
  assert.equal(formatCount(1000000), '1.0m');
  assert.equal(formatCount(2500000), '2.5m');
  assert.equal(formatCount(null), '0');
  assert.equal(formatCount(undefined), '0');
});

test('M3: resolveAvatarUrl handles relative avatars and Dicebear fallbacks', async () => {
  const { resolveAvatarUrl } = await import('../../lib/character-utils.ts');
  assert.equal(
    resolveAvatarUrl(null, 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('', 'Okabe Rintaro'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Okabe%20Rintaro'
  );
  assert.equal(
    resolveAvatarUrl('/assets/avatars/custom.png'),
    '/assets/avatars/custom.png?v=5'
  );
  assert.equal(
    resolveAvatarUrl('/assets/avatars/custom.png?foo=bar'),
    '/assets/avatars/custom.png?foo=bar&v=5'
  );
  assert.equal(
    resolveAvatarUrl('https://example.com/avatar.jpg'),
    'https://example.com/avatar.jpg'
  );
  assert.equal(
    resolveAvatarUrl('javascript:alert(1)', 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('data:text/html,<script>alert(1)</script>', 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('data:image/svg+xml,<svg onload=alert(1)>', 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('//evil.example/avatar.png', 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('data:image/png;base64,iVBORw0KGgo=', 'Kurisu'),
    'data:image/png;base64,iVBORw0KGgo='
  );
  assert.equal(
    resolveAvatarUrl('data:image/png;base64,<script>alert(1)</script>', 'Kurisu'),
    'https://api.dicebear.com/9.x/adventurer/svg?seed=Kurisu'
  );
  assert.equal(
    resolveAvatarUrl('/assets/avatars/custom.png?tag=<script>'),
    '/assets/avatars/custom.png?tag=%3Cscript%3E&v=5'
  );
});

test('M4: stripStreamingRelState removes complete and incomplete streaming REL_STATE blocks', async () => {
  const { stripStreamingRelState } = await import('../../lib/chat-utils.ts');

  // Empty or null
  assert.equal(stripStreamingRelState(''), '');
  assert.equal(stripStreamingRelState(null), '');

  // Normal text without tag
  assert.equal(stripStreamingRelState('Hello *world*!'), 'Hello *world*!');

  // Complete tag at the end
  const textWithTag = '*Smiles warmly.* Welcome! [[REL_STATE: {"affinity": 25, "mood": "Warm"}]]';
  assert.equal(stripStreamingRelState(textWithTag), '*Smiles warmly.* Welcome!');

  // Partial streaming tags at end of stream
  assert.equal(stripStreamingRelState('Dialogue begins [['), 'Dialogue begins');
  assert.equal(stripStreamingRelState('Dialogue begins [[REL_'), 'Dialogue begins');
  assert.equal(stripStreamingRelState('Dialogue begins [[REL_STATE: {"aff'), 'Dialogue begins');
});

test('M4: calculateAffinityPercent clamps values cleanly from -100 to +100', async () => {
  const { calculateAffinityPercent } = await import('../../lib/chat-utils.ts');
  assert.equal(calculateAffinityPercent(-100), 0);
  assert.equal(calculateAffinityPercent(-50), 25);
  assert.equal(calculateAffinityPercent(0), 50);
  assert.equal(calculateAffinityPercent(50), 75);
  assert.equal(calculateAffinityPercent(100), 100);

  // Out of bounds clamping
  assert.equal(calculateAffinityPercent(-200), 0);
  assert.equal(calculateAffinityPercent(300), 100);
});

test('M4: getInitials extracts first letters cleanly', async () => {
  const { getInitials } = await import('../../lib/chat-utils.ts');
  assert.equal(getInitials('Makise Kurisu'), 'MK');
  assert.equal(getInitials('Okabe'), 'OK');
  assert.equal(getInitials(''), 'TR');
  assert.equal(getInitials(null, 'FB'), 'FB');
});

test('M4: formatRelativeTime handles date math and zero delta safely', async () => {
  const { formatRelativeTime } = await import('../../lib/chat-utils.ts');
  assert.equal(formatRelativeTime(null), 'just now');
  assert.equal(formatRelativeTime('invalid-date'), 'recently');
  assert.equal(formatRelativeTime(new Date()), 'just now');
  assert.equal(formatRelativeTime(new Date(Date.now() - 5 * 60 * 1000)), '5m ago');
  assert.equal(formatRelativeTime(new Date(Date.now() - 2 * 3600 * 1000)), '2h ago');
  assert.equal(formatRelativeTime(new Date(Date.now() - 3 * 86400 * 1000)), '3d ago');
});

test('M4: deduplicateSessionsByCharacter groups sessions by character and counts threads', async () => {
  const { deduplicateSessionsByCharacter } = await import('../../lib/chat-utils.ts');

  // Empty or null
  assert.deepEqual(deduplicateSessionsByCharacter([]), []);
  assert.deepEqual(deduplicateSessionsByCharacter(null), []);
  assert.deepEqual(deduplicateSessionsByCharacter(undefined), []);

  const mockSessions = [
    { id: 'sess_1', characterId: 'char_a', characterName: 'Kurisu', lastMessage: 'Recent' },
    { id: 'sess_2', characterId: 'char_b', characterName: 'Gojo', lastMessage: 'Domain' },
    { id: 'sess_3', characterId: 'char_a', characterName: 'Kurisu', lastMessage: 'Older thread' },
    { id: 'sess_4', characterId: 'char_a', characterName: 'Kurisu', lastMessage: 'Oldest thread' },
  ];

  const result = deduplicateSessionsByCharacter(mockSessions);
  assert.equal(result.length, 2);
  assert.equal(result[0].characterId, 'char_a');
  assert.equal(result[0].id, 'sess_1');
  assert.equal(result[0].threadCount, 3);
  assert.equal(result[1].characterId, 'char_b');
  assert.equal(result[1].id, 'sess_2');
  assert.equal(result[1].threadCount, 1);
});

test('EBAP-01: saved chats list stores rawSessions and deduplicates on render', async () => {
  const { removeSessionById } = await import('../../lib/chat-utils.ts');
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../../components/chat/saved-chats-list.tsx', import.meta.url), 'utf8');

  const sessions = [
    { id: 'sess_newest', characterId: 'char_kana' },
    { id: 'sess_older', characterId: 'char_kana' },
    { id: 'sess_gojo', characterId: 'char_gojo' },
  ];

  assert.deepEqual(removeSessionById(sessions, 'sess_newest'), [sessions[1], sessions[2]]);
  assert.deepEqual(removeSessionById(sessions, 'sess_older'), [sessions[0], sessions[2]]);
  assert.equal(sessions.length, 3);
  assert.match(source, /const sessions = useMemo/);
  assert.match(source, /deduplicateSessionsByCharacter\(rawSessions\)/);
  assert.match(source, /removeSessionById\(prev, sessionId\)/);
  assert.match(source, /clearActiveSessionForCharacter/);
});

test('EBAP-02: every Next.js AI_PROVIDERS option is accepted by shared normalizeProvider and legacy providers normalize safely', async () => {
  const { AI_PROVIDERS, resolveSupportedProvider } = await import('../../lib/chat-utils.ts');
  const { normalizeProvider } = await import('../../../shared/domain/provider-policy.js');

  assert.ok(AI_PROVIDERS.length >= 2);
  for (const option of AI_PROVIDERS) {
    assert.equal(normalizeProvider(option.id), option.id);
  }

  assert.equal(typeof resolveSupportedProvider, 'function');
  assert.equal(resolveSupportedProvider('ollama'), 'ollama');
  assert.equal(resolveSupportedProvider('gemini'), 'gemini');
  assert.equal(resolveSupportedProvider('claude'), 'gemini');
  assert.equal(resolveSupportedProvider('groq'), 'gemini');
  assert.equal(resolveSupportedProvider(''), 'gemini');
});

test('Chat and Story picker contract lists all six free OpenRouter IDs and only enables GLM', async () => {
  const { getAvailableProviders, resolveSupportedProvider } = await import('../../lib/chat-utils.ts');
  const { normalizeProvider } = await import('../../../shared/domain/provider-policy.js');
  const ids = [
    'z-ai/glm-5.3:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3.5-lightning:free',
    'prime-intellect/intellect-4:free',
    'cognitivecomputations/dolphin-mistral-24b-venice-edition:free'
  ];
  for (const isAdmin of [false, true]) {
    const options = getAvailableProviders(isAdmin);
    assert.equal(options[0].id, 'gemini');
    const free = options.filter(option => option.label.includes('OpenRouter Free'));
    assert.deepEqual(free.map(option => option.id), ids);
    assert.equal(free[0].disabled, false);
    assert.equal(resolveSupportedProvider(ids[0], isAdmin), ids[0]);
    for (const option of free.slice(1)) {
      assert.equal(option.disabled, true);
      assert.match(option.label, /Unavailable/);
      assert.throws(() => normalizeProvider(option.id), { status: 400 });
    }
  }
});

test('VOICE-01: ApiError re-export identity and UniverseClient.synthesizeMessageVoice preserve HTTP 400/429 errors at runtime', async () => {
  const { ApiError } = await import('../../types/api.ts');
  const { UniverseClient, ApiError: SharedApiError } = await import('../../../shared/client/universe-client.js');

  assert.strictEqual(ApiError, SharedApiError, 'types/api.ts must re-export the canonical shared ApiError class');
  assert.equal(typeof ApiError.fromResponse, 'function');

  const client400 = new UniverseClient({
    baseUrl: 'http://localhost:3000',
    getToken: () => 'jwt_voice_test',
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      headers: { get: () => 'application/json' },
      json: async () => ({
        error: {
          message: 'No spoken dialogue found in message (only actions/silent notes)',
          code: 400,
          field: 'text',
        },
      }),
    }),
  });

  await assert.rejects(
    () => client400.synthesizeMessageVoice({ sessionId: 'sess_1', messageId: 'msg_1' }),
    (err) => {
      assert.ok(err instanceof ApiError, 'HTTP 400 voice error must match instanceof ApiError from types/api.ts');
      assert.equal(err.status, 400);
      assert.equal(err.code, 400);
      assert.equal(err.field, 'text');
      assert.equal(err.message, 'No spoken dialogue found in message (only actions/silent notes)');
      return true;
    }
  );

  const client429 = new UniverseClient({
    baseUrl: 'http://localhost:3000',
    getToken: () => 'jwt_voice_test',
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: { get: () => 'application/json' },
      json: async () => ({
        error: {
          message: 'Rate limit exceeded',
          code: 429,
          field: 'voice',
        },
      }),
    }),
  });

  await assert.rejects(
    () => client429.synthesizeMessageVoice({ sessionId: 'sess_1', messageId: 'msg_2' }),
    (err) => {
      assert.ok(err instanceof ApiError, 'HTTP 429 voice error must match instanceof ApiError from types/api.ts');
      assert.equal(err.status, 429);
      assert.equal(err.code, 429);
      assert.equal(err.field, 'voice');
      assert.equal(err.message, 'Rate limit exceeded');
      return true;
    }
  );
});

test('VOICE-02: CharacterStudio renders VoicePickerModal and ChatView autoTTS forwards messageId & variantIndex', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const baseDir = path.dirname(fileURLToPath(import.meta.url));

  const studioSrc = readFileSync(
    path.resolve(baseDir, '../../components/characters/character-studio.tsx'),
    'utf8'
  );
  assert.match(studioSrc, /VoicePickerModal/, 'CharacterStudio must import and mount VoicePickerModal');
  assert.match(studioSrc, /setIsVoicePickerOpen\(true\)/, 'CharacterStudio must provide a trigger to open VoicePickerModal');

  const chatViewSrc = readFileSync(
    path.resolve(baseDir, '../../components/chat/chat-view.tsx'),
    'utf8'
  );
  // Every autoTTS speakText call must pass messageId & variantIndex (no bare 1-arg speakText calls)
  const bareSpeakCalls = chatViewSrc.match(/speakText\([^,)]+\)\s*;/g) || [];
  assert.equal(
    bareSpeakCalls.length,
    0,
    `ChatView must pass messageId and variantIndex to speakText for Fish Audio synthesis, found bare calls: ${bareSpeakCalls.join(', ')}`
  );
});

test('SharedClientCore: 14-day cookie TTL, VOICE-04 sanitizeTextForSpeech, and ChatView optimistic swipe + active-session sync', async () => {
  const { COOKIE_MAX_AGE_SECONDS } = await import('../../lib/auth.ts');
  const { sanitizeTextForSpeech } = await import('../../lib/chat-utils.ts');
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const baseDir = path.dirname(fileURLToPath(import.meta.url));

  assert.equal(COOKIE_MAX_AGE_SECONDS, 1209600);
  assert.equal(
    sanitizeTextForSpeech('Kana: *glances* "What are you **doing**?!" [[REL_STATE: {"mood":"Warm"}]]'),
    'What are you doing?!'
  );

  const chatViewSrc = readFileSync(
    path.resolve(baseDir, '../../components/chat/chat-view.tsx'),
    'utf8'
  );
  assert.match(chatViewSrc, /sanitizeTextForSpeech\(/);
  assert.match(chatViewSrc, /setActiveSessionForCharacter\(/);
  assert.match(chatViewSrc, /ChatSessionModel/);
});

test('A11Y-01: FormField primitive wires useId/htmlFor/hint and ESLint enables jsx-a11y label guardrails', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const baseDir = path.dirname(fileURLToPath(import.meta.url));

  const formFieldSrc = readFileSync(
    path.resolve(baseDir, '../../components/ui/form-field.tsx'),
    'utf8'
  );
  assert.match(formFieldSrc, /useId\(\)/, 'FormField must use React useId() for SSR-safe unique IDs');
  assert.match(formFieldSrc, /htmlFor=\{controlId\}/, 'FormField must associate <label> via htmlFor');
  assert.match(formFieldSrc, /srOnlyLabel/, 'FormField must support srOnlyLabel');
  assert.match(formFieldSrc, /labelExtra/, 'FormField must support labelExtra');
  assert.match(formFieldSrc, /describedBy:\s*hintId/, 'FormField must wire hint via describedBy');

  const eslintCfg = JSON.parse(
    readFileSync(path.resolve(baseDir, '../../.eslintrc.json'), 'utf8')
  );
  assert.ok(
    eslintCfg.rules?.['jsx-a11y/label-has-associated-control'],
    '.eslintrc.json must enable jsx-a11y/label-has-associated-control'
  );
  assert.ok(
    eslintCfg.rules?.['jsx-a11y/control-has-associated-label'],
    '.eslintrc.json must enable jsx-a11y/control-has-associated-label'
  );
});

