const SAFE_IMAGE_URL_REGEX = /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$)/i;

/**
 * Validate whether an avatar, cover, or expression image reference is safe
 * against XSS, SVG injection, and protocol smuggling.
 * Allows short glyphs/emojis (<= 8 chars without dangerous markup/protocol symbols),
 * http(s) URLs, single-leading-slash relative paths, and raster base64 data URLs.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSafeImageRef(value) {
  if (!value || typeof value !== 'string') return false;
  const str = value.trim();
  if (!str) return false;
  // Allow short glyphs / emojis (<= 8 chars) that contain no dangerous script/markup symbols
  if (str.length <= 8 && !/[<>"'/\\&;:]/.test(str)) {
    return true;
  }
  // Allow safe http/https URLs, relative paths starting with single /, or safe raster data URLs
  return SAFE_IMAGE_URL_REGEX.test(str);
}
