export const TOKEN_STORAGE_KEY = 'cai_auth_token';
export const TOKEN_COOKIE_NAME = 'cai_auth_token';
export const AUTH_COOKIE_MAX_AGE_SECONDS = 1209600; // 14 days (matches backend auth.service.js)

function isHttpsContext() {
  return typeof window !== 'undefined' && window.location?.protocol === 'https:';
}

function writeCookie(value, maxAgeSeconds) {
  if (typeof document === 'undefined') return;
  const secureFlag = isHttpsContext() ? '; Secure' : '';
  document.cookie = `${TOKEN_COOKIE_NAME}=${value}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureFlag}`;
}

/**
 * Retrieves the JWT session token safely across browser and server contexts.
 * @returns {string | null}
 */
export function getAuthToken() {
  if (typeof localStorage === 'undefined' && typeof document === 'undefined') {
    return null;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const localToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (localToken) return localToken;
    }

    if (typeof document !== 'undefined' && document.cookie) {
      const extracted = extractTokenFromCookieHeader(document.cookie);
      if (extracted) {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(TOKEN_STORAGE_KEY, extracted);
        }
        return extracted;
      }
    }
  } catch {
    // Storage access blocked by browser policy
  }

  return null;
}

/**
 * Synchronizes a token into the auth cookie if no auth cookie is currently set.
 * @param {string | null | undefined} token
 */
export function syncAuthCookie(token) {
  if (!token || typeof document === 'undefined') return;
  try {
    if (new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE_NAME}=`).test(document.cookie || '')) return;
    writeCookie(encodeURIComponent(token), AUTH_COOKIE_MAX_AGE_SECONDS);
  } catch {
    // Cookie access blocked
  }
}

/**
 * Synchronously writes the auth token to both localStorage and cookie.
 * @param {string | null | undefined} token
 */
export function setAuthToken(token) {
  try {
    if (token) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
      }
      writeCookie(encodeURIComponent(token), AUTH_COOKIE_MAX_AGE_SECONDS);
    } else {
      removeAuthToken();
    }
  } catch {
    // Storage access blocked
  }
}

/**
 * Synchronously removes the token from both localStorage and cookie.
 */
export function removeAuthToken() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
    writeCookie('', 0);
  } catch {
    // Storage access blocked
  }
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
      : Buffer.from(base64, 'base64').toString('utf8');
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
