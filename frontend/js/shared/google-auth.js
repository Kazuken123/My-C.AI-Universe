export const DEFAULT_GOOGLE_CLIENT_ID =
  '254873060516-vtieqsbihjcle1lqgpqfp3u5lpgocf7g.apps.googleusercontent.com';

const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

/**
 * Formats Google Identity Services / OAuth client errors into user-facing copy.
 * @param {any} err
 * @returns {string}
 */
export function formatGoogleAuthError(err) {
  const code = String(err?.type || err?.error || err?.code || '').trim().toLowerCase();
  if (code === 'popup_failed_to_open') {
    return 'Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (code === 'popup_closed' || code === 'user_cancel') {
    return 'Google sign-in window was closed before completing.';
  }
  if (code === 'access_denied') {
    return 'Google sign-in permission was denied.';
  }
  if (err?.message && typeof err.message === 'string') {
    return err.message;
  }
  if (code) {
    return `Google authentication error: ${code}`;
  }
  return 'Google Sign-In is unavailable right now. Please check your network connection or try again.';
}

/**
 * Resolves the active Google OAuth Client ID from backend config with fallback.
 * @param {{ fetchConfig?: () => Promise<{ googleClientId?: string } | null | undefined>, fallbackClientId?: string }} [options]
 * @returns {Promise<string>}
 */
export async function resolveGoogleClientId(options = {}) {
  const { fetchConfig, fallbackClientId = DEFAULT_GOOGLE_CLIENT_ID } = options;
  if (typeof fetchConfig === 'function') {
    try {
      const cfg = await fetchConfig();
      const serverId = typeof cfg?.googleClientId === 'string' ? cfg.googleClientId.trim() : '';
      if (serverId) return serverId;
    } catch {
      // Fallback to configured client default when offline or blocked
    }
  }
  return String(fallbackClientId || DEFAULT_GOOGLE_CLIENT_ID).trim();
}

/**
 * Ensures the Google Identity Services script is loaded and `window.google.accounts` is ready.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<any>}
 */
export function ensureGoogleGsiScript(options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment.'));
  }

  if (window.google?.accounts) {
    return Promise.resolve(window.google.accounts);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
    };

    const finishOk = (accounts) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(accounts);
    };

    const finishErr = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    let script = document.querySelector(`script[src^="${GSI_SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = GSI_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const onLoad = () => {
      if (window.google?.accounts) {
        finishOk(window.google.accounts);
      }
    };

    const onError = () => {
      finishErr('Unable to load Google Sign-In script. Check network/ad-blocker settings and try again.');
    };

    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });

    pollTimer = setInterval(() => {
      if (window.google?.accounts) {
        finishOk(window.google.accounts);
      }
    }, 100);

    timeoutTimer = setTimeout(() => {
      if (window.google?.accounts) {
        finishOk(window.google.accounts);
      } else {
        finishErr('Google Sign-In timed out while loading. Please check your connection and try again.');
      }
    }, timeoutMs);
  });
}

/**
 * Initializes Google One Tap + OAuth2 Token Client with full error_callback handling.
 * @param {{
 *   accounts: any,
 *   clientId: string,
 *   onToken: (token: string) => void | Promise<void>,
 *   onError?: (message: string, rawError?: any) => void,
 *   enableOneTap?: boolean,
 * }} config
 * @returns {{ triggerSignIn: () => void }}
 */
export function createGoogleOAuthSession({
  accounts,
  clientId,
  onToken,
  onError,
  enableOneTap = true,
}) {
  if (!accounts || !clientId) {
    throw new Error('Google Sign-In configuration is missing.');
  }

  let oneTapReady = false;
  try {
    if (accounts.id?.initialize) {
      accounts.id.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (response?.credential) {
            await onToken(response.credential);
          }
        },
      });
      oneTapReady = true;
      if (enableOneTap && typeof accounts.id.prompt === 'function') {
        accounts.id.prompt();
      }
    }
  } catch {
    // One Tap is optional; popup OAuth client remains primary trigger
  }

  let tokenClient = null;
  try {
    if (accounts.oauth2?.initTokenClient) {
      tokenClient = accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'email profile openid',
        callback: async (tokenResponse) => {
          if (tokenResponse?.error) {
            onError?.(formatGoogleAuthError(tokenResponse), tokenResponse);
            return;
          }
          if (tokenResponse?.access_token) {
            await onToken(tokenResponse.access_token);
            return;
          }
          onError?.('Google authentication did not return a valid token.');
        },
        error_callback: (err) => {
          onError?.(formatGoogleAuthError(err), err);
        },
      });
    }
  } catch {
    tokenClient = null;
  }

  return {
    triggerSignIn() {
      if (tokenClient && typeof tokenClient.requestAccessToken === 'function') {
        tokenClient.requestAccessToken({ prompt: '' });
        return;
      }
      if (oneTapReady && typeof accounts.id?.prompt === 'function') {
        accounts.id.prompt();
        return;
      }
      throw new Error('Google Sign-In client could not be initialized in this browser.');
    },
  };
}
