import {
  sanitizeReturnUrl as sharedSanitizeReturnUrl,
  isSafeImageSrc as sharedIsSafeImageSrc,
} from '../../shared/domain/ui-helpers.js';

/**
 * Sanitize post-auth return URLs to prevent open redirects.
 * Only relative in-app paths starting with a single `/` are permitted.
 */
export function sanitizeReturnUrl(raw?: string | null): string {
  return sharedSanitizeReturnUrl(raw ?? undefined);
}

/**
 * Validate avatar/image URLs, allowing http(s), single-slash relative paths,
 * and base64-encoded raster image data URIs while rejecting SVG/script URIs and protocol-relative URLs.
 */
export function isSafeImageUrl(val?: string | null): boolean {
  return sharedIsSafeImageSrc(val ?? undefined);
}
