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

export function resolveAvatarUrl(avatar?: string | null, name = 'Character'): string {
  const fallback = `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(name.trim() || 'Hero')}`;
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
