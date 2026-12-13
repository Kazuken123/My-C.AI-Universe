import { AuthenticationError, ServiceUnavailableError, ValidationError } from '../../core/errors.js';
import { config } from '../../config/index.js';

export const DEFAULT_OAUTH_TIMEOUT_MS = 10000;

/**
 * Resolve the effective OAuth upstream fetch timeout in milliseconds.
 * @param {number} [overrideMs]
 * @returns {number}
 */
export function resolveOAuthTimeoutMs(overrideMs) {
  if (Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs;
  }
  const configured = Number(config.OAUTH_TIMEOUT);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return DEFAULT_OAUTH_TIMEOUT_MS;
}

/**
 * Validate basic email format in linear time without backtracking regexes.
 * @param {string} value
 * @returns {boolean}
 */
function isValidEmailFormat(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 254 || /\s/.test(value)) {
    return false;
  }
  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) {
    return false;
  }
  const domain = value.slice(atIndex + 1);
  const dotIndex = domain.indexOf('.');
  return dotIndex > 0 && domain.lastIndexOf('.') < domain.length - 1;
}

/**
 * Verify a Google or Facebook OAuth token against the provider's verification endpoint
 * using bounded AbortSignal.timeout deadlines on every upstream fetch call.
 *
 * @param {Object} params
 * @param {string} params.provider
 * @param {string} [params.providerId]
 * @param {string} [params.email]
 * @param {string} [params.name]
 * @param {string} [params.avatar]
 * @param {string} params.token
 * @param {number} [params.timeoutMs]
 * @returns {Promise<{ cleanProvider: string, verifiedEmail: string, verifiedName: string, verifiedAvatar: string, verifiedProviderId: string }>}
 */
export async function verifySocialProviderToken({
  provider,
  providerId,
  email,
  name,
  avatar,
  token,
  timeoutMs
} = {}) {
  const cleanProvider = String(provider || '').trim().toLowerCase();
  if (!['google', 'facebook'].includes(cleanProvider)) {
    throw new ValidationError('Unsupported social authentication provider', 'provider');
  }

  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new AuthenticationError('Valid OAuth provider token is required');
  }

  const effectiveTimeoutMs = resolveOAuthTimeoutMs(timeoutMs);
  let verifiedEmail = '';
  let verifiedName = '';
  let verifiedAvatar = '';
  let verifiedProviderId = '';

  // Deterministic mock strictly gated to automated test suite
  if (
    config.IS_TEST &&
    token === 'test_mock_google_oauth_token' &&
    cleanProvider === 'google'
  ) {
    verifiedEmail = String(email || '').trim().toLowerCase();
    verifiedName = String(name || '').trim();
    verifiedAvatar = String(avatar || '').trim();
    verifiedProviderId = String(providerId || '').trim();
  } else if (cleanProvider === 'google') {
    const googleClientId = String(config.GOOGLE_CLIENT_ID || '').trim();
    if (!googleClientId) {
      throw new ServiceUnavailableError('Google OAuth is not configured on this server');
    }

    const cleanToken = token.trim();
    const isJwtIdToken = cleanToken.split('.').length === 3 && /^eyJ/i.test(cleanToken);

    let tokenRes;
    let tokenInfoRes = null;
    try {
      if (isJwtIdToken) {
        tokenRes = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(cleanToken)}`,
          { signal: AbortSignal.timeout(effectiveTimeoutMs) }
        );
      } else {
        const userinfoPromise = fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${cleanToken}` },
          signal: AbortSignal.timeout(effectiveTimeoutMs)
        });
        const tokenInfoPromise = fetch(
          `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(cleanToken)}`,
          { signal: AbortSignal.timeout(effectiveTimeoutMs) }
        );
        [tokenRes, tokenInfoRes] = await Promise.all([userinfoPromise, tokenInfoPromise]);
      }
    } catch {
      throw new AuthenticationError('Failed to contact Google OAuth verification service');
    }

    if (!tokenRes.ok || (!isJwtIdToken && (!tokenInfoRes || !tokenInfoRes.ok))) {
      throw new AuthenticationError('Invalid or expired Google OAuth token');
    }

    const payload = await tokenRes.json().catch(() => null);
    if (!payload || !payload.email) {
      throw new AuthenticationError('Google OAuth token did not return a valid email');
    }

    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    if (!emailVerified) {
      throw new AuthenticationError('Google account email is not verified');
    }

    if (isJwtIdToken) {
      if (payload.aud !== googleClientId) {
        throw new AuthenticationError('Google OAuth token audience mismatch');
      }
    } else {
      const tokenInfo = await tokenInfoRes.json().catch(() => null);
      const tokenClientId = tokenInfo?.aud || tokenInfo?.azp;
      if (!tokenClientId || (tokenInfo?.aud !== googleClientId && tokenInfo?.azp !== googleClientId)) {
        throw new AuthenticationError('Google OAuth token audience mismatch');
      }
      if (tokenInfo?.sub && payload.sub && String(tokenInfo.sub) !== String(payload.sub)) {
        throw new AuthenticationError('Google OAuth token subject mismatch');
      }
    }

    verifiedEmail = String(payload.email).trim().toLowerCase();
    verifiedName = String(payload.name || '').trim();
    verifiedAvatar = String(payload.picture || '').trim();
    verifiedProviderId = String(payload.sub || '').trim();
  } else if (cleanProvider === 'facebook') {
    const facebookAppId = String(config.FACEBOOK_APP_ID || '').trim();
    const facebookAppSecret = String(config.FACEBOOK_APP_SECRET || '').trim();
    if (!facebookAppId || !facebookAppSecret) {
      throw new ServiceUnavailableError('Facebook OAuth is not configured on this server');
    }

    const cleanToken = token.trim();
    const appAccessToken = `${facebookAppId}|${facebookAppSecret}`;

    let debugRes;
    try {
      debugRes = await fetch(
        `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(cleanToken)}&access_token=${encodeURIComponent(appAccessToken)}`,
        { signal: AbortSignal.timeout(effectiveTimeoutMs) }
      );
    } catch {
      throw new AuthenticationError('Failed to contact Facebook OAuth verification service');
    }

    if (!debugRes.ok) {
      throw new AuthenticationError('Invalid or expired Facebook OAuth token');
    }

    const debugPayload = await debugRes.json().catch(() => null);
    const debugData = debugPayload?.data;
    if (!debugData || debugData.is_valid !== true) {
      throw new AuthenticationError('Invalid or expired Facebook OAuth token');
    }

    if (!debugData.app_id || String(debugData.app_id) !== String(facebookAppId)) {
      throw new AuthenticationError('Facebook OAuth token app mismatch');
    }

    if (!debugData.user_id) {
      throw new AuthenticationError('Facebook OAuth token did not return a valid user id');
    }

    let fbRes;
    try {
      fbRes = await fetch(
        `https://graph.facebook.com/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(cleanToken)}`,
        { signal: AbortSignal.timeout(effectiveTimeoutMs) }
      );
    } catch {
      throw new AuthenticationError('Failed to contact Facebook OAuth verification service');
    }

    if (!fbRes.ok) {
      throw new AuthenticationError('Invalid or expired Facebook OAuth token');
    }

    const payload = await fbRes.json().catch(() => null);
    if (!payload || !payload.email || !payload.id) {
      throw new AuthenticationError('Facebook OAuth token did not return a verified email and id');
    }

    if (String(debugData.user_id) !== String(payload.id)) {
      throw new AuthenticationError('Facebook OAuth token user mismatch');
    }

    verifiedEmail = String(payload.email).trim().toLowerCase();
    verifiedName = String(payload.name || '').trim();
    verifiedAvatar = String(payload.picture?.data?.url || '').trim();
    verifiedProviderId = String(payload.id).trim();
  }

  if (!isValidEmailFormat(verifiedEmail)) {
    throw new ValidationError('Valid verified email address is required from social provider', 'email');
  }

  return {
    cleanProvider,
    verifiedEmail,
    verifiedName,
    verifiedAvatar,
    verifiedProviderId
  };
}
