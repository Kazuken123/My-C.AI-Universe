export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 50;
export const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]+$/;

/**
 * Normalize a raw username input by trimming whitespace and lowercasing.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeUsername(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

/**
 * Validate a username against the canonical 3-50 char rule allowing
 * letters, numbers, underscores, dashes, and dots.
 *
 * @param {unknown} raw
 * @returns {{ valid: true, username: string } | { valid: false, username: string, reason: 'required' | 'length' | 'chars', message: string }}
 */
export function validateUsername(raw) {
  const username = normalizeUsername(raw);
  if (!username) {
    return {
      valid: false,
      username,
      reason: 'required',
      message: 'Username is required'
    };
  }
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return {
      valid: false,
      username,
      reason: 'length',
      message: `Username must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters`
    };
  }
  if (!USERNAME_PATTERN.test(username)) {
    return {
      valid: false,
      username,
      reason: 'chars',
      message: 'Username may only contain letters, numbers, underscores, dashes, and dots'
    };
  }
  return { valid: true, username };
}

/**
 * Boolean convenience check for canonical username validity.
 * @param {unknown} raw
 * @returns {boolean}
 */
export function isValidUsername(raw) {
  return validateUsername(raw).valid;
}
