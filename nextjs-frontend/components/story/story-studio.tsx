'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type {
  CanonOverride,
  StartingHook,
  Story,
  StoryArc,
  StoryCastMember,
  StoryEventSeed,
  StoryLorebookEntry,
  WikiDiscoverResponse,
} from '@/types/story';
import { api } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import {
  CastRosterEditor,
  ImportCharactersModal,
  LorebookEditorList,
  makeStudioId,
  safeStoryImgSrc,
} from './story-studio-editors';

const MAX_WIKI_CAST = 15;
const MAX_WIKI_ARCS = 10;

const WIKI_EXAMPLES = [
  { label: 'Oshi no Ko (Fandom)', url: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko' },
  { label: 'Jujutsu Kaisen (Fandom)', url: 'https://jujutsu-kaisen.fandom.com/wiki/Jujutsu_Kaisen_Wiki' },
  { label: 'Attack on Titan (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Attack_on_Titan' },
];

type StudioStage = 'landing' | 'wiki-discover' | 'wiki-compile' | 'wiki-alter' | 'original-wizard';

interface StoryDraftState {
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

function createEmptyDraft(originType: 'wiki' | 'original', creator = '@you'): StoryDraftState {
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

function normalizeDraft(raw: Partial<Story> | Record<string, any>, originFallback: 'wiki' | 'original', creatorFallback: string): StoryDraftState {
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

export function StoryStudio() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuth();

  const editId = searchParams.get('id');
  const queryMode = searchParams.get('mode');

  const [stage, setStage] = useState<StudioStage>(() => {
    if (queryMode === 'wiki') return 'wiki-discover';
    if (queryMode === 'original') return 'original-wizard';
    return 'landing';
  });
  const [editStoryId, setEditStoryId] = useState<string | null>(editId);
  const [draft, setDraft] = useState<StoryDraftState>(() =>
    createEmptyDraft(queryMode === 'original' ? 'original' : 'wiki', '@you')
  );
  const [originalStep, setOriginalStep] = useState(0);
  const [maxUnlockedStep, setMaxUnlockedStep] = useState(0);

  const [wikiUrl, setWikiUrl] = useState('');
  const [discovery, setDiscovery] = useState<WikiDiscoverResponse | null>(null);
  const [selectedCastTitles, setSelectedCastTitles] = useState<Set<string>>(new Set());
  const [selectedArcTitles, setSelectedArcTitles] = useState<Set<string>>(new Set());
  const [selectedLoreTitles, setSelectedLoreTitles] = useState<Set<string>>(new Set());
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState('');

  const [compileProgress, setCompileProgress] = useState<{
    step: string;
    completed: number;
    total: number;
    logs: string[];
    error: string;
  }>({ step: 'idle', completed: 0, total: 1, logs: [], error: '' });
  const compileAbortRef = useRef<AbortController | null>(null);

  const [milestoneInputs, setMilestoneInputs] = useState<Record<number, string>>({});
  const [isRippleSyncing, setIsRippleSyncing] = useState(false);
  const [assistingStep, setAssistingStep] = useState<'premise' | 'cast' | 'lore' | 'opening' | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loadingStory, setLoadingStory] = useState(Boolean(editId));
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    if (user?.username) {
      setDraft((prev) => ({ ...prev, creator: `@${user.username}` }));
    }
  }, [user]);

  useEffect(() => {
    if (!editId || authLoading || !user) return;
    let active = true;
    setLoadingStory(true);
    api
      .getStory(editId)
      .then((res) => {
        if (!active || !res?.story) return;
        const loaded = normalizeDraft(res.story, res.story.originType || 'wiki', `@${user.username}`);
        setEditStoryId(res.story.id);
        setDraft(loaded);
        if (loaded.originType === 'wiki') {
          setStage('wiki-alter');
        } else {
          setStage('original-wizard');
          setOriginalStep(0);
          setMaxUnlockedStep(3);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setBannerMsg({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Could not load story for editing.',
          });
        }
      })
      .finally(() => {
        if (active) setLoadingStory(false);
      });
    return () => {
      active = false;
    };
  }, [editId, authLoading, user]);

  useEffect(() => {
    return () => {
      compileAbortRef.current?.abort();
    };
  }, []);

  if (authLoading || loadingStory) {
    return (
      <div className="content-container story-studio-page atlas-workspace">
        <div className="double-bezel-shell">
          <div className="double-bezel-core studio-card">
            <p className="hint" role="status">Loading Story Studio...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    const ret = `/stories/create${queryMode ? `?mode=${encodeURIComponent(queryMode)}` : ''}`;
    return (
      <div className="content-container story-studio-page atlas-workspace">
        <div className="orbit-state">
          <h2>Sign in to build Story Worlds</h2>
          <p>Create Wiki Universe alternate realities or Original multi-character worlds tied to your account.</p>
          <Link href={`/auth?mode=signin&return=${encodeURIComponent(ret)}`} className="btn-island">
            <span>Sign In / Register</span>
            <span className="btn-island-icon" aria-hidden="true">↗</span>
          </Link>
        </div>
      </div>
    );
  }

  const handleDiscoverWiki = async () => {
    const cleanUrl = wikiUrl.trim();
    if (!cleanUrl) {
      setDiscoverError('Please paste a Wiki URL (Fandom, Wikipedia, wiki.gg, or Miraheze).');
      return;
    }
    setIsDiscovering(true);
    setDiscoverError('');
    try {
      const res = await api.discoverWikiUniverse(cleanUrl);
      setDiscovery(res);
      setWikiUrl(res.sourceUrl || cleanUrl);
      setSelectedCastTitles(new Set((res.castCandidates || []).slice(0, MAX_WIKI_CAST).map((c) => c.title)));
      setSelectedArcTitles(new Set((res.arcCandidates || []).slice(0, MAX_WIKI_ARCS).map((a) => a.title)));
      setSelectedLoreTitles(new Set((res.loreCandidates || []).slice(0, 12).map((l) => l.title)));
    } catch (err: unknown) {
      setDiscoverError(err instanceof Error ? err.message : 'Wiki discovery failed.');
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleCompileWiki = async () => {
    if (!discovery) return;
    const payload = {
      sourceUrl: discovery.sourceUrl || wikiUrl,
      siteOrigin: discovery.siteOrigin || '',
      title: discovery.title || '',
      fallbackSinglePage: Boolean(discovery.fallbackSinglePage),
      selectedCastTitles: Array.from(selectedCastTitles).slice(0, MAX_WIKI_CAST),
      selectedArcTitles: Array.from(selectedArcTitles).slice(0, MAX_WIKI_ARCS),
      selectedLoreTitles: Array.from(selectedLoreTitles),
    };

    setCompileProgress({
      step: 'connecting',
      completed: 0,
      total: Math.max(1, payload.selectedCastTitles.length + payload.selectedArcTitles.length + 2),
      logs: [`[init] Connecting to compile stream for ${payload.title || payload.sourceUrl}...`],
      error: '',
    });
    setStage('wiki-compile');

    compileAbortRef.current?.abort();
    const controller = new AbortController();
    compileAbortRef.current = controller;

    try {
      await api.compileWikiUniverseStream(
        payload,
        (evt) => {
          const step = evt?.step || 'compiling';
          const completed = Number(evt?.completed ?? 0);
          const total = Math.max(1, Number(evt?.total ?? 1));
          const msg = evt?.message ? `[${step}] ${evt.message}` : `[${step}] ${completed}/${total}`;
          setCompileProgress((prev) => ({
            ...prev,
            step,
            completed,
            total,
            logs: [...prev.logs, msg],
          }));
        },
        (doneEvt) => {
          const next = normalizeDraft(doneEvt?.draft || doneEvt, 'wiki', `@${user.username}`);
          if (!editStoryId) next.visibility = 'public';
          if (!next.wikiSourceUrl) next.wikiSourceUrl = payload.sourceUrl;
          if (!next.coverImage && discovery.coverImage) next.coverImage = discovery.coverImage;
          setDraft(next);
          setStage('wiki-alter');
          setBannerMsg({ kind: 'info', text: 'Universe compiled! Customize canon events and relationships below.' });
        },
        { abortController: controller }
      );
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') return;
      setCompileProgress((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : 'Compilation failed before completion.',
      }));
    }
  };

  const getMilestoneState = (milestoneText: string) => {
    const cleanTarget = String(milestoneText || '').trim();
    const idx = draft.canonOverrides.findIndex(
      (ov) => (ov.type === 'delete_event' || ov.type === 'alter_event') && String(ov.target || '').trim() === cleanTarget
    );
    if (idx === -1) return { state: 'keep' as const, index: -1, override: null };
    const ov = draft.canonOverrides[idx];
    return {
      state: ov.type === 'delete_event' ? ('delete' as const) : ('alter' as const),
      index: idx,
      override: ov,
    };
  };

  const setMilestoneAction = (milestoneText: string, action: 'keep' | 'alter' | 'delete', arcTitle: string) => {
    const cleanTarget = String(milestoneText || '').trim();
    setDraft((prev) => {
      const nextOverrides = [...prev.canonOverrides];
      const existingIdx = nextOverrides.findIndex(
        (ov) => (ov.type === 'delete_event' || ov.type === 'alter_event') && String(ov.target || '').trim() === cleanTarget
      );

      if (action === 'keep') {
        if (existingIdx !== -1) nextOverrides.splice(existingIdx, 1);
        return { ...prev, canonOverrides: nextOverrides };
      }

      const ovType: CanonOverride['type'] = action === 'delete' ? 'delete_event' : 'alter_event';
      const defaultReplacement =
        action === 'delete'
          ? `${cleanTarget} NEVER happened and was prevented — the affected character(s) survived safely.`
          : `Rewritten canon: instead of "${cleanTarget}", events took an alternate path.`;

      if (existingIdx !== -1) {
        nextOverrides[existingIdx] = {
          ...nextOverrides[existingIdx],
          type: ovType,
          replacement: nextOverrides[existingIdx].replacement || defaultReplacement,
          note: arcTitle,
        };
      } else {
        nextOverrides.push({
          id: makeStudioId('ov'),
          type: ovType,
          target: cleanTarget,
          replacement: defaultReplacement,
          note: arcTitle,
        });
      }
      return { ...prev, canonOverrides: nextOverrides };
    });
  };

  const handlePropagateRipple = async () => {
    if (isRippleSyncing || draft.canonOverrides.length === 0) return;
    setIsRippleSyncing(true);
    try {
      const res = await api.applyWikiCanonOverrides({
        draft: { ...draft, id: draft.id ?? undefined },
        canonOverrides: draft.canonOverrides,
      });
      if (res?.draft) {
        const preservedId = draft.id;
        const normalized = normalizeDraft(res.draft, 'wiki', draft.creator);
        if (preservedId) normalized.id = preservedId;
        setDraft(normalized);
      }
      setBannerMsg({
        kind: 'info',
        text: res?.summary || 'Ripple effects propagated across cast, arcs, and lorebooks.',
      });
    } catch (err: unknown) {
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to propagate ripple effects.',
      });
    } finally {
      setIsRippleSyncing(false);
    }
  };

  const handleOriginalAssist = async (step: 'premise' | 'cast' | 'lore' | 'opening') => {
    if (assistingStep) return;
    setAssistingStep(step);
    try {
      const res = await api.assistOriginalStory(step, {
        title: draft.title,
        tagline: draft.tagline,
        genreTags: draft.genreTags,
        worldPremise: draft.worldPremise,
        worldRules: draft.worldRules,
        toneStyle: draft.toneStyle,
        cast: draft.cast,
        lorebooks: draft.lorebooks,
        eventDeck: draft.eventDeck,
      });
      const sug = res?.suggestion || {};
      setDraft((prev) => {
        const next = { ...prev };
        if (step === 'premise') {
          const p = sug.premise && typeof sug.premise === 'object' ? sug.premise : sug;
          if (p.title && !next.title) next.title = String(p.title);
          if (p.tagline) next.tagline = String(p.tagline);
          if (p.worldPremise) next.worldPremise = String(p.worldPremise);
          if (p.worldRules) next.worldRules = String(p.worldRules);
          if (p.toneStyle) next.toneStyle = String(p.toneStyle);
          if (Array.isArray(p.genreTags) && p.genreTags.length) next.genreTags = p.genreTags.map(String);
        } else if (step === 'cast' && Array.isArray(sug.cast)) {
          const added = normalizeDraft({ cast: sug.cast }, 'original', next.creator).cast;
          next.cast = [...next.cast, ...added];
        } else if (step === 'lore') {
          if (Array.isArray(sug.lorebooks)) {
            const addedLore = normalizeDraft({ lorebooks: sug.lorebooks }, 'original', next.creator).lorebooks;
            next.lorebooks = [...next.lorebooks, ...addedLore];
          }
          if (Array.isArray(sug.eventDeck)) {
            const addedEvents = normalizeDraft({ eventDeck: sug.eventDeck }, 'original', next.creator).eventDeck;
            next.eventDeck = [...next.eventDeck, ...addedEvents];
          }
        } else if (step === 'opening' && Array.isArray(sug.startingHooks)) {
          next.startingHooks = normalizeDraft({ startingHooks: sug.startingHooks }, 'original', next.creator)
            .startingHooks.slice(0, 3);
        }
        return next;
      });
      setBannerMsg({ kind: 'info', text: 'AI Co-Author suggestions applied.' });
    } catch (err: unknown) {
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'AI Co-Author could not generate suggestions right now.',
      });
    } finally {
      setAssistingStep(null);
    }
  };

  const handleSaveStory = async (visibility: 'public' | 'draft') => {
    if (isSaving) return;
    if (!draft.title.trim()) {
      setBannerMsg({ kind: 'error', text: 'Please provide a Story Title before saving.' });
      return;
    }
    const unnamedCastIdx = draft.cast.findIndex((m) => !String(m.name || '').trim());
    if (unnamedCastIdx !== -1) {
      setBannerMsg({ kind: 'error', text: `Cast member #${unnamedCastIdx + 1} needs a name.` });
      return;
    }
    const untitledLoreIdx = draft.lorebooks.findIndex((l) => !String(l.title || '').trim());
    if (untitledLoreIdx !== -1) {
      setBannerMsg({ kind: 'error', text: `Lore entry #${untitledLoreIdx + 1} needs a title.` });
      return;
    }

    setIsSaving(true);
    setBannerMsg(null);
    try {
      const payload: Partial<Story> = {
        ...draft,
        id: draft.id ?? undefined,
        visibility,
        canonOverrides: draft.canonOverrides
          .map((ov) => ({
            ...ov,
            target: ov.target.trim(),
            replacement: ov.replacement.trim(),
            note: (ov.note || '').trim(),
          }))
          .filter((ov) => ov.target || ov.replacement),
        cast: draft.cast.map((m, idx) => ({ ...m, name: m.name.trim(), sortOrder: idx })),
        lorebooks: draft.lorebooks.map((l) => ({
          ...l,
          title: l.title.trim(),
          content: l.content.slice(0, 800),
        })),
      };
      const res = editStoryId
        ? await api.updateStory(editStoryId, payload)
        : await api.createStory(payload);
      const savedId = res?.story?.id;
      if (!savedId) throw new Error('Story could not be saved.');
      router.push(`/stories/${encodeURIComponent(savedId)}`);
    } catch (err: unknown) {
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save story.',
      });
      setIsSaving(false);
    }
  };

  const milestoneTargets = new Set<string>();
  draft.arcs.forEach((a) =>
    (a.canonMilestones || []).forEach((m) => milestoneTargets.add(String(m || '').trim()))
  );
  const customTruthOverrides = draft.canonOverrides
    .map((ov, idx) => ({ ov, idx }))
    .filter(({ ov }) => !(ov.type === 'delete_event' && milestoneTargets.has(String(ov.target || '').trim())));

  const safeCover = safeStoryImgSrc(draft.coverImage, '/favicon.svg');

  return (
    <div className="content-container story-studio-page atlas-workspace">
      {/* Studio Top Bar */}
      <div className="discover-topbar universe-searchbar" style={{ marginBottom: '1.25rem' }}>
        <div className="topbar-title-group">
          <span className="topbar-index">
            {editStoryId
              ? 'EDIT STORY WORLD'
              : stage === 'landing'
                ? 'STORY STUDIO'
                : draft.originType === 'wiki'
                  ? 'PATH 1 · WIKI UNIVERSE'
                  : 'PATH 2 · ORIGINAL STORY'}
          </span>
          <span className="topbar-heading">
            {editStoryId ? draft.title || 'Edit Story' : 'Create a Story World'}
          </span>
        </div>

        <div className="story-studio-header-actions">
          <Link href="/stories" className="btn-ghost btn-sm">
            <i className="ph-light ph-arrow-left" aria-hidden="true" />
            <span>Back to Stories</span>
          </Link>
          {!editStoryId && stage !== 'landing' && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setStage('landing')}>
              Switch Mode
            </button>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div
          className={`story-inline-alert ${bannerMsg.kind === 'info' ? 'story-inline-alert-info' : ''}`}
          role={bannerMsg.kind === 'error' ? 'alert' : 'status'}
          style={{ marginBottom: '1rem' }}
        >
          <span>{bannerMsg.text}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setBannerMsg(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Stage 0: Landing Split Chooser */}
      {stage === 'landing' && (
        <div className="story-origin-grid">
          <button
            type="button"
            className="story-origin-card"
            onClick={() => {
              setDraft((prev) => ({ ...createEmptyDraft('wiki', prev.creator) }));
              setStage('wiki-discover');
            }}
          >
            <div>
              <span className="story-origin-eyebrow">
                <i className="ph-light ph-globe-hemisphere-west" />
                <span>PATH 1 · WIKI UNIVERSE + CANON STUDIO</span>
              </span>
              <h2>Import &amp; Alter a Wiki Universe</h2>
              <p>
                Paste any Fandom, Wikipedia, wiki.gg, or Miraheze link. Select your cast &amp; arcs, then delete canon deaths, rewrite fates, or insert your own relationship truths.
              </p>
              <ul className="story-origin-points">
                <li><i className="ph-light ph-check-circle" /><span>2-stage wiki crawl with portrait roster curation</span></li>
                <li><i className="ph-light ph-check-circle" /><span>Delete/alter canon events &amp; AI Ripple Propagation</span></li>
                <li><i className="ph-light ph-check-circle" /><span>Pre-Play Arc picker, Canon/OC switch &amp; Butterfly meter</span></li>
              </ul>
            </div>
            <div className="story-origin-footer">
              <span>Start from Wiki Link</span>
              <i className="ph-light ph-arrow-right" />
            </div>
          </button>

          <button
            type="button"
            className="story-origin-card"
            onClick={() => {
              setDraft((prev) => ({ ...createEmptyDraft('original', prev.creator) }));
              setOriginalStep(0);
              setMaxUnlockedStep(0);
              setStage('original-wizard');
            }}
          >
            <div>
              <span className="story-origin-eyebrow">
                <i className="ph-light ph-sparkle" />
                <span>PATH 2 · 4-STEP ORIGINAL ARCHITECT</span>
              </span>
              <h2>Architect an Original Story World</h2>
              <p>
                Build an ensemble world from scratch with an AI Co-Author: define world laws, assemble NPC rosters or import existing characters, craft lorebooks, and author 1–3 opening hooks.
              </p>
              <ul className="story-origin-points">
                <li><i className="ph-light ph-check-circle" /><span>4-step guided world, cast, lore &amp; event deck builder</span></li>
                <li><i className="ph-light ph-check-circle" /><span>Import directly from your existing 1:1 Character library</span></li>
                <li><i className="ph-light ph-check-circle" /><span>Pre-Play Opening Hooks 1–3 &amp; dynamic Tension Director</span></li>
              </ul>
            </div>
            <div className="story-origin-footer">
              <span>Build Original World</span>
              <i className="ph-light ph-arrow-right" />
            </div>
          </button>
        </div>
      )}

      {/* Stage 1: Wiki Discover & Curation */}
      {stage === 'wiki-discover' && (
        <div className="wiki-discover-section">
          <div className="double-bezel-shell">
            <div className="double-bezel-core studio-card">
              <div className="card-header-row">
                <h2 className="card-heading">Step 1 — Paste Series Wiki URL</h2>
                <span className="story-origin-badge is-wiki">Fandom · Wikipedia · wiki.gg · Miraheze</span>
              </div>
              <div className="inline-input-group">
                <input
                  type="url"
                  className="form-input"
                  value={wikiUrl}
                  onChange={(e) => setWikiUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleDiscoverWiki();
                    }
                  }}
                  placeholder="https://oshinoko.fandom.com/wiki/Oshi_no_Ko"
                />
                <button
                  type="button"
                  className="btn-island"
                  disabled={isDiscovering}
                  onClick={handleDiscoverWiki}
                >
                  <span>{isDiscovering ? 'Discovering...' : 'Discover Universe'}</span>
                  <span className="btn-island-icon" aria-hidden="true">
                    <i className="ph-light ph-magnifying-glass" />
                  </span>
                </button>
              </div>

              <div className="story-example-chips">
                {WIKI_EXAMPLES.map((ex) => (
                  <button
                    key={ex.url}
                    type="button"
                    className="story-example-chip"
                    onClick={() => setWikiUrl(ex.url)}
                  >
                    <i className="ph-light ph-link-simple" />
                    <span>{ex.label}</span>
                  </button>
                ))}
              </div>

              {discoverError && (
                <div className="story-inline-alert" role="alert" style={{ marginTop: '10px' }}>
                  <span>{discoverError}</span>
                </div>
              )}
            </div>
          </div>

          {discovery && (
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="wiki-discover-header">
                  <div>
                    <h2 className="card-heading" style={{ marginBottom: '4px' }}>
                      {discovery.title || 'Discovered Universe'}
                    </h2>
                    <p className="hint" style={{ margin: 0 }}>{discovery.tagline || discovery.sourceUrl}</p>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`wiki-selection-counter ${selectedCastTitles.size >= MAX_WIKI_CAST ? 'is-full' : ''}`}>
                      {selectedCastTitles.size}/{MAX_WIKI_CAST} Cast · {selectedArcTitles.size}/{MAX_WIKI_ARCS} Arcs
                    </span>
                    <button type="button" className="btn-island" onClick={handleCompileWiki}>
                      <span>Compile Universe</span>
                      <span className="btn-island-icon" aria-hidden="true">
                        <i className="ph-light ph-lightning" />
                      </span>
                    </button>
                  </div>
                </div>

                {discovery.fallbackSinglePage && (
                  <div className="story-inline-alert story-inline-alert-info">
                    <span>
                      Single-page synthesis mode active for this wiki article — compilation will extract key characters, locations, and plot arcs directly.
                    </span>
                  </div>
                )}

                {discovery.castCandidates?.length > 0 && (
                  <div>
                    <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '0 0 8px' }}>
                      Cast Roster Candidates ({selectedCastTitles.size}/{MAX_WIKI_CAST} max)
                    </h3>
                    <div className="wiki-discover-grid">
                      {discovery.castCandidates.map((cand, idx) => {
                        const checked = selectedCastTitles.has(cand.title);
                        const disabled = !checked && selectedCastTitles.size >= MAX_WIKI_CAST;
                        const imgSrc = safeStoryImgSrc((cand as any).avatar || cand.image, '');
                        return (
                          <label
                            key={`${cand.title}_${idx}`}
                            className={`wiki-candidate-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                          >
                            <input
                              type="checkbox"
                              className="wiki-candidate-checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={(e) => {
                                setSelectedCastTitles((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked && next.size < MAX_WIKI_CAST) next.add(cand.title);
                                  else next.delete(cand.title);
                                  return next;
                                });
                              }}
                            />
                            {imgSrc && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img className="wiki-candidate-portrait" src={imgSrc} alt={cand.title} />
                            )}
                            <div className="wiki-candidate-meta">
                              <div className="wiki-candidate-title">{cand.title}</div>
                              <div className="wiki-candidate-blurb">{cand.summary || 'Canon cast page'}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {discovery.arcCandidates?.length > 0 && (
                  <div>
                    <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '12px 0 8px' }}>
                      Canon Story Arcs ({selectedArcTitles.size}/{MAX_WIKI_ARCS} max)
                    </h3>
                    <div className="wiki-arc-grid">
                      {discovery.arcCandidates.map((cand, idx) => {
                        const checked = selectedArcTitles.has(cand.title);
                        const disabled = !checked && selectedArcTitles.size >= MAX_WIKI_ARCS;
                        return (
                          <label
                            key={`${cand.title}_${idx}`}
                            className={`wiki-candidate-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                          >
                            <input
                              type="checkbox"
                              className="wiki-candidate-checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={(e) => {
                                setSelectedArcTitles((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked && next.size < MAX_WIKI_ARCS) next.add(cand.title);
                                  else next.delete(cand.title);
                                  return next;
                                });
                              }}
                            />
                            <div className="wiki-candidate-meta">
                              <div className="wiki-candidate-title">{cand.title}</div>
                              <div className="wiki-candidate-blurb">{cand.summary || 'Story arc page'}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {discovery.loreCandidates?.length > 0 && (
                  <div>
                    <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '12px 0 8px' }}>
                      Locations, Factions &amp; Lore ({selectedLoreTitles.size} selected)
                    </h3>
                    <div className="wiki-lore-grid">
                      {discovery.loreCandidates.map((cand, idx) => {
                        const checked = selectedLoreTitles.has(cand.title);
                        return (
                          <label key={`${cand.title}_${idx}`} className={`wiki-candidate-card ${checked ? 'is-selected' : ''}`}>
                            <input
                              type="checkbox"
                              className="wiki-candidate-checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedLoreTitles((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(cand.title);
                                  else next.delete(cand.title);
                                  return next;
                                });
                              }}
                            />
                            <div className="wiki-candidate-meta">
                              <div className="wiki-candidate-title">{cand.title}</div>
                              <div className="wiki-candidate-blurb">{cand.summary || 'World lore page'}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stage 2: Live SSE Compilation */}
      {stage === 'wiki-compile' && (
        <div className="double-bezel-shell" style={{ maxWidth: '820px' }}>
          <div className="double-bezel-core studio-card story-compile-rail">
            <div className="story-compile-header">
              <div>
                <h2 className="card-heading" style={{ marginBottom: '4px' }}>
                  Synthesizing {discovery?.title || 'Wiki Universe'}
                </h2>
                <p className="hint" style={{ margin: 0 }}>
                  Step: <strong>{compileProgress.step}</strong>
                </p>
              </div>
              <span className="story-compile-counter" role="status" aria-live="polite">
                {compileProgress.completed} / {compileProgress.total} (
                {Math.min(100, Math.round((compileProgress.completed / Math.max(1, compileProgress.total)) * 100))}%)
              </span>
            </div>

            <div className="story-compile-track" role="progressbar" aria-valuemin={0} aria-valuemax={100}>
              <div
                className="story-compile-fill"
                style={{
                  width: `${Math.min(100, Math.round((compileProgress.completed / Math.max(1, compileProgress.total)) * 100))}%`,
                }}
              />
            </div>

            <div className="story-compile-log" aria-live="polite">
              {compileProgress.logs.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>

            {compileProgress.error ? (
              <div className="story-inline-alert" role="alert">
                <span>{compileProgress.error}</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setStage('wiki-discover')}>
                    Back to Selection
                  </button>
                  <button type="button" className="btn-secondary btn-sm" onClick={handleCompileWiki}>
                    Retry Compile
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    compileAbortRef.current?.abort();
                    setStage('wiki-discover');
                  }}
                >
                  Cancel &amp; Back
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Stage 3: Wiki Alter Universe & Canon Overrides Studio */}
      {stage === 'wiki-alter' && (
        <div className="studio-grid canon-studio-shell">
          <div className="studio-left-col">
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row">
                  <h2 className="card-heading">1. Universe Identity &amp; Rules</h2>
                  <span className="story-origin-badge is-wiki">Wiki Universe</span>
                </div>
                <div className="form-row-2col">
                  <div className="form-group">
                    <label>Universe Title *</label>
                    <input
                      type="text"
                      className="form-input"
                      value={draft.title}
                      onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Oshi no Ko"
                    />
                  </div>
                  <div className="form-group">
                    <label>Genre Tags (comma-separated)</label>
                    <input
                      type="text"
                      className="form-input"
                      value={draft.genreTags.join(', ')}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          genreTags: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="form-row-2col">
                  <div className="form-group">
                    <label>Headline / Tagline</label>
                    <input
                      type="text"
                      className="form-input"
                      value={draft.tagline}
                      onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label>Tone &amp; Narrative Style</label>
                    <input
                      type="text"
                      className="form-input"
                      value={draft.toneStyle}
                      onChange={(e) => setDraft((p) => ({ ...p, toneStyle: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="form-group">
                  <label>Cover Image URL</label>
                  <input
                    type="text"
                    className="form-input"
                    value={draft.coverImage}
                    onChange={(e) => setDraft((p) => ({ ...p, coverImage: e.target.value.trim() }))}
                    placeholder="https://..."
                  />
                </div>
                <div className="form-row-2col">
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>World Premise</label>
                    <textarea
                      className="form-textarea"
                      rows={3}
                      value={draft.worldPremise}
                      onChange={(e) => setDraft((p) => ({ ...p, worldPremise: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>World Rules &amp; Laws</label>
                    <textarea
                      className="form-textarea"
                      rows={3}
                      value={draft.worldRules}
                      onChange={(e) => setDraft((p) => ({ ...p, worldRules: e.target.value }))}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Alter Universe Studio */}
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row">
                  <h2 className="card-heading">2. Alter Universe &amp; Canon Timeline</h2>
                  <span className="mono-tag">{draft.canonOverrides.length} Active Overrides</span>
                </div>
                <p className="card-hint">
                  Erase canon deaths, rewrite major decisions, or define custom relationships and world truths before anyone plays.
                </p>

                <div className="canon-ripple-bar">
                  <div className="canon-ripple-info">
                    <div className="canon-ripple-title">
                      <i className="ph-light ph-git-branch" style={{ color: 'var(--accent)' }} />
                      <span>AI Ripple-Effect Propagator</span>
                    </div>
                    <div className="canon-ripple-sub">
                      Propagate your {draft.canonOverrides.length} canon edits across cast motivations, arcs, and lore entries.
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-island"
                    disabled={isRippleSyncing || draft.canonOverrides.length === 0}
                    onClick={handlePropagateRipple}
                  >
                    <span>{isRippleSyncing ? 'Propagating...' : 'Propagate Ripple Effects (AI)'}</span>
                    <span className="btn-island-icon" aria-hidden="true">
                      <i className="ph-light ph-sparkle" />
                    </span>
                  </button>
                </div>

                <div className="canon-timeline-list">
                  {draft.arcs.length === 0 ? (
                    <p className="hint">No arcs compiled yet. Add custom world truths below.</p>
                  ) : (
                    draft.arcs.map((arc, arcIdx) => (
                      <div className="canon-arc-group" key={arc.id || arcIdx}>
                        <div className="canon-arc-head">
                          <div>
                            <div className="canon-arc-title">{arc.title}</div>
                            <div className="hint" style={{ fontSize: '.8rem', margin: '2px 0 0' }}>{arc.summary}</div>
                          </div>
                        </div>

                        {(arc.canonMilestones || []).map((milestone, mIdx) => {
                          const st = getMilestoneState(milestone);
                          const badgeText =
                            st.state === 'delete' ? 'Erased' : st.state === 'alter' ? 'Rewritten' : 'Canon Kept';
                          return (
                            <div className="canon-milestone-card" data-override-state={st.state} key={mIdx}>
                              <div className="canon-milestone-top">
                                <div className="canon-milestone-text">{milestone}</div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <span className={`canon-state-badge is-${st.state}`}>{badgeText}</span>
                                  <div className="canon-seg-actions" role="group" aria-label="Canon action for milestone">
                                    {(['keep', 'alter', 'delete'] as const).map((act) => (
                                      <button
                                        key={act}
                                        type="button"
                                        className="canon-seg-btn"
                                        data-action={act}
                                        aria-pressed={st.state === act}
                                        onClick={() => setMilestoneAction(milestone, act, arc.title)}
                                      >
                                        {act === 'keep' ? 'Keep' : act === 'alter' ? 'Rewrite' : 'Delete'}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                              {st.state !== 'keep' && st.index !== -1 && (
                                <div className="form-group" style={{ margin: 0 }}>
                                  <label style={{ fontSize: '.76rem' }}>
                                    {st.state === 'delete'
                                      ? 'Counter-Fact Truth (What happened instead)'
                                      : 'Rewritten Canon Event'}
                                  </label>
                                  <textarea
                                    className="form-textarea"
                                    rows={2}
                                    value={st.override?.replacement || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraft((prev) => ({
                                        ...prev,
                                        canonOverrides: prev.canonOverrides.map((ov, i) =>
                                          i === st.index ? { ...ov, replacement: val } : ov
                                        ),
                                      }));
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}

                        <div className="canon-add-milestone-row">
                          <input
                            type="text"
                            className="form-input"
                            value={milestoneInputs[arcIdx] || ''}
                            onChange={(e) =>
                              setMilestoneInputs((prev) => ({ ...prev, [arcIdx]: e.target.value }))
                            }
                            placeholder={`Add custom divergent event to ${arc.title}...`}
                          />
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              const label = (milestoneInputs[arcIdx] || '').trim();
                              if (!label) return;
                              setDraft((prev) => ({
                                ...prev,
                                arcs: prev.arcs.map((a, idx) =>
                                  idx === arcIdx
                                    ? { ...a, canonMilestones: [...(a.canonMilestones || []), label] }
                                    : a
                                ),
                                canonOverrides: [
                                  ...prev.canonOverrides,
                                  {
                                    id: makeStudioId('ov'),
                                    type: 'add_fact',
                                    target: arc.title,
                                    replacement: label,
                                    note: arc.title,
                                  },
                                ],
                              }));
                              setMilestoneInputs((prev) => ({ ...prev, [arcIdx]: '' }));
                            }}
                          >
                            <i className="ph-light ph-plus" />
                            <span>Add Custom Event</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="atlas-section">
                  <div className="card-header-row" style={{ marginBottom: '10px', flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0, fontSize: '.98rem', color: 'var(--text-primary)' }}>
                      Relationships &amp; World Truths
                    </h3>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => {
                          const targetName = draft.cast[0]?.name || 'Kana Arima';
                          setDraft((p) => ({
                            ...p,
                            canonOverrides: [
                              ...p.canonOverrides,
                              {
                                id: makeStudioId('ov'),
                                type: 'alter_relationship',
                                target: targetName,
                                replacement: `User is ${targetName}'s spouse and closest confidant`,
                                note: 'Custom relationship',
                              },
                            ],
                          }));
                        }}
                      >
                        + User is Character&apos;s Spouse
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => {
                          const targetName = draft.cast[0]?.name || 'Kana Arima';
                          setDraft((p) => ({
                            ...p,
                            canonOverrides: [
                              ...p.canonOverrides,
                              {
                                id: makeStudioId('ov'),
                                type: 'alter_event',
                                target: `${targetName} canon career choice`,
                                replacement: `Instead of ${targetName} following their canon path, they refused and chose an alternate path`,
                                note: 'Divergent path',
                              },
                            ],
                          }));
                        }}
                      >
                        + Character Refused Path
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            canonOverrides: [
                              ...p.canonOverrides,
                              { id: makeStudioId('ov'), type: 'add_fact', target: 'World Truth', replacement: '', note: '' },
                            ],
                          }))
                        }
                      >
                        + Add World Fact
                      </button>
                    </div>
                  </div>

                  <div className="canon-override-grid">
                    {customTruthOverrides.length === 0 ? (
                      <p className="hint" style={{ margin: 0 }}>
                        No custom relationship or world truth rules yet.
                      </p>
                    ) : (
                      customTruthOverrides.map(({ ov, idx }) => (
                        <div className="canon-truth-card" key={ov.id || idx}>
                          <div className="story-editor-item-head">
                            <span className="mono-tag">{ov.type}</span>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() =>
                                setDraft((p) => ({
                                  ...p,
                                  canonOverrides: p.canonOverrides.filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              Remove
                            </button>
                          </div>
                          <div className="form-row-2col">
                            <div className="form-group" style={{ margin: 0 }}>
                              <label>Rule Type</label>
                              <div className="select-wrap">
                                <select
                                  className="select-control"
                                  value={ov.type}
                                  onChange={(e) => {
                                    const nextType = e.target.value as CanonOverride['type'];
                                    setDraft((p) => ({
                                      ...p,
                                      canonOverrides: p.canonOverrides.map((item, i) =>
                                        i === idx ? { ...item, type: nextType } : item
                                      ),
                                    }));
                                  }}
                                >
                                  <option value="alter_relationship">Alter Relationship</option>
                                  <option value="add_fact">Add World Fact</option>
                                  <option value="alter_event">Rewrite Canon Event</option>
                                  <option value="delete_event">Erase Canon Event</option>
                                </select>
                              </div>
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label>Target (Character / Event)</label>
                              <input
                                type="text"
                                className="form-input"
                                value={ov.target}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDraft((p) => ({
                                    ...p,
                                    canonOverrides: p.canonOverrides.map((item, i) =>
                                      i === idx ? { ...item, target: val } : item
                                    ),
                                  }));
                                }}
                              />
                            </div>
                          </div>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label>Absolute World Truth / Replacement</label>
                            <input
                              type="text"
                              className="form-input"
                              value={ov.replacement}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((p) => ({
                                  ...p,
                                  canonOverrides: p.canonOverrides.map((item, i) =>
                                    i === idx ? { ...item, replacement: val } : item
                                  ),
                                }));
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Cast Roster */}
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row">
                  <h2 className="card-heading">3. Cast Roster ({draft.cast.length})</h2>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        cast: [
                          ...p.cast,
                          {
                            id: makeStudioId('cast'),
                            storyId: p.id || '',
                            sourceCharacterId: null,
                            name: 'New Character',
                            roleTier: 'supporting',
                            avatar: '',
                            appearance: '',
                            personality: '',
                            motivation: '',
                            frictionTrigger: '',
                            speechStyle: '',
                            canonArcIntro: '',
                            keywords: [],
                            isPlayableCanon: true,
                            wikiUrl: '',
                            sortOrder: p.cast.length,
                          },
                        ],
                      }))
                    }
                  >
                    <i className="ph-light ph-plus" />
                    <span>Add Cast Member</span>
                  </button>
                </div>
                <CastRosterEditor
                  cast={draft.cast}
                  onChange={(nextCast) => setDraft((p) => ({ ...p, cast: nextCast }))}
                />
              </div>
            </div>

            {/* 4. Lorebooks */}
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row">
                  <h2 className="card-heading">4. Lorebook &amp; Locations ({draft.lorebooks.length})</h2>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        lorebooks: [
                          ...p.lorebooks,
                          {
                            id: makeStudioId('lore'),
                            storyId: p.id || '',
                            title: 'New Lore Entry',
                            category: 'location',
                            keywords: [],
                            content: '',
                            priority: 5,
                            cooldownTurns: 2,
                            arcScope: '',
                          },
                        ],
                      }))
                    }
                  >
                    <i className="ph-light ph-plus" />
                    <span>Add Lore Entry</span>
                  </button>
                </div>
                <LorebookEditorList
                  lorebooks={draft.lorebooks}
                  onChange={(nextLore) => setDraft((p) => ({ ...p, lorebooks: nextLore }))}
                />
              </div>
            </div>
          </div>

          <StudioPublishColumn
            draft={draft}
            safeCover={safeCover}
            isSaving={isSaving}
            editStoryId={editStoryId}
            onVisibilityChange={(v) => setDraft((p) => ({ ...p, visibility: v }))}
            onPublish={() => handleSaveStory(draft.visibility || 'public')}
            onSaveDraft={() => handleSaveStory('draft')}
          />
        </div>
      )}

      {/* Stage 4: Original Story 4-Step Architect */}
      {stage === 'original-wizard' && (
        <>
          <div className="story-stepper" role="tablist" aria-label="Original Story Architect Steps">
            {['Premise & Rules', 'Cast Roster', 'Lore & Event Deck', 'Opening Hooks'].map((label, idx) => {
              const isActive = idx === originalStep;
              const isComplete = idx < originalStep;
              const disabled = idx > maxUnlockedStep && !editStoryId;
              return (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  disabled={disabled}
                  className={`story-step-pill ${isActive ? 'is-active' : ''} ${isComplete ? 'is-complete' : ''}`}
                  onClick={() => setOriginalStep(idx)}
                >
                  <span className="story-step-num">{isComplete ? '✓' : idx + 1}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <div className="studio-grid">
            <div className="studio-left-col">
              {originalStep === 0 && (
                <div className="double-bezel-shell">
                  <div className="double-bezel-core studio-card">
                    <div className="card-header-row">
                      <h2 className="card-heading">Step 1 — World Premise &amp; Rules</h2>
                      <button
                        type="button"
                        className="btn-secondary btn-sm story-coauthor-btn"
                        disabled={assistingStep === 'premise'}
                        onClick={() => handleOriginalAssist('premise')}
                      >
                        <i className="ph-light ph-magic-wand" />
                        <span>{assistingStep === 'premise' ? 'Thinking...' : 'AI Co-Author'}</span>
                      </button>
                    </div>
                    <div className="form-row-2col">
                      <div className="form-group">
                        <label>Story Title *</label>
                        <input
                          type="text"
                          className="form-input"
                          value={draft.title}
                          onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                          placeholder="Echoes of Kepler-7"
                        />
                      </div>
                      <div className="form-group">
                        <label>Genre Tags (comma-separated)</label>
                        <input
                          type="text"
                          className="form-input"
                          value={draft.genreTags.join(', ')}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              genreTags: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                            }))
                          }
                        />
                      </div>
                    </div>
                    <div className="form-row-2col">
                      <div className="form-group">
                        <label>Tagline</label>
                        <input
                          type="text"
                          className="form-input"
                          value={draft.tagline}
                          onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
                        />
                      </div>
                      <div className="form-group">
                        <label>Tone &amp; Narrative Style</label>
                        <input
                          type="text"
                          className="form-input"
                          value={draft.toneStyle}
                          onChange={(e) => setDraft((p) => ({ ...p, toneStyle: e.target.value }))}
                        />
                      </div>
                    </div>
                    <div className="form-group">
                      <label>Cover Image URL</label>
                      <input
                        type="text"
                        className="form-input"
                        value={draft.coverImage}
                        onChange={(e) => setDraft((p) => ({ ...p, coverImage: e.target.value.trim() }))}
                        placeholder="https://..."
                      />
                    </div>
                    <div className="form-group">
                      <label>World Premise *</label>
                      <textarea
                        className="form-textarea"
                        rows={4}
                        value={draft.worldPremise}
                        onChange={(e) => setDraft((p) => ({ ...p, worldPremise: e.target.value }))}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label>World Rules &amp; Mechanics</label>
                      <textarea
                        className="form-textarea"
                        rows={3}
                        value={draft.worldRules}
                        onChange={(e) => setDraft((p) => ({ ...p, worldRules: e.target.value }))}
                      />
                    </div>
                    <div className="story-step-footer">
                      <span />
                      <button
                        type="button"
                        className="btn-island"
                        onClick={() => {
                          if (!draft.title.trim()) {
                            setBannerMsg({ kind: 'error', text: 'Please enter a Story Title first.' });
                            return;
                          }
                          setOriginalStep(1);
                          setMaxUnlockedStep((m) => Math.max(m, 1));
                        }}
                      >
                        <span>Next: Cast Roster</span>
                        <span className="btn-island-icon" aria-hidden="true">
                          <i className="ph-light ph-arrow-right" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {originalStep === 1 && (
                <div className="double-bezel-shell">
                  <div className="double-bezel-core studio-card">
                    <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                      <h2 className="card-heading">Step 2 — Cast Roster ({draft.cast.length})</h2>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => setIsImportOpen(true)}
                        >
                          <i className="ph-light ph-users" />
                          <span>Import from My Characters</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm story-coauthor-btn"
                          disabled={assistingStep === 'cast'}
                          onClick={() => handleOriginalAssist('cast')}
                        >
                          <i className="ph-light ph-magic-wand" />
                          <span>{assistingStep === 'cast' ? 'Suggesting...' : 'AI Suggest Cast'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            setDraft((p) => ({
                              ...p,
                              cast: [
                                ...p.cast,
                                {
                                  id: makeStudioId('cast'),
                                  storyId: p.id || '',
                                  sourceCharacterId: null,
                                  name: 'New Character',
                                  roleTier: p.cast.length === 0 ? 'lead' : 'supporting',
                                  avatar: '',
                                  appearance: '',
                                  personality: '',
                                  motivation: '',
                                  frictionTrigger: '',
                                  speechStyle: '',
                                  canonArcIntro: '',
                                  keywords: [],
                                  isPlayableCanon: false,
                                  wikiUrl: '',
                                  sortOrder: p.cast.length,
                                },
                              ],
                            }))
                          }
                        >
                          <i className="ph-light ph-plus" />
                          <span>Add Custom Cast</span>
                        </button>
                      </div>
                    </div>

                    <CastRosterEditor
                      cast={draft.cast}
                      onChange={(nextCast) => setDraft((p) => ({ ...p, cast: nextCast }))}
                    />

                    <div className="story-step-footer">
                      <button type="button" className="btn-ghost" onClick={() => setOriginalStep(0)}>
                        <i className="ph-light ph-arrow-left" />
                        <span>Back</span>
                      </button>
                      <button
                        type="button"
                        className="btn-island"
                        onClick={() => {
                          setOriginalStep(2);
                          setMaxUnlockedStep((m) => Math.max(m, 2));
                        }}
                      >
                        <span>Next: Lore &amp; Event Deck</span>
                        <span className="btn-island-icon" aria-hidden="true">
                          <i className="ph-light ph-arrow-right" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {originalStep === 2 && (
                <div className="double-bezel-shell">
                  <div className="double-bezel-core studio-card">
                    <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                      <h2 className="card-heading">Step 3 — Locations, Factions &amp; Event Deck</h2>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary btn-sm story-coauthor-btn"
                          disabled={assistingStep === 'lore'}
                          onClick={() => handleOriginalAssist('lore')}
                        >
                          <i className="ph-light ph-magic-wand" />
                          <span>{assistingStep === 'lore' ? 'Generating...' : 'AI Suggest Lore & Events'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            setDraft((p) => ({
                              ...p,
                              lorebooks: [
                                ...p.lorebooks,
                                {
                                  id: makeStudioId('lore'),
                                  storyId: p.id || '',
                                  title: 'New Location or Faction',
                                  category: 'location',
                                  keywords: [],
                                  content: '',
                                  priority: 5,
                                  cooldownTurns: 2,
                                  arcScope: '',
                                },
                              ],
                            }))
                          }
                        >
                          + Add Lore Entry
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() =>
                            setDraft((p) => ({
                              ...p,
                              eventDeck: [
                                ...p.eventDeck,
                                { id: makeStudioId('evt'), title: 'Sudden Turning Point', description: '', triggerHint: '', weight: 1 },
                              ],
                            }))
                          }
                        >
                          + Add Event Seed
                        </button>
                      </div>
                    </div>

                    <LorebookEditorList
                      lorebooks={draft.lorebooks}
                      onChange={(nextLore) => setDraft((p) => ({ ...p, lorebooks: nextLore }))}
                    />

                    <div className="atlas-section">
                      <h3 style={{ margin: '0 0 10px', fontSize: '.98rem', color: 'var(--text-primary)' }}>
                        Dynamic Event Deck ({draft.eventDeck.length})
                      </h3>
                      <div className="story-event-deck-list">
                        {draft.eventDeck.length === 0 ? (
                          <p className="hint" style={{ margin: 0 }}>No random/tension event seeds yet.</p>
                        ) : (
                          draft.eventDeck.map((ev, idx) => (
                            <div className="story-editor-item" key={ev.id || idx}>
                              <div className="story-editor-item-head">
                                <strong style={{ color: 'var(--text-primary)' }}>{ev.title || `Event ${idx + 1}`}</strong>
                                <button
                                  type="button"
                                  className="btn-ghost btn-sm"
                                  onClick={() =>
                                    setDraft((p) => ({
                                      ...p,
                                      eventDeck: p.eventDeck.filter((_, i) => i !== idx),
                                    }))
                                  }
                                >
                                  Remove
                                </button>
                              </div>
                              <div className="form-row-2col">
                                <div className="form-group" style={{ margin: 0 }}>
                                  <label>Event Title</label>
                                  <input
                                    type="text"
                                    className="form-input"
                                    value={ev.title}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraft((p) => ({
                                        ...p,
                                        eventDeck: p.eventDeck.map((item, i) =>
                                          i === idx ? { ...item, title: val } : item
                                        ),
                                      }));
                                    }}
                                  />
                                </div>
                                <div className="form-group" style={{ margin: 0 }}>
                                  <label>Trigger Hint</label>
                                  <input
                                    type="text"
                                    className="form-input"
                                    value={ev.triggerHint || ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraft((p) => ({
                                        ...p,
                                        eventDeck: p.eventDeck.map((item, i) =>
                                          i === idx ? { ...item, triggerHint: val } : item
                                        ),
                                      }));
                                    }}
                                  />
                                </div>
                              </div>
                              <div className="form-group" style={{ margin: 0 }}>
                                <label>Description</label>
                                <textarea
                                  className="form-textarea"
                                  rows={2}
                                  value={ev.description}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDraft((p) => ({
                                      ...p,
                                      eventDeck: p.eventDeck.map((item, i) =>
                                        i === idx ? { ...item, description: val } : item
                                      ),
                                    }));
                                  }}
                                />
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="story-step-footer">
                      <button type="button" className="btn-ghost" onClick={() => setOriginalStep(1)}>
                        <i className="ph-light ph-arrow-left" />
                        <span>Back</span>
                      </button>
                      <button
                        type="button"
                        className="btn-island"
                        onClick={() => {
                          setOriginalStep(3);
                          setMaxUnlockedStep((m) => Math.max(m, 3));
                        }}
                      >
                        <span>Next: Opening Hooks</span>
                        <span className="btn-island-icon" aria-hidden="true">
                          <i className="ph-light ph-arrow-right" />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {originalStep === 3 && (
                <div className="double-bezel-shell">
                  <div className="double-bezel-core studio-card">
                    <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                      <h2 className="card-heading">
                        Step 4 — Opening Scenario Hooks ({draft.startingHooks.length}/3)
                      </h2>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary btn-sm story-coauthor-btn"
                          disabled={assistingStep === 'opening'}
                          onClick={() => handleOriginalAssist('opening')}
                        >
                          <i className="ph-light ph-magic-wand" />
                          <span>{assistingStep === 'opening' ? 'Drafting...' : 'AI Suggest Hooks'}</span>
                        </button>
                        {draft.startingHooks.length < 3 && (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() =>
                              setDraft((p) => ({
                                ...p,
                                startingHooks: [
                                  ...p.startingHooks,
                                  {
                                    id: makeStudioId('hook'),
                                    title: `Opening Hook ${p.startingHooks.length + 1}`,
                                    summary: '',
                                    openingScene: '',
                                    activeCastNames: [],
                                  },
                                ],
                              }))
                            }
                          >
                            + Add Hook
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="story-hooks-list">
                      {draft.startingHooks.map((hook, idx) => (
                        <div className="story-editor-item" key={hook.id || idx}>
                          <div className="story-editor-item-head">
                            <strong style={{ color: 'var(--text-primary)' }}>Hook {idx + 1}</strong>
                            {draft.startingHooks.length > 1 && (
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                onClick={() =>
                                  setDraft((p) => ({
                                    ...p,
                                    startingHooks: p.startingHooks.filter((_, i) => i !== idx),
                                  }))
                                }
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          <div className="form-row-2col">
                            <div className="form-group" style={{ margin: 0 }}>
                              <label>Hook Title *</label>
                              <input
                                type="text"
                                className="form-input"
                                value={hook.title}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDraft((p) => ({
                                    ...p,
                                    startingHooks: p.startingHooks.map((h, i) =>
                                      i === idx ? { ...h, title: val } : h
                                    ),
                                  }));
                                }}
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label>Active Cast Names (comma-separated)</label>
                              <input
                                type="text"
                                className="form-input"
                                value={(hook.activeCastNames || []).join(', ')}
                                onChange={(e) => {
                                  const names = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
                                  setDraft((p) => ({
                                    ...p,
                                    startingHooks: p.startingHooks.map((h, i) =>
                                      i === idx ? { ...h, activeCastNames: names } : h
                                    ),
                                  }));
                                }}
                              />
                            </div>
                          </div>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label>Summary</label>
                            <input
                              type="text"
                              className="form-input"
                              value={hook.summary}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((p) => ({
                                  ...p,
                                  startingHooks: p.startingHooks.map((h, i) =>
                                    i === idx ? { ...h, summary: val } : h
                                  ),
                                }));
                              }}
                            />
                          </div>
                          <div className="form-group" style={{ margin: 0 }}>
                            <label>Opening Scene Narrative</label>
                            <textarea
                              className="form-textarea"
                              rows={3}
                              value={hook.openingScene}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((p) => ({
                                  ...p,
                                  startingHooks: p.startingHooks.map((h, i) =>
                                    i === idx ? { ...h, openingScene: val } : h
                                  ),
                                }));
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="story-step-footer">
                      <button type="button" className="btn-ghost" onClick={() => setOriginalStep(2)}>
                        <i className="ph-light ph-arrow-left" />
                        <span>Back</span>
                      </button>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={isSaving}
                          onClick={() => handleSaveStory('draft')}
                        >
                          Save as Draft
                        </button>
                        <button
                          type="button"
                          className="btn-island"
                          disabled={isSaving}
                          onClick={() => handleSaveStory(draft.visibility || 'public')}
                        >
                          <span>{isSaving ? 'Saving...' : editStoryId ? 'Save Story Changes' : 'Publish Story'}</span>
                          <span className="btn-island-icon" aria-hidden="true">
                            <i className="ph-light ph-check" />
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <StudioPublishColumn
              draft={draft}
              safeCover={safeCover}
              isSaving={isSaving}
              editStoryId={editStoryId}
              onVisibilityChange={(v) => setDraft((p) => ({ ...p, visibility: v }))}
              onPublish={() => handleSaveStory(draft.visibility || 'public')}
              onSaveDraft={() => handleSaveStory('draft')}
            />
          </div>
        </>
      )}

      <ImportCharactersModal
        open={isImportOpen}
        existingCast={draft.cast}
        onClose={() => setIsImportOpen(false)}
        onConfirm={(members) => {
          setDraft((p) => ({ ...p, cast: [...p.cast, ...members] }));
          setIsImportOpen(false);
        }}
      />
    </div>
  );
}

function StudioPublishColumn({
  draft,
  safeCover,
  isSaving,
  editStoryId,
  onVisibilityChange,
  onPublish,
  onSaveDraft,
}: {
  draft: StoryDraftState;
  safeCover: string;
  isSaving: boolean;
  editStoryId: string | null;
  onVisibilityChange: (visibility: 'public' | 'draft') => void;
  onPublish: () => void;
  onSaveDraft: () => void;
}) {
  const isWiki = draft.originType === 'wiki';
  return (
    <div className="studio-right-col">
      <div className="double-bezel-shell sticky-preview-shell">
        <div className="double-bezel-core studio-card">
          <div className="card-header-row">
            <h2 className="card-heading">{isWiki ? 'Publish Universe' : 'Story Summary'}</h2>
            <span className={`story-origin-badge ${isWiki ? 'is-wiki' : 'is-original'}`}>
              {isWiki ? 'Wiki Mode' : 'Original'}
            </span>
          </div>
          <div className="preview-avatar-frame">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={safeCover}
              alt={draft.title || 'Story cover'}
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = '/favicon.svg';
              }}
            />
          </div>
          <div>
            <div className="preview-dossier-name">
              {draft.title || (isWiki ? 'Untitled Universe' : 'Untitled Original Story')}
            </div>
            <div className="preview-dossier-tagline">
              {draft.tagline || draft.worldPremise.slice(0, 120) || 'Ready to enter.'}
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
              <span className="mono-tag">{draft.cast.length} Cast</span>
              {isWiki ? (
                <span className="mono-tag">{draft.arcs.length} Arcs</span>
              ) : (
                <span className="mono-tag">{draft.eventDeck.length} Events</span>
              )}
              <span className="mono-tag">{draft.lorebooks.length} Lore</span>
              {isWiki && <span className="mono-tag">{draft.canonOverrides.length} Overrides</span>}
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Visibility</label>
            <div className="select-wrap">
              <select
                className="select-control"
                value={draft.visibility}
                onChange={(e) => onVisibilityChange(e.target.value === 'draft' ? 'draft' : 'public')}
              >
                <option value="public">Public — Listed in Stories Discover</option>
                <option value="draft">Draft — Private to you</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gap: '8px' }}>
            <button
              type="button"
              className="btn-island"
              style={{ width: '100%', justifyContent: 'center' }}
              disabled={isSaving}
              onClick={onPublish}
            >
              <span>{isSaving ? 'Saving...' : editStoryId ? 'Save Story Changes' : 'Publish Story'}</span>
              <span className="btn-island-icon" aria-hidden="true">
                <i className="ph-light ph-check" />
              </span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ width: '100%', justifyContent: 'center' }}
              disabled={isSaving}
              onClick={onSaveDraft}
            >
              <span>Save as Draft</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
