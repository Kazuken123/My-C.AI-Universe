export interface CharacterCategoryTab {
  label: string;
  slug: string | null;
  href: string;
}

export const CHARACTER_CATEGORY_TABS: readonly CharacterCategoryTab[] = [
  { label: 'All Canon', slug: null, href: '/' },
  { label: 'Anime', slug: 'anime', href: '/?category=anime' },
  { label: 'Roleplay', slug: 'roleplay', href: '/?category=roleplay' },
  { label: 'Fantasy', slug: 'fantasy', href: '/?category=fantasy' },
  { label: 'Action', slug: 'action', href: '/?category=action' },
  { label: 'Slice of Life', slug: 'slice-of-life', href: '/?category=slice-of-life' },
  { label: 'Mystery', slug: 'mystery', href: '/?category=mystery' },
  { label: 'Mentor', slug: 'mentor', href: '/?category=mentor' },
  { label: 'Original', slug: 'original', href: '/?category=original' },
] as const;

export function resolveCharacterCategory(param?: string | null): string {
  const normalized = String(param ?? '').trim().toLowerCase();
  if (!normalized) return 'All Canon';
  if (normalized === 'helper') return 'Mentor';
  const matched = CHARACTER_CATEGORY_TABS.find(
    (tab) => tab.slug === normalized || tab.label.toLowerCase() === normalized
  );
  return matched ? matched.label : 'All Canon';
}

export type PublicStoryOriginFilter = 'all' | 'wiki' | 'original';

export interface StoryOriginTab {
  id: PublicStoryOriginFilter;
  label: string;
  href: string;
}

export const STORY_ORIGIN_TABS: readonly StoryOriginTab[] = [
  { id: 'all', label: 'All Worlds', href: '/stories' },
  { id: 'wiki', label: 'Wiki Universes', href: '/stories?origin=wiki' },
  { id: 'original', label: 'Original Worlds', href: '/stories?origin=original' },
] as const;

export function resolveStoryOriginFilter(param?: string | null): PublicStoryOriginFilter {
  const normalized = String(param ?? '').trim().toLowerCase();
  if (normalized === 'wiki' || normalized === 'original') {
    return normalized;
  }
  return 'all';
}
