export {
  TOKEN_STORAGE_KEY,
  TOKEN_COOKIE_NAME,
  AUTH_COOKIE_MAX_AGE_SECONDS as COOKIE_MAX_AGE_SECONDS,
  AUTH_COOKIE_MAX_AGE_SECONDS,
  getAuthToken,
  setAuthToken,
  removeAuthToken,
  syncAuthCookie,
  isTokenExpired,
  extractTokenFromCookieHeader,
} from '../../frontend/js/shared/auth-token.js';
