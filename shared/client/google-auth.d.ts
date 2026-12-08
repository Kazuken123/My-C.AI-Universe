export const DEFAULT_GOOGLE_CLIENT_ID: string;

export function formatGoogleAuthError(err: unknown): string;

export function resolveGoogleClientId(options?: {
  fetchConfig?: () => Promise<{ googleClientId?: string } | null | undefined>;
  fallbackClientId?: string;
}): Promise<string>;

export function ensureGoogleGsiScript(options?: { timeoutMs?: number }): Promise<any>;

export function createGoogleOAuthSession(config: {
  accounts: any;
  clientId: string;
  onToken: (token: string) => void | Promise<void>;
  onError?: (message: string, rawError?: unknown) => void;
  enableOneTap?: boolean;
}): { triggerSignIn: () => void };
