export const TOKEN_STORAGE_KEY = 'cai_auth_token';
export const TOKEN_COOKIE_NAME = 'cai_auth_token';
export const AUTH_COOKIE_MAX_AGE_SECONDS = 1209600; // 14 days (matches backend auth.service.js)

function isHttpsContext() {
  return typeof window !== 'undefined' && window.location?.protocol === 'https:';
}

function defaultReadCookie() {
  return typeof document !== 'undefined' ? (document.cookie || '') : '';
}

function defaultWriteCookie(value, maxAgeSeconds) {
  if (typeof document === 'undefined') return;
  const secureFlag = isHttpsContext() ? '; Secure' : '';
  document.cookie = `${TOKEN_COOKIE_NAME}=${value}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureFlag}`;
}

/**
 * Create a pluggable token store backed by custom storage (e.g., SecureStore on mobile)
 * or browser localStorage + document.cookie by default.
 * @param {{
 *   getItem?: (key: string) => string | null,
 *   setItem?: (key: string, value: string) => void,
 *   removeItem?: (key: string) => void,
 *   readCookie?: () => string,
 *   writeCookie?: (value: string, maxAgeSeconds: number) => void
 * }} [adapter]
 */
export function createAuthTokenStorage(adapter = {}) {
  const getItem = adapter.getItem ?? ((key) => (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null));
  const setItem = adapter.setItem ?? ((key, val) => { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); });
  const removeItem = adapter.removeItem ?? ((key) => { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); });
  const readCookie = adapter.readCookie ?? defaultReadCookie;
  const writeCookie = adapter.writeCookie ?? defaultWriteCookie;

  function removeAuthToken() {
    try {
      removeItem(TOKEN_STORAGE_KEY);
      writeCookie('', 0);
    } catch {
      // Storage access blocked
    }
  }

  function getAuthToken() {
    try {
      const localToken = getItem(TOKEN_STORAGE_KEY);
      if (localToken) return localToken;

      const cookieStr = readCookie();
      if (cookieStr) {
        const extracted = extractTokenFromCookieHeader(cookieStr);
        if (extracted) {
          setItem(TOKEN_STORAGE_KEY, extracted);
          return extracted;
        }
      }
    } catch {
      // Storage access blocked by browser policy
    }
    return null;
  }

  function syncAuthCookie(token) {
    if (!token) return;
    try {
      const cookieStr = readCookie();
      if (cookieStr === '' && typeof document === 'undefined' && !adapter.readCookie) return;
      if (new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE_NAME}=`).test(cookieStr)) return;
      writeCookie(encodeURIComponent(token), AUTH_COOKIE_MAX_AGE_SECONDS);
    } catch {
      // Cookie access blocked
    }
  }

  function setAuthToken(token) {
    try {
      if (token) {
        setItem(TOKEN_STORAGE_KEY, token);
        writeCookie(encodeURIComponent(token), AUTH_COOKIE_MAX_AGE_SECONDS);
      } else {
        removeAuthToken();
      }
    } catch {
      // Storage access blocked
    }
  }

  return {
    getAuthToken,
    syncAuthCookie,
    setAuthToken,
    removeAuthToken
  };
}

const defaultTokenStore = createAuthTokenStorage();
let authTokenVersion = 0;

export function getAuthToken() {
  return defaultTokenStore.getAuthToken();
}

export function syncAuthCookie(token) {
  return defaultTokenStore.syncAuthCookie(token);
}

export function setAuthToken(token) {
  const previous = defaultTokenStore.getAuthToken();
  defaultTokenStore.setAuthToken(token);
  if (defaultTokenStore.getAuthToken() !== previous) authTokenVersion += 1;
}

export function removeAuthToken() {
  setAuthToken(null);
}

export function getAuthTokenVersion() {
  return authTokenVersion;
}

/**
 * Validates whether a token has expired based on its embedded exp timestamp (in milliseconds).
 * @param {string | null | undefined} token
 * @returns {boolean}
 */
export function isTokenExpired(token) {
  if (!token) return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payloadJson = typeof atob === 'function'
      ? atob(base64)
      : globalThis.Buffer.from(base64, 'base64').toString('utf8');
    const payload = JSON.parse(payloadJson);
    if (!payload.exp) return false;
    return Date.now() >= payload.exp;
  } catch {
    return true;
  }
}

/**
 * Server-side helper to extract token from incoming cookie string.
 * @param {string | null | undefined} cookieHeader
 * @returns {string | null}
 */
export function extractTokenFromCookieHeader(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE_NAME}=([^;]+)`));
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}
