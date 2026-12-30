export declare const TOKEN_STORAGE_KEY: string;
export declare const TOKEN_COOKIE_NAME: string;
export declare const AUTH_COOKIE_MAX_AGE_SECONDS: number;

export interface AuthTokenAdapter {
  getItem?: (key: string) => string | null;
  setItem?: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
  readCookie?: () => string;
  writeCookie?: (value: string, maxAgeSeconds: number) => void;
}

export interface AuthTokenStorage {
  getAuthToken: () => string | null;
  syncAuthCookie: (token: string | null | undefined) => void;
  setAuthToken: (token: string | null | undefined) => void;
  removeAuthToken: () => void;
}

export function createAuthTokenStorage(adapter?: AuthTokenAdapter): AuthTokenStorage;
export function getAuthToken(): string | null;
export function getAuthTokenVersion(): number;
export function syncAuthCookie(token: string | null | undefined): void;
export function setAuthToken(token: string | null | undefined): void;
export function removeAuthToken(): void;
export function isTokenExpired(token: string | null | undefined): boolean;
export function extractTokenFromCookieHeader(cookieHeader: string | null | undefined): string | null;
