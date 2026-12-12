import test from 'node:test';
import assert from 'node:assert/strict';

// Helper to generate JWT structure
function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

// =========================================================================
// 1. AUTH TOKEN EDGE CASES
// =========================================================================

test('auth: isTokenExpired edge cases', async () => {
  const { isTokenExpired } = await import('../../lib/auth.ts');

  // 1. Missing or empty tokens
  assert.equal(isTokenExpired(''), true, 'empty token should be expired');
  assert.equal(isTokenExpired(null), true, 'null token should be expired');
  assert.equal(isTokenExpired(undefined), true, 'undefined token should be expired');

  // 2. Malformed token formats (not 3 parts)
  assert.equal(isTokenExpired('onepart'), true, 'single part token');
  assert.equal(isTokenExpired('one.two'), true, 'two part token');
  assert.equal(isTokenExpired('one.two.three.four'), true, 'four part token');

  // 3. Corrupt base64 in payload
  assert.equal(isTokenExpired('header.!!!invalid-base64!!!.sig'), true, 'invalid base64');

  // 4. Base64 payload that is not valid JSON
  const invalidJsonPayload = Buffer.from('this is not json').toString('base64url');
  assert.equal(isTokenExpired(`header.${invalidJsonPayload}.sig`), true, 'non-JSON payload');

  // 5. Valid tokens with milliseconds epoch (backend convention)
  const futureTokenMs = makeJwt({ sub: 'u1', exp: Date.now() + 3600000 });
  assert.equal(isTokenExpired(futureTokenMs), false, 'future ms token should not be expired');

  const pastTokenMs = makeJwt({ sub: 'u1', exp: Date.now() - 3600000 });
  assert.equal(isTokenExpired(pastTokenMs), true, 'past ms token should be expired');

  // 6. Token with standard Unix epoch in seconds (e.g. 1.7e9 ~ year 2024)
  // In ms, 1.7e9 is Jan 1970 (less than Date.now() ~ 1.7e12), so Date.now() >= exp evaluates to true
  const tokenInSeconds = makeJwt({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 });
  assert.equal(isTokenExpired(tokenInSeconds), true, 'token with exp in seconds is expired under ms comparison');

  // 7. Token with exp: 0
  // Note: if payload has exp: 0, "!payload.exp" is true, so isTokenExpired returns false!
  const zeroExpToken = makeJwt({ sub: 'u1', exp: 0 });
  const isZeroExpired = isTokenExpired(zeroExpToken);
  assert.equal(isZeroExpired, false, 'Empirical finding: exp: 0 is treated as no expiration because !0 is true');

  // 8. Token with non-object JSON payload (null, string, number)
  const nullPayload = Buffer.from('null').toString('base64url');
  assert.equal(isTokenExpired(`header.${nullPayload}.sig`), true, 'null JSON payload should be safely caught');

  const stringPayload = Buffer.from('"hello"').toString('base64url');
  assert.equal(isTokenExpired(`header.${stringPayload}.sig`), false, 'string JSON payload without exp returns false');
});

test('auth: extractTokenFromCookieHeader boundary conditions', async () => {
  const { extractTokenFromCookieHeader } = await import('../../lib/auth.ts');

  // Null, undefined, empty string
  assert.equal(extractTokenFromCookieHeader(null), null);
  assert.equal(extractTokenFromCookieHeader(undefined), null);
  assert.equal(extractTokenFromCookieHeader(''), null);

  // Single cookie with and without trailing semicolon
  assert.equal(extractTokenFromCookieHeader('cai_auth_token=my_secret_token'), 'my_secret_token');
  assert.equal(extractTokenFromCookieHeader('cai_auth_token=my_secret_token;'), 'my_secret_token');

  // Empirical finding: leading whitespace before the first cookie causes (?:^|;\s*) to fail!
  const withLeadingSpace = extractTokenFromCookieHeader(' cai_auth_token=my_secret_token');
  assert.equal(withLeadingSpace, null, 'Cookie with leading space fails match due to regex ^ anchor without \\s*');

  // Multi-cookie headers
  const multiCookie = 'theme=dark; cai_auth_token=middle_token; lang=en-US';
  assert.equal(extractTokenFromCookieHeader(multiCookie), 'middle_token');

  const endCookie = 'theme=dark; lang=en-US; cai_auth_token=end_token';
  assert.equal(extractTokenFromCookieHeader(endCookie), 'end_token');

  // Cookie with URI encoded characters
  const encodedCookie = 'cai_auth_token=part1%2Epart2%2Epart3';
  assert.equal(extractTokenFromCookieHeader(encodedCookie), 'part1.part2.part3');

  // Empty value in cookie
  assert.equal(extractTokenFromCookieHeader('cai_auth_token='), null);
  assert.equal(extractTokenFromCookieHeader('cai_auth_token=; other=1'), null);

  // Cookie name substring collision: "not_cai_auth_token"
  assert.equal(extractTokenFromCookieHeader('not_cai_auth_token=fake_token'), null);
});

test('auth: browser storage & cookie sync simulation', async () => {
  const { getAuthToken, setAuthToken, removeAuthToken, TOKEN_STORAGE_KEY } = await import('../../lib/auth.ts');

  // Mock window, localStorage, and document
  const storage = new Map();
  let cookieString = '';

  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, val) => storage.set(key, String(val)),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.document = {
    get cookie() {
      return cookieString;
    },
    set cookie(val) {
      const [pair] = val.split(';');
      const [name, value] = pair.split('=');
      if (val.includes('max-age=0')) {
        cookieString = '';
      } else {
        cookieString = `${name.trim()}=${value.trim()}`;
      }
    },
  };

  try {
    // 1. Initial state empty
    assert.equal(getAuthToken(), null);

    // 2. Set token synchronizes both
    setAuthToken('valid.jwt.token');
    assert.equal(storage.get(TOKEN_STORAGE_KEY), 'valid.jwt.token');
    assert.ok(cookieString.includes('cai_auth_token=valid.jwt.token'));
    assert.equal(getAuthToken(), 'valid.jwt.token');

    // 3. Fallback to cookie when localStorage is empty
    storage.delete(TOKEN_STORAGE_KEY);
    assert.equal(getAuthToken(), 'valid.jwt.token');
    // It should have repopulated localStorage
    assert.equal(storage.get(TOKEN_STORAGE_KEY), 'valid.jwt.token');

    // 4. Malformed URI in cookie should not throw
    storage.delete(TOKEN_STORAGE_KEY);
    cookieString = 'cai_auth_token=%E0%A4%A'; // Invalid URI sequence
    assert.equal(getAuthToken(), null, 'malformed URI in cookie safely caught');

    // 5. Remove token cleans both
    setAuthToken('another.token');
    removeAuthToken();
    assert.equal(storage.get(TOKEN_STORAGE_KEY), undefined);
    assert.equal(cookieString, '');
    assert.equal(getAuthToken(), null);

    // 6. localStorage throws SecurityError (Safari private mode / blocked storage)
    globalThis.localStorage.getItem = () => {
      throw new Error('Access to localStorage denied');
    };
    assert.doesNotThrow(() => getAuthToken());
    assert.equal(getAuthToken(), null);
  } finally {
    // Cleanup globals
    delete globalThis.window;
    delete globalThis.localStorage;
    delete globalThis.document;
  }
});

// =========================================================================
// 2. APIERROR SERIALIZATION & HTTP ERROR PARSING
// =========================================================================

test('api: ApiError constructor, serialization, and inheritance', async () => {
  const { ApiError } = await import('../../../shared/client/universe-client.js');

  const err = new ApiError('Forbidden resource', 403, 40301, 'role', { required: 'admin' });
  assert.equal(err.name, 'ApiError');
  assert.equal(err.message, 'Forbidden resource');
  assert.equal(err.status, 403);
  assert.equal(err.code, 40301);
  assert.equal(err.field, 'role');
  assert.deepEqual(err.data, { required: 'admin' });
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ApiError);
  assert.ok(err.stack && err.stack.includes('ApiError'));

  // Default parameters
  const defaultErr = new ApiError('Default failure');
  assert.equal(defaultErr.status, 500);
  assert.equal(defaultErr.code, 500);
  assert.equal(defaultErr.field, undefined);
  assert.equal(defaultErr.data, undefined);

  // JSON serialization test
  const serialized = JSON.stringify(err);
  assert.ok(typeof serialized === 'string');
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.status, 403);
  assert.equal(parsed.code, 40301);
  assert.equal(parsed.field, 'role');
});

test('api: ApiError.fromResponse across 400, 401, 403, 500, 429, 502 status codes', async () => {
  const { ApiError } = await import('../../../shared/client/universe-client.js');

  // 1. 400 Validation Error with field
  const apiErr400 = ApiError.fromResponse(
    {
      error: {
        message: 'Password must be at least 8 characters',
        code: 400,
        field: 'password',
      },
    },
    400
  );
  assert.ok(apiErr400 instanceof ApiError);
  assert.equal(apiErr400.status, 400);
  assert.equal(apiErr400.code, 400);
  assert.equal(apiErr400.message, 'Password must be at least 8 characters');
  assert.equal(apiErr400.field, 'password');

  // 2. 401 Unauthorized Error
  const apiErr401 = ApiError.fromResponse(
    {
      error: {
        message: 'Authentication required. Please sign in or create an account.',
        code: 401,
      },
    },
    401
  );
  assert.equal(apiErr401.status, 401);
  assert.equal(apiErr401.code, 401);
  assert.equal(apiErr401.message, 'Authentication required. Please sign in or create an account.');
  assert.equal(apiErr401.field, undefined);

  // 3. 403 Forbidden Error
  const apiErr403 = ApiError.fromResponse(
    {
      error: {
        message: 'Admin access required. You do not have permission to access this resource.',
        code: 403,
      },
    },
    403
  );
  assert.equal(apiErr403.status, 403);
  assert.equal(apiErr403.code, 403);
  assert.equal(apiErr403.message, 'Admin access required. You do not have permission to access this resource.');

  // 4. 500 Internal Server Error
  const apiErr500 = ApiError.fromResponse(
    {
      error: {
        message: 'Database connection failed',
        code: 500,
      },
    },
    500
  );
  assert.equal(apiErr500.status, 500);
  assert.equal(apiErr500.message, 'Database connection failed');

  // 5. 502 Bad Gateway / Proxy HTML response (non-JSON string)
  const apiErr502 = ApiError.fromResponse('<html><body>502 Bad Gateway</body></html>', 502);
  assert.equal(apiErr502.status, 502);
  assert.equal(apiErr502.message, '<html><body>502 Bad Gateway</body></html>');

  // 6. 500 Empty response body
  const apiErrEmpty = ApiError.fromResponse('', 500);
  assert.equal(apiErrEmpty.status, 500);
  assert.equal(apiErrEmpty.message, 'HTTP 500: Request failed');

  // 7. 429 Rate Limiter response: { error: "Too many requests...", retryAfter: 60 }
  // Production ApiError.fromResponse preserves string data.error values.
  const apiErr429 = ApiError.fromResponse(
    {
      error: 'Too many requests, please try again later.',
      retryAfter: 60,
    },
    429
  );
  assert.equal(apiErr429.status, 429);
  assert.equal(apiErr429.code, 429);
  assert.equal(apiErr429.message, 'Too many requests, please try again later.');
  assert.deepEqual(apiErr429.data, {
    error: 'Too many requests, please try again later.',
    retryAfter: 60,
  });
});

// =========================================================================
// 3. SPOTLIGHT HELPER UNDER BOUNDARY CONDITIONS
// =========================================================================

test('spotlight: boundary conditions (null element, offscreen cursor, disabled, matchMedia guard)', async () => {
  const {
    applySpotlightCoordinates,
    calculateSpotlightCoordinates,
    prefersReducedMotion,
  } = await import('../../lib/spotlight.ts');

  // 1. Boundary: null/undefined element
  assert.equal(applySpotlightCoordinates(null, 100, 200), null);
  assert.equal(applySpotlightCoordinates(undefined, 100, 200), null);

  // 2. Boundary: attached DOM node with normal coordinates
  const styleProps = new Map();
  const mockElement = {
    getBoundingClientRect: () => ({
      left: 100,
      top: 50,
    }),
    style: {
      setProperty: (name, val) => styleProps.set(name, val),
    },
  };

  const normalCoords = applySpotlightCoordinates(mockElement, 150, 100, false);
  assert.deepEqual(normalCoords, { x: 50, y: 50, cssX: '50px', cssY: '50px' });
  assert.equal(styleProps.get('--mouse-x'), '50px');
  assert.equal(styleProps.get('--mouse-y'), '50px');

  // 3. Boundary: offscreen negative cursor coordinates
  const negativeCoords = applySpotlightCoordinates(mockElement, -200, -300, false);
  assert.deepEqual(negativeCoords, { x: -300, y: -350, cssX: '-300px', cssY: '-350px' });
  assert.equal(styleProps.get('--mouse-x'), '-300px');
  assert.equal(styleProps.get('--mouse-y'), '-350px');

  // 4. Boundary: extreme large coordinates
  const extremeCoords = calculateSpotlightCoordinates(99999, 88888, { left: 100, top: 50 });
  assert.deepEqual(extremeCoords, { x: 99899, y: 88838, cssX: '99899px', cssY: '88838px' });
  applySpotlightCoordinates(mockElement, 99999, 88888, false);
  assert.equal(styleProps.get('--mouse-x'), '99899px');
  assert.equal(styleProps.get('--mouse-y'), '88838px');

  // 5. Boundary: disabled mode
  styleProps.clear();
  const disabledResult = applySpotlightCoordinates(mockElement, 150, 100, true);
  assert.equal(disabledResult, null);
  assert.equal(styleProps.has('--mouse-x'), false);
  assert.equal(styleProps.has('--mouse-y'), false);

  // 6. Reduced-motion guard handles missing matchMedia safely
  assert.equal(prefersReducedMotion(null), false);
  assert.equal(prefersReducedMotion({}), false);
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(prefersReducedMotion({ matchMedia: () => ({ matches: true }) }), true);
});
