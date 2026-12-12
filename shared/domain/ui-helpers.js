const RETURN_URL_ORIGIN = 'https://app.invalid';
const UNSAFE_RETURN_URL_CHARS = /[\u0000-\u001F\u007F\\]/;

/**
 * Pure return-URL sanitizer (rejects open redirects, control characters, and backslashes).
 * @param {string} [raw]
 * @returns {string}
 */
export function sanitizeReturnUrl(raw) {
  if (!raw || typeof raw !== 'string') return '/';
  if (UNSAFE_RETURN_URL_CHARS.test(raw)) return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/';
  try {
    const parsed = new globalThis.URL(trimmed, RETURN_URL_ORIGIN);
    if (
      parsed.origin !== RETURN_URL_ORIGIN ||
      !parsed.pathname.startsWith('/') ||
      parsed.pathname.startsWith('//')
    ) {
      return '/';
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

/**
 * Validates that an avatar/image URL uses an allowed relative, http(s), or data image URI.
 * @param {string} [val]
 * @returns {boolean}
 */
export function isSafeImageSrc(val) {
  if (!val || typeof val !== 'string') return false;
  return /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val.trim());
}

/**
 * Formats an ISO timestamp or Date into a concise human-readable relative string.
 * @param {string|Date|number|null|undefined} dateInput
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatRelativeTime(dateInput, nowMs = Date.now()) {
  if (!dateInput) return 'just now';
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(dateInput).getTime()) / 1000));
  if (diffSec < 60) return 'less than a minute ago';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `about ${diffMin} minute${diffMin === 1 ? '' : 's'} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `about ${diffHr} hour${diffHr === 1 ? '' : 's'} ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `about ${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `about ${diffMonth} month${diffMonth === 1 ? '' : 's'} ago`;
  const diffYear = Math.floor(diffDay / 365);
  return `about ${diffYear} year${diffYear === 1 ? '' : 's'} ago`;
}
