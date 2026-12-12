const SAFE_IMAGE_URL_RE = /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i;

/**
 * Sanitize post-auth return URLs to prevent open redirects.
 * Only relative in-app paths starting with a single `/` are permitted.
 */
export function sanitizeReturnUrl(raw?: string | null): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  return trimmed;
}

/**
 * Validate avatar/image URLs, allowing http(s), single-slash relative paths,
 * and base64-encoded raster image data URIs while rejecting SVG/script URIs and protocol-relative URLs.
 */
export function isSafeImageUrl(val?: string | null): boolean {
  if (!val) return false;
  return SAFE_IMAGE_URL_RE.test(val.trim());
}
