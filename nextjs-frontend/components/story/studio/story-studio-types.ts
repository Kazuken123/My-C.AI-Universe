import type {
  CanonOverride,
  StartingHook,
  Story,
  StoryArc,
  StoryCastMember,
  StoryEventSeed,
  StoryLorebookEntry,
} from '@/types/story';
import { makeStudioId } from '../story-studio-editors';

export const MAX_WIKI_CAST = 15;
export const MAX_WIKI_ARCS = 10;

export const WIKI_EXAMPLES = [
  { label: 'Oshi no Ko (Fandom)', url: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko' },
  { label: 'Jujutsu Kaisen (Fandom)', url: 'https://jujutsu-kaisen.fandom.com/wiki/Jujutsu_Kaisen_Wiki' },
  { label: 'Attack on Titan (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Attack_on_Titan' },
];

export type StudioStage = 'landing' | 'wiki-discover' | 'wiki-compile' | 'wiki-alter' | 'original-wizard';

export interface StoryDraftState {
  id: string | null;
  originType: 'wiki' | 'original';
  title: string;
  tagline: string;
  coverImage: string;
  wikiSourceUrl: string;
  genreTags: string[];
  worldPremise: string;
  worldRules: string;
  toneStyle: string;
  arcs: StoryArc[];
  eventDeck: StoryEventSeed[];
  canonOverrides: CanonOverride[];
  startingHooks: StartingHook[];
  visibility: 'public' | 'draft';
  creator: string;
  cast: StoryCastMember[];
  lorebooks: StoryLorebookEntry[];
}

export function createEmptyDraft(originType: 'wiki' | 'original', creator = '@you'): StoryDraftState {
  return {
    id: null,
    originType,
    title: '',
    tagline: '',
    coverImage: '',
    wikiSourceUrl: '',
    genreTags: [],
    worldPremise: '',
    worldRules: '',
    toneStyle: 'Cinematic ensemble drama',
    arcs: [],
    eventDeck: [],
    canonOverrides: [],
    startingHooks:
      originType === 'original'
        ? [{ id: makeStudioId('hook'), title: 'Opening Scene', summary: '', openingScene: '', activeCastNames: [] }]
        : [],
    visibility: 'public',
    creator,
    cast: [],
    lorebooks: [],
  };
}

export function normalizeDraft(
  raw: Partial<Story> | Record<string, any>,
  originFallback: 'wiki' | 'original',
  creatorFallback: string
): StoryDraftState {
  const src = raw && typeof raw === 'object' ? raw : {};
  const originType: 'wiki' | 'original' =
    src.originType === 'original' ? 'original' : src.originType === 'wiki' ? 'wiki' : originFallback;

  const arcs: StoryArc[] = Array.isArray(src.arcs)
    ? src.arcs.map((arc: any, idx: number) => ({
        id: arc?.id || makeStudioId(`arc_${idx}`),
        title: String(arc?.title || `Arc ${idx + 1}`),
        summary: String(arc?.summary || ''),
        startingScene: String(arc?.startingScene || ''),
        canonMilestones: Array.isArray(arc?.canonMilestones)
          ? arc.canonMilestones.map((m: any) => String(m || '')).filter(Boolean)
          : [],
        activeCastNames: Array.isArray(arc?.activeCastNames)
          ? arc.activeCastNames.map((n: any) => String(n || '')).filter(Boolean)
          : [],
      }))
    : [];

  const cast: StoryCastMember[] = Array.isArray(src.cast)
    ? src.cast.map((m: any, idx: number) => ({
        id: m?.id || makeStudioId(`cast_${idx}`),
        storyId: m?.storyId || src.id || '',
        sourceCharacterId: m?.sourceCharacterId || null,
        name: String(m?.name || ''),
        roleTier: ['lead', 'supporting', 'antagonist', 'minor'].includes(m?.roleTier) ? m.roleTier : 'supporting',
        avatar: String(m?.avatar || ''),
        appearance: String(m?.appearance || ''),
        personality: String(m?.personality || ''),
        motivation: String(m?.motivation || ''),
        frictionTrigger: String(m?.frictionTrigger || ''),
        speechStyle: String(m?.speechStyle || ''),
        canonArcIntro: String(m?.canonArcIntro || ''),
        keywords: Array.isArray(m?.keywords) ? m.keywords.map(String) : [],
        isPlayableCanon: m?.isPlayableCanon !== false,
        wikiUrl: String(m?.wikiUrl || ''),
        sortOrder: Number.isFinite(Number(m?.sortOrder)) ? Number(m.sortOrder) : idx,
      }))
    : [];

  const lorebooks: StoryLorebookEntry[] = Array.isArray(src.lorebooks)
    ? src.lorebooks.map((l: any, idx: number) => ({
        id: l?.id || makeStudioId(`lore_${idx}`),
        storyId: l?.storyId || src.id || '',
        title: String(l?.title || ''),
        category: ['location', 'faction', 'rule', 'event', 'arc', 'item'].includes(l?.category) ? l.category : 'location',
        keywords: Array.isArray(l?.keywords) ? l.keywords.map(String) : [],
        content: String(l?.content || '').slice(0, 800),
        priority: Math.min(10, Math.max(1, Number(l?.priority) || 5)),
        cooldownTurns: Math.max(0, Number(l?.cooldownTurns ?? 2)),
        arcScope: String(l?.arcScope || ''),
      }))
    : [];

  const canonOverrides: CanonOverride[] = Array.isArray(src.canonOverrides)
    ? src.canonOverrides.map((ov: any, idx: number) => ({
        id: ov?.id || makeStudioId(`ov_${idx}`),
        type: ['delete_event', 'alter_event', 'add_fact', 'alter_relationship'].includes(ov?.type) ? ov.type : 'add_fact',
        target: String(ov?.target || ''),
        replacement: String(ov?.replacement || ''),
        note: String(ov?.note || ''),
      }))
    : [];

  const eventDeck: StoryEventSeed[] = Array.isArray(src.eventDeck)
    ? src.eventDeck.map((ev: any, idx: number) => ({
        id: ev?.id || makeStudioId(`evt_${idx}`),
        title: String(ev?.title || ''),
        description: String(ev?.description || ''),
        triggerHint: String(ev?.triggerHint || ''),
        weight: Number(ev?.weight) || 1,
      }))
    : [];

  const startingHooks: StartingHook[] =
    Array.isArray(src.startingHooks) && src.startingHooks.length
      ? src.startingHooks.map((h: any, idx: number) => ({
          id: h?.id || makeStudioId(`hook_${idx}`),
          title: String(h?.title || `Opening Hook ${idx + 1}`),
          summary: String(h?.summary || ''),
          openingScene: String(h?.openingScene || ''),
          activeCastNames: Array.isArray(h?.activeCastNames)
            ? h.activeCastNames.map((n: any) => String(n || '')).filter(Boolean)
            : [],
        }))
      : originType === 'original'
        ? [{ id: makeStudioId('hook'), title: 'Opening Scene', summary: '', openingScene: '', activeCastNames: [] }]
        : [];

  return {
    id: src.id || null,
    originType,
    title: String(src.title || ''),
    tagline: String(src.tagline || ''),
    coverImage: String(src.coverImage || ''),
    wikiSourceUrl: String(src.wikiSourceUrl || ''),
    genreTags: Array.isArray(src.genreTags) ? src.genreTags.map(String).filter(Boolean) : [],
    worldPremise: String(src.worldPremise || ''),
    worldRules: String(src.worldRules || ''),
    toneStyle: String(src.toneStyle || 'Cinematic ensemble drama'),
    arcs,
    eventDeck,
    canonOverrides,
    startingHooks,
    visibility: src.visibility === 'draft' ? 'draft' : 'public',
    creator: String(src.creator || creatorFallback),
    cast,
    lorebooks,
  };
}
