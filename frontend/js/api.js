import { loadingBar } from './loading-bar.js';
import { UniverseClient } from './shared/universe-client.js';
import { getAuthToken, syncAuthCookie } from './shared/auth-token.js';

/**
 * Thin Express frontend adapter over shared UniverseClient with loadingBar hooks.
 */
export class ApiClient extends UniverseClient {
  constructor(baseUrl = '') {
    super({
      baseUrl,
      onRequestStart: () => loadingBar.start(),
      onRequestEnd: () => loadingBar.done(),
    });
  }
}

export const api = new ApiClient();
export { loadingBar };

// Synchronize existing localStorage session token to 14-day (1209600s) cookie for SSR route protection
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const existingToken = getAuthToken();
  if (existingToken) {
    syncAuthCookie(existingToken);
  }
}
