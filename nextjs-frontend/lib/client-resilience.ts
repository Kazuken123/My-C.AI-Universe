export interface AuthHydrationResponse<TUser> {
  authenticated?: boolean;
  user?: TUser | null;
}

export interface HydrateAuthSessionDeps<TUser> {
  getAuthToken: () => string | null;
  removeAuthToken: () => void;
  getMe: (token: string) => Promise<AuthHydrationResponse<TUser> | null | undefined>;
  setUser: (user: TUser | null) => void;
  setToken: (token: string | null) => void;
  setLoading: (loading: boolean) => void;
}

export function isAuthRejectionError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('status' in err)) {
    return false;
  }
  const status = (err as { status?: unknown }).status;
  return status === 401 || status === 403;
}

export async function hydrateAuthSession<TUser>(
  deps: HydrateAuthSessionDeps<TUser>
): Promise<TUser | null> {
  const currentToken = deps.getAuthToken();
  if (!currentToken) {
    deps.setUser(null);
    deps.setToken(null);
    deps.setLoading(false);
    return null;
  }

  deps.setToken(currentToken);
  try {
    const res = await deps.getMe(currentToken);
    if (res && res.authenticated && res.user) {
      deps.setUser(res.user);
      return res.user;
    }
    if (res && res.authenticated === false) {
      deps.removeAuthToken();
      deps.setUser(null);
      deps.setToken(null);
    }
    return null;
  } catch (err: unknown) {
    if (isAuthRejectionError(err)) {
      deps.removeAuthToken();
      deps.setUser(null);
      deps.setToken(null);
    }
    return null;
  } finally {
    deps.setLoading(false);
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export async function runAsyncAction(
  action: () => Promise<unknown>,
  options: {
    fallbackMessage: string;
    onClearError?: () => void;
    onError: (message: string) => void;
  }
): Promise<boolean> {
  options.onClearError?.();
  try {
    await action();
    return true;
  } catch (err: unknown) {
    options.onError(getErrorMessage(err, options.fallbackMessage));
    return false;
  }
}
