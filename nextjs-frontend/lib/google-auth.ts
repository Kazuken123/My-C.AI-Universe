import { api } from './api';
import {
  DEFAULT_GOOGLE_CLIENT_ID,
  resolveGoogleClientId as sharedResolveGoogleClientId,
  ensureGoogleGsiScript as sharedEnsureGoogleGsiScript,
  createGoogleOAuthSession as sharedCreateGoogleOAuthSession,
  formatGoogleAuthError as sharedFormatGoogleAuthError,
} from '../../frontend/js/shared/google-auth.js';

export interface GoogleOAuthSession {
  triggerSignIn: () => void;
}

export function formatGoogleAuthError(err: unknown): string {
  return sharedFormatGoogleAuthError(err);
}

export function resolveGoogleClientId(): Promise<string> {
  const envClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || DEFAULT_GOOGLE_CLIENT_ID;
  return sharedResolveGoogleClientId({
    fetchConfig: () => api.getAuthConfig(),
    fallbackClientId: envClientId,
  });
}

export async function createNextGoogleOAuthSession(options: {
  onToken: (token: string) => void | Promise<void>;
  onError?: (message: string, rawError?: unknown) => void;
  enableOneTap?: boolean;
}): Promise<GoogleOAuthSession> {
  const [clientId, accounts] = await Promise.all([
    resolveGoogleClientId(),
    sharedEnsureGoogleGsiScript({ timeoutMs: 8000 }),
  ]);

  return sharedCreateGoogleOAuthSession({
    accounts,
    clientId,
    onToken: options.onToken,
    onError: options.onError,
    enableOneTap: options.enableOneTap,
  });
}
