export declare const TOKEN_STORAGE_KEY: string;
export declare const TOKEN_COOKIE_NAME: string;
export declare const AUTH_COOKIE_MAX_AGE_SECONDS: number;

export function getAuthToken(): string | null;
export function syncAuthCookie(token: string | null | undefined): void;
export function setAuthToken(token: string | null | undefined): void;
export function removeAuthToken(): void;
export function isTokenExpired(token: string | null | undefined): boolean;
export function extractTokenFromCookieHeader(cookieHeader: string | null | undefined): string | null;
