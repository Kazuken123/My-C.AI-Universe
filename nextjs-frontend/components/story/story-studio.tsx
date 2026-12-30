'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Story, WikiDiscoverResponse } from '@/types/story';
import { api } from '@/lib/api';
import { storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { ImportCharactersModal, safeStoryImgSrc } from './story-studio-editors';
import {
  MAX_WIKI_ARCS,
  MAX_WIKI_CAST,
  type StudioStage,
  type StoryDraftState,
  createEmptyDraft,
  normalizeDraft,
} from './studio/story-studio-types';
import { StoryOriginLanding, WikiCompileStage, WikiDiscoverStage } from './studio/wiki-import-stage';
import { WikiAlterStage } from './studio/wiki-alter-stage';
import { OriginalWizardStage } from './studio/original-wizard-stage';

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
  const [editStoryId, setEditStoryId] = useState<string | null>(null);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const [confirmSwitchMode, setConfirmSwitchMode] = useState(false);
  const loadRequestRef = useRef(0);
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

  const loadStoryForEdit = useCallback(async (targetId: string) => {
    const reqId = ++loadRequestRef.current;
    setLoadingStory(true);
    setIsSaving(false);
    setConfirmSwitchMode(false);
    setEditLoadFailed(false);
    setEditStoryId(null);
    setBannerMsg(null);
    try {
      const res = await api.getStory(targetId);
      if (loadRequestRef.current !== reqId) return;
      if (!res?.story) {
        throw new Error('Could not load story for editing.');
      }
      const loaded = normalizeDraft(
        res.story,
        res.story.originType || 'wiki',
        user?.username ? `@${user.username}` : '@you'
      );
      setEditStoryId(res.story.id);
      setDraft(loaded);
      if (loaded.originType === 'wiki') {
        setStage('wiki-alter');
      } else {
        setStage('original-wizard');
        setOriginalStep(0);
        setMaxUnlockedStep(3);
      }
    } catch (err: unknown) {
      if (loadRequestRef.current !== reqId) return;
      setEditLoadFailed(true);
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not load story for editing.',
      });
    } finally {
      if (loadRequestRef.current === reqId) {
        setLoadingStory(false);
      }
    }
  }, [user?.username]);

  useEffect(() => {
    if (!editId) {
      loadRequestRef.current += 1;
      setEditStoryId(null);
      setEditLoadFailed(false);
      setIsSaving(false);
      setConfirmSwitchMode(false);
      setLoadingStory(false);
      return;
    }
    if (authLoading || !user) return;
    loadStoryForEdit(editId);
    return () => {
      loadRequestRef.current += 1;
    };
  }, [editId, authLoading, user, loadStoryForEdit]);

  useEffect(() => {
    return () => {
      compileAbortRef.current?.abort();
    };
  }, []);

  if (authLoading) {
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
    const params = new URLSearchParams();
    if (editId) params.set('id', editId);
    if (queryMode) params.set('mode', queryMode);
    const qs = params.toString();
    const ret = `/stories/create${qs ? `?${qs}` : ''}`;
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
          next.cast = [...next.cast, ...normalizeDraft({ cast: sug.cast }, 'original', next.creator).cast];
        } else if (step === 'lore') {
          if (Array.isArray(sug.lorebooks)) {
            next.lorebooks = [...next.lorebooks, ...normalizeDraft({ lorebooks: sug.lorebooks }, 'original', next.creator).lorebooks];
          }
          if (Array.isArray(sug.eventDeck)) {
            next.eventDeck = [...next.eventDeck, ...normalizeDraft({ eventDeck: sug.eventDeck }, 'original', next.creator).eventDeck];
          }
        } else if (step === 'opening' && Array.isArray(sug.startingHooks)) {
          next.startingHooks = normalizeDraft({ startingHooks: sug.startingHooks }, 'original', next.creator).startingHooks.slice(0, 3);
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

    const saveEpoch = loadRequestRef.current;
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
      const targetEditId = editId ? editStoryId : null;
      if (editId && (!targetEditId || targetEditId !== editId)) {
        throw new Error('Story is not loaded for editing yet.');
      }
      const res = targetEditId
        ? await api.updateStory(targetEditId, payload)
        : await api.createStory(payload);
      if (loadRequestRef.current !== saveEpoch) return;
      const savedId = res?.story?.id;
      if (!savedId) throw new Error('Story could not be saved.');
      router.push(storyLobbyHref(savedId));
    } catch (err: unknown) {
      if (loadRequestRef.current !== saveEpoch) return;
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save story.',
      });
      setIsSaving(false);
    }
  };

  const safeCover = safeStoryImgSrc(draft.coverImage, '/favicon.svg');

  if (loadingStory) {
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

  if (editId && editLoadFailed) {
    return (
      <div className="content-container story-studio-page atlas-workspace">
        <div className="orbit-state" role="alert">
          <h2>Could not load Story for editing</h2>
          <p>{bannerMsg?.text || 'The requested story could not be loaded.'}</p>
          <div className="story-studio-header-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn-island" onClick={() => loadStoryForEdit(editId)}>
              Try again
            </button>
            <Link
              href="/stories/create"
              className="btn-secondary"
              onClick={() => {
                setEditStoryId(null);
                setEditLoadFailed(false);
                setBannerMsg(null);
                setStage('landing');
              }}
            >
              New Story
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const hasUnsavedDraft = Boolean(
    editStoryId ||
    draft.title.trim() ||
    draft.tagline.trim() ||
    draft.coverImage.trim() ||
    draft.wikiSourceUrl.trim() ||
    draft.genreTags.length > 0 ||
    draft.worldPremise.trim() ||
    draft.worldRules.trim() ||
    (draft.toneStyle.trim() && draft.toneStyle.trim() !== 'Cinematic ensemble drama') ||
    draft.arcs.length > 0 ||
    draft.eventDeck.length > 0 ||
    draft.canonOverrides.length > 0 ||
    draft.cast.length > 0 ||
    draft.lorebooks.length > 0 ||
    (draft.originType === 'original' && draft.startingHooks.length > 1) ||
    draft.startingHooks.some((h) =>
      Boolean(
        h.summary.trim() ||
        h.openingScene.trim() ||
        (h.activeCastNames?.length ?? 0) > 0 ||
        (draft.originType === 'wiki' ? h.title.trim() : h.title.trim() && h.title.trim() !== 'Opening Scene')
      )
    )
  );

  const handleRequestSwitchMode = () => {
    if (hasUnsavedDraft) {
      setConfirmSwitchMode(true);
      return;
    }
    setStage('landing');
  };

  return (
    <div className="content-container story-studio-page atlas-workspace">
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
          <span className="topbar-heading">{editStoryId ? draft.title || 'Edit Story' : 'Create a Story World'}</span>
        </div>

        <div className="story-studio-header-actions">
          <Link href="/stories" className="btn-ghost btn-sm">
            <i className="ph-light ph-arrow-left" aria-hidden="true" />
            <span>Back to Stories</span>
          </Link>
          {!editStoryId && stage !== 'landing' && (
            <button type="button" className="btn-secondary btn-sm" onClick={handleRequestSwitchMode}>
              Switch Mode
            </button>
          )}
        </div>
      </div>

      {confirmSwitchMode && (
        <div className="story-inline-alert" role="alertdialog" aria-label="Confirm switch mode" style={{ marginBottom: '1rem' }}>
          <span>Switching modes will discard your current draft. Continue?</span>
          <div className="story-studio-header-actions">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmSwitchMode(false)}>
              Keep Editing
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                setConfirmSwitchMode(false);
                setStage('landing');
              }}
            >
              Discard &amp; Switch
            </button>
          </div>
        </div>
      )}

      {bannerMsg && (
        <div
          className={`story-inline-alert ${bannerMsg.kind === 'info' ? 'story-inline-alert-info' : ''}`}
          role={bannerMsg.kind === 'error' ? 'alert' : 'status'}
          style={{ marginBottom: '1rem' }}
        >
          <span>{bannerMsg.text}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setBannerMsg(null)}>Dismiss</button>
        </div>
      )}

      {stage === 'landing' && (
        <StoryOriginLanding
          onSelectWiki={() => {
            setDraft((prev) => ({ ...createEmptyDraft('wiki', prev.creator) }));
            setStage('wiki-discover');
          }}
          onSelectOriginal={() => {
            setDraft((prev) => ({ ...createEmptyDraft('original', prev.creator) }));
            setOriginalStep(0);
            setMaxUnlockedStep(0);
            setStage('original-wizard');
          }}
        />
      )}

      {stage === 'wiki-discover' && (
        <WikiDiscoverStage
          wikiUrl={wikiUrl}
          onWikiUrlChange={setWikiUrl}
          isDiscovering={isDiscovering}
          discoverError={discoverError}
          onDiscover={handleDiscoverWiki}
          discovery={discovery}
          selectedCastTitles={selectedCastTitles}
          setSelectedCastTitles={setSelectedCastTitles}
          selectedArcTitles={selectedArcTitles}
          setSelectedArcTitles={setSelectedArcTitles}
          selectedLoreTitles={selectedLoreTitles}
          setSelectedLoreTitles={setSelectedLoreTitles}
          onCompile={handleCompileWiki}
        />
      )}

      {stage === 'wiki-compile' && (
        <WikiCompileStage
          title={discovery?.title || 'Wiki Universe'}
          compileProgress={compileProgress}
          onBack={() => setStage('wiki-discover')}
          onRetry={handleCompileWiki}
          onCancel={() => {
            compileAbortRef.current?.abort();
            setStage('wiki-discover');
          }}
        />
      )}

      {stage === 'wiki-alter' && (
        <WikiAlterStage
          draft={draft}
          setDraft={setDraft}
          milestoneInputs={milestoneInputs}
          setMilestoneInputs={setMilestoneInputs}
          isRippleSyncing={isRippleSyncing}
          onPropagateRipple={handlePropagateRipple}
          safeCover={safeCover}
          isSaving={isSaving}
          editStoryId={editStoryId}
          onSaveStory={handleSaveStory}
        />
      )}

      {stage === 'original-wizard' && (
        <OriginalWizardStage
          draft={draft}
          setDraft={setDraft}
          originalStep={originalStep}
          setOriginalStep={setOriginalStep}
          maxUnlockedStep={maxUnlockedStep}
          setMaxUnlockedStep={setMaxUnlockedStep}
          editStoryId={editStoryId}
          assistingStep={assistingStep}
          onOriginalAssist={handleOriginalAssist}
          onOpenImport={() => setIsImportOpen(true)}
          onTitleMissingError={() => setBannerMsg({ kind: 'error', text: 'Please enter a Story Title first.' })}
          safeCover={safeCover}
          isSaving={isSaving}
          onSaveStory={handleSaveStory}
        />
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
