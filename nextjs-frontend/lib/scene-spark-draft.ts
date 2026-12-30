export const SCENE_SPARK_FROM = 'scene-spark' as const;

export const SCENE_SPARK_MIN_LENGTH = 1;
export const SCENE_SPARK_MAX_LENGTH = 1000;
export const CHARACTER_GREETING_MAX_LENGTH = 3000;

export const CHARACTER_CREATE_DEFAULTS = {
  name: '',
  tagline: '',
  categories: 'Roleplay, Anime',
  greeting: '',
  avatar: '',
  personality: '',
  appearance: '',
  abilities: '',
  background: '',
  speakingStyle: '',
  exampleDialogues: '',
  initialMemory: '',
  initialAffinity: 0,
  initialRelationshipStage: 'Stranger / Neutral',
  relationshipDynamic: '',
  wikiUrl: '',
  voiceId: '',
  voiceName: '',
  aiConcept: '',
  wikiInput: '',
} as const;

export interface CharacterCreateDraftSnapshot {
  name: string;
  tagline: string;
  categories: string;
  greeting: string;
  avatar: string;
  expressions: Record<string, string | undefined>;
  personality: string;
  appearance: string;
  abilities: string;
  background: string;
  speakingStyle: string;
  exampleDialogues: string;
  initialMemory: string;
  initialAffinity: number;
  initialRelationshipStage: string;
  relationshipDynamic: string;
  wikiUrl: string;
  voiceId: string;
  voiceName: string;
  aiConcept: string;
  wikiInput: string;
}

export type StudioRouteMode = 'pending' | 'create' | 'edit';

export interface ResolvedStudioQuery {
  mode: StudioRouteMode;
  editId: string | null;
  hasEditParam: boolean;
  sceneSparkRequested: boolean;
  queryKey: string;
}

export type SceneSparkValidationResult =
  | { ok: true; value: string; length: number }
  | {
      ok: false;
      code: 'empty' | 'control-chars' | 'malformed-surrogate' | 'too-long';
      message: string;
      length?: number;
      maxLength?: number;
    };

const DISALLOWED_CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

export function hasMalformedSurrogates(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function validateSceneSparkSeed(raw: string): SceneSparkValidationResult {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'empty',
      message: 'Write or pick an opening scene before applying it to the greeting.',
    };
  }

  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (DISALLOWED_CONTROL_CHAR_RE.test(normalized)) {
    return {
      ok: false,
      code: 'control-chars',
      message: 'Opening scene contains unsupported control characters. Remove them before applying.',
    };
  }

  if (hasMalformedSurrogates(normalized)) {
    return {
      ok: false,
      code: 'malformed-surrogate',
      message: 'Opening scene contains malformed Unicode characters and cannot be applied.',
    };
  }

  const trimmed = normalized.trim();
  if (trimmed.length < SCENE_SPARK_MIN_LENGTH) {
    return {
      ok: false,
      code: 'empty',
      message: 'Write or pick an opening scene before applying it to the greeting.',
    };
  }

  if (trimmed.length > SCENE_SPARK_MAX_LENGTH) {
    return {
      ok: false,
      code: 'too-long',
      length: trimmed.length,
      maxLength: SCENE_SPARK_MAX_LENGTH,
      message: `Opening scene must be 1,000 characters or fewer (currently ${trimmed.length.toLocaleString('en-US')}). Shorten it before applying.`,
    };
  }

  return {
    ok: true,
    value: trimmed,
    length: trimmed.length,
  };
}

export function isCreateDraftDirty(draft: CharacterCreateDraftSnapshot): boolean {
  if (draft.name !== CHARACTER_CREATE_DEFAULTS.name) return true;
  if (draft.tagline !== CHARACTER_CREATE_DEFAULTS.tagline) return true;
  if (draft.categories !== CHARACTER_CREATE_DEFAULTS.categories) return true;
  if (draft.greeting !== CHARACTER_CREATE_DEFAULTS.greeting) return true;
  if (draft.avatar !== CHARACTER_CREATE_DEFAULTS.avatar) return true;
  if (draft.expressions && Object.values(draft.expressions).some((val) => Boolean(val))) return true;
  if (draft.personality !== CHARACTER_CREATE_DEFAULTS.personality) return true;
  if (draft.appearance !== CHARACTER_CREATE_DEFAULTS.appearance) return true;
  if (draft.abilities !== CHARACTER_CREATE_DEFAULTS.abilities) return true;
  if (draft.background !== CHARACTER_CREATE_DEFAULTS.background) return true;
  if (draft.speakingStyle !== CHARACTER_CREATE_DEFAULTS.speakingStyle) return true;
  if (draft.exampleDialogues !== CHARACTER_CREATE_DEFAULTS.exampleDialogues) return true;
  if (draft.initialMemory !== CHARACTER_CREATE_DEFAULTS.initialMemory) return true;
  if (draft.initialAffinity !== CHARACTER_CREATE_DEFAULTS.initialAffinity) return true;
  if (draft.initialRelationshipStage !== CHARACTER_CREATE_DEFAULTS.initialRelationshipStage) return true;
  if (draft.relationshipDynamic !== CHARACTER_CREATE_DEFAULTS.relationshipDynamic) return true;
  if (draft.wikiUrl !== CHARACTER_CREATE_DEFAULTS.wikiUrl) return true;
  if (draft.voiceId !== CHARACTER_CREATE_DEFAULTS.voiceId) return true;
  if (draft.voiceName !== CHARACTER_CREATE_DEFAULTS.voiceName) return true;
  if (draft.aiConcept !== CHARACTER_CREATE_DEFAULTS.aiConcept) return true;
  if (draft.wikiInput !== CHARACTER_CREATE_DEFAULTS.wikiInput) return true;
  return false;
}

export function resolveStudioQuery(
  input: URLSearchParams | { getAll(name: string): string[]; has(name: string): boolean; toString(): string } | string | null | undefined
): ResolvedStudioQuery {
  if (input === null || input === undefined) {
    return {
      mode: 'pending',
      editId: null,
      hasEditParam: false,
      sceneSparkRequested: false,
      queryKey: 'pending',
    };
  }

  const params = typeof input === 'string' ? new URLSearchParams(input) : input;
  const editValues = params.getAll('edit');
  const hasEditParam = params.has('edit') || editValues.length > 0;
  const trimmedSingleEdit = editValues.length === 1 ? editValues[0].trim() : '';
  const editId = trimmedSingleEdit ? trimmedSingleEdit : null;

  const fromValues = params.getAll('from');
  const sceneSparkRequested =
    !hasEditParam &&
    fromValues.length === 1 &&
    fromValues[0] === SCENE_SPARK_FROM;

  return {
    mode: hasEditParam ? 'edit' : 'create',
    editId,
    hasEditParam,
    sceneSparkRequested,
    queryKey: params.toString(),
  };
}

export function isCanonicalCreatePathname(pathname: string): boolean {
  const clean = String(pathname || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
  return (
    clean === '/create' ||
    clean === '/create.html' ||
    clean === '/characters/create' ||
    clean === '/characters/create.html'
  );
}

export interface LiveStudioRoute {
  isCanonicalRoute: boolean;
  pathname: string;
  query: ResolvedStudioQuery;
}

export type StudioSubmitRouteCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'route-exited' | 'invalid-edit-param' | 'route-mismatch' | 'edit-not-loaded' | 'stale-edit-loaded';
      message: string;
      nextQuery: ResolvedStudioQuery | null;
    };

export function resolveLiveStudioRoute(
  loc?: { href?: string; pathname?: string; search?: string } | null
): LiveStudioRoute | null {
  if (!loc || typeof loc.pathname !== 'string' || typeof loc.search !== 'string') {
    return null;
  }
  return {
    isCanonicalRoute: isCanonicalCreatePathname(loc.pathname),
    pathname: loc.pathname,
    query: resolveStudioQuery(loc.search),
  };
}

export function doesLiveRouteMatchStudioDraft(
  liveRoute: LiveStudioRoute | null,
  syncedQuery: ResolvedStudioQuery,
  loadedEditId: string | null
): StudioSubmitRouteCheck {
  if (!liveRoute) {
    return { ok: true };
  }
  if (!liveRoute.isCanonicalRoute) {
    return {
      ok: false,
      reason: 'route-exited',
      message: 'This character editor is no longer the active page. Return to Character Studio before saving.',
      nextQuery: null,
    };
  }
  if (liveRoute.query.hasEditParam && !liveRoute.query.editId) {
    return {
      ok: false,
      reason: 'invalid-edit-param',
      message: 'Invalid edit target in URL. Open a valid character or start a new character draft.',
      nextQuery: liveRoute.query,
    };
  }
  if (
    liveRoute.query.mode !== syncedQuery.mode ||
    liveRoute.query.editId !== syncedQuery.editId ||
    liveRoute.query.hasEditParam !== syncedQuery.hasEditParam
  ) {
    return {
      ok: false,
      reason: 'route-mismatch',
      message: 'The studio route changed before saving. Review the active draft before saving again.',
      nextQuery: liveRoute.query,
    };
  }
  if (liveRoute.query.mode === 'edit' && loadedEditId !== liveRoute.query.editId) {
    return {
      ok: false,
      reason: 'edit-not-loaded',
      message: 'Character data is not loaded for this target yet.',
      nextQuery: liveRoute.query,
    };
  }
  if (liveRoute.query.mode === 'create' && loadedEditId !== null) {
    return {
      ok: false,
      reason: 'stale-edit-loaded',
      message: 'The studio draft is still resetting to create mode. Review your draft and try again.',
      nextQuery: liveRoute.query,
    };
  }
  return { ok: true };
}

export function isLiveCreateSceneSparkRoute(
  loc?: { href?: string; pathname?: string; search?: string } | null
): boolean {
  const liveRoute = resolveLiveStudioRoute(loc);
  if (liveRoute) {
    return liveRoute.isCanonicalRoute &&
      liveRoute.query.mode === 'create' &&
      liveRoute.query.sceneSparkRequested &&
      !liveRoute.query.hasEditParam;
  }
  if (!loc || typeof loc.href !== 'string') return false;
  try {
    const parsed = new URL(loc.href, 'http://localhost');
    if (!isCanonicalCreatePathname(parsed.pathname)) return false;
    const resolved = resolveStudioQuery(parsed.search);
    return resolved.mode === 'create' && resolved.sceneSparkRequested && !resolved.hasEditParam;
  } catch {
    return false;
  }
}
