/**
 * Utilities for character formatting, avatars, and catalog layout
 */

export function formatCount(num?: number | string | null): string {
  const n = Number(num) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'm';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

const SAFE_DATA_IMAGE_URL_PATTERN =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i;

export type AvatarKind = 'character' | 'story' | 'persona';

// Default marks are rendered locally. Only the palette index is derived from
// the supplied label; neither the label nor a remote request leaves the page.
const AVATAR_PALETTES = [
  ['#182b3b', '#d9ba83'], ['#26362f', '#b9d1bd'],
  ['#34302c', '#e0c3a2'], ['#253548', '#b0c9dd'],
  ['#2c343c', '#e6ded0'], ['#343027', '#dfb66f'],
] as const;
const AVATAR_MARKS: Record<AvatarKind, string> = {
  character: '<circle cx="48" cy="36" r="13"/><path d="M25 72c0-14 10-22 23-22s23 8 23 22"/>',
  story: '<path d="M22 29h17c5 0 9 4 9 8 0-4 4-8 9-8h17v40H57c-5 0-9 3-9 7-1-4-4-7-9-7H22zM48 37v39"/>',
  persona: '<rect x="24" y="26" width="48" height="46" rx="7"/><circle cx="39" cy="43" r="6"/><path d="M30 58c0-7 4-10 9-10s9 3 9 10M54 42h10M54 51h10M54 60h10"/>',
};

export function localAvatarFallback(name = 'Character', kind: AvatarKind = 'character'): string {
  let hash = 2166136261;
  for (const character of name.trim().normalize('NFKC').slice(0, 256)) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  const [background, foreground] = AVATAR_PALETTES[(hash >>> 0) % AVATAR_PALETTES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="${background}"/><g fill="none" stroke="${foreground}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${AVATAR_MARKS[kind]}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Avoid a repeated error loop if a browser rejects the generated image.
export function applyAvatarFallback(image: HTMLImageElement, name: string, kind: AvatarKind = 'character'): void {
  const fallback = localAvatarFallback(name, kind);
  if (image.getAttribute('src') !== fallback) image.src = fallback;
}

export function resolveAvatarUrl(avatar?: string | null, name = 'Character', kind: AvatarKind = 'character'): string {
  const fallback = localAvatarFallback(name, kind);
  if (!avatar || !avatar.trim()) {
    return fallback;
  }
  const clean = avatar.trim();
  if (SAFE_DATA_IMAGE_URL_PATTERN.test(clean)) {
    return clean;
  }
  if (clean.startsWith('/') && !clean.startsWith('//')) {
    try {
      const parsed = new URL(clean, 'https://avatar.invalid');
      if (parsed.origin !== 'https://avatar.invalid') {
        return fallback;
      }
      if (parsed.pathname.startsWith('/assets/avatars/')) {
        parsed.searchParams.set('v', '5');
      }
      const query = Array.from(parsed.searchParams.entries())
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join('&');
      return query ? `${parsed.pathname}?${query}` : parsed.pathname;
    } catch {
      return fallback;
    }
  }
  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

/** Story artwork historically preserves its exact local query and fragment. */
export function resolveStoryArtworkUrl(avatar?: string | null, name = 'Story', kind: AvatarKind = 'story'): string {
  const fallback = localAvatarFallback(name, kind);
  const clean = String(avatar || '').trim();
  if (SAFE_DATA_IMAGE_URL_PATTERN.test(clean)) return clean;
  if (clean.startsWith('/') && !clean.startsWith('//')) {
    try {
      if (new URL(clean, 'https://avatar.invalid').origin === 'https://avatar.invalid') return clean;
    } catch { /* invalid local artwork */ }
  }
  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return clean;
    } catch { /* invalid remote artwork */ }
  }
  return fallback;
}

export const CHARACTER_CATEGORIES = [
  'All',
  'Roleplay',
  'Anime',
  'Original',
  'Sci-Fi',
  'Fantasy',
  'Gaming',
  'Philosophy',
  'Assistant',
] as const;

export type CharacterCategoryType = typeof CHARACTER_CATEGORIES[number];

export { RELATIONSHIP_PRESETS as RELATIONSHIP_STAGE_PRESETS } from '../../shared/domain/relationship-contract.js';

export const PRESET_AVATAR_SEEDS = [
  'CyberKnight',
  'AriaStar',
  'ShadowOperative',
  'EchoSorceress',
  'AtlasTitan',
  'PixelRenegade',
  'NexusSage',
  'ValkyrieVow',
] as const;
