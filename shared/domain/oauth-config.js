/**
 * Public Google OAuth 2.0 Web Client ID for My C.AI Universe.
 *
 * OAuth Web Client IDs are public identifiers (shipped in browser bundles and
 * exposed at GET /api/auth/config); security relies on Google Authorized
 * JavaScript Origins plus strict server-side aud/azp verification.
 */
export const DEFAULT_GOOGLE_CLIENT_ID =
  '254873060516-vtieqsbihjcle1lqgpqfp3u5lpgocf7g.apps.googleusercontent.com';

const DISABLED_OAUTH_VALUES = Object.freeze(new Set(['disabled', 'off', 'false', 'none']));

/**
 * Resolve the active backend Google OAuth Client ID from runtime environment
 * variables while preventing client/server split-brain on deployments where
 * GOOGLE_CLIENT_ID is not explicitly duplicated in host env settings.
 *
 * - Explicit non-empty GOOGLE_CLIENT_ID wins (trimmed).
 * - Explicit disable sentinels ('disabled' | 'off' | 'false' | 'none') return ''
 *   so backend verification fails closed with 503.
 * - NODE_ENV === 'test' returns '' when unset/blank to preserve hermetic tests.
 * - Production/development fall back to DEFAULT_GOOGLE_CLIENT_ID so audience
 *   verification stays strictly pinned to this application's public client ID.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveBackendGoogleClientId(env = {}) {
  const raw = typeof env?.GOOGLE_CLIENT_ID === 'string' ? env.GOOGLE_CLIENT_ID.trim() : '';
  if (raw) {
    return DISABLED_OAUTH_VALUES.has(raw.toLowerCase()) ? '' : raw;
  }
  if (env?.NODE_ENV === 'test') {
    return '';
  }
  return DEFAULT_GOOGLE_CLIENT_ID;
}
