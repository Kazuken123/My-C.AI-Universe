export const USERNAME_MIN_LENGTH: 3;
export const USERNAME_MAX_LENGTH: 50;
export const USERNAME_PATTERN: RegExp;

export type UsernameValidationResult =
  | { valid: true; username: string }
  | { valid: false; username: string; reason: 'required' | 'length' | 'chars'; message: string };

export function normalizeUsername(raw: unknown): string;
export function validateUsername(raw: unknown): UsernameValidationResult;
export function isValidUsername(raw: unknown): boolean;
