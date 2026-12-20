'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Heart,
  ExternalLink,
  Pencil,
  Trash2,
  Contact2,
  Plus,
  Play,
} from 'lucide-react';
import '@/app/dashboard.css';
import '@/app/story-studio.css';
import '@/app/studio.css';
import { playableStoryCast, storySignInUrl } from '../../../shared/domain/story-role.js';
import {
  STORY_WRITING_STYLES,
  STORY_OUTPUT_LENGTHS,
  type StoryWritingStyleId,
  type StoryOutputLengthId,
} from '../../../shared/domain/story-style.js';
import { useRouter } from 'next/navigation';
import type { CanonOverride, StoryWithLike } from '@/types/story';
import type { ChatSessionSummary } from '@/types/chat';
import type { UserPersona } from '@/types/persona';
import { api } from '@/lib/api';
import { formatCount } from '@/lib/character-utils';
import { storyChatHref, storyLobbyHref } from '@/lib/routes';
import {
  clearActiveSessionForStory,
  getAvailableProviders,
  resolveSupportedProvider,
  setActiveSessionForStory,
} from '@/lib/chat-utils';
import type { GlmEndpointStatus } from '@/types/api';
import { useAuth } from '@/context/auth-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { FormField } from '@/components/ui/form-field';

const STRICTNESS_OPTIONS = [
  {
    id: 'faithful' as const,
    title: 'Faithful',
    desc: 'Follows wiki canon & creator overrides closely unless you directly intervene.',
  },
  {
    id: 'butterfly' as const,
    title: 'Butterfly Effect',
    desc: 'Starts from canon + creator overrides, then ripples dynamically from your actions.',
  },
  {
    id: 'au' as const,
    title: 'Full AU',
    desc: 'Freeform alternate universe — any canon trajectory can break immediately.',
  },
];

function safeImageSrc(src?: string | null, fallback = '/favicon.svg'): string {
  const val = String(src || '').trim();
  if (!val) return fallback;
  if (/^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val)) {
    return val;
  }
  return fallback;
}

function makeLobbyOverrideId(): string {
  return `sov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function StoryLobby({ storyId }: { storyId: string }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { accountPreferences, hydrated: prefsHydrated } = useUserPreferences();
  const isAdmin = user?.role === 'admin';
  const appliedDefaultsRef = useRef(false);

  const [story, setStory] = useState<StoryWithLike | null>(null);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [existingSessions, setExistingSessions] = useState<ChatSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [startingArcId, setStartingArcId] = useState<string>('');
  const [playerRoleType, setPlayerRoleType] = useState<'oc' | 'canon'>('oc');
  const [canonCastId, setCanonCastId] = useState<string>('');
  const [canonStrictness, setCanonStrictness] = useState<'faithful' | 'butterfly' | 'au'>('butterfly');
  const [openingHookIndex, setOpeningHookIndex] = useState<number>(0);
  const [personaId, setPersonaId] = useState<string>('');
  const [provider, setProvider] = useState<string>(() =>
    resolveSupportedProvider(accountPreferences.storyDefaults.defaultProvider, isAdmin)
  );
  const [writingStyle, setWritingStyle] = useState<StoryWritingStyleId>(
    accountPreferences.storyDefaults.writingStyle
  );
  const [outputLength, setOutputLength] = useState<StoryOutputLengthId>(
    accountPreferences.storyDefaults.outputLength
  );
  const [glmStatus, setGlmStatus] = useState<GlmEndpointStatus | null>(null);
  const [sessionOverrides, setSessionOverrides] = useState<CanonOverride[]>([]);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isDeletingStory, setIsDeletingStory] = useState(false);

  const loadLobby = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [storyRes, personasRes, sessionsRes] = await Promise.all([
        api.getStory(storyId),
        user ? api.getPersonas().catch(() => [] as UserPersona[]) : Promise.resolve([] as UserPersona[]),
        user ? api.getChatSessions().catch(() => [] as ChatSessionSummary[]) : Promise.resolve([] as ChatSessionSummary[]),
      ]);
      const loaded = storyRes?.story;
      if (!loaded?.id) throw new Error('Story not found.');
      setStory(loaded);
      setPersonas(Array.isArray(personasRes) ? personasRes : []);
      setExistingSessions(Array.isArray(sessionsRes) ? sessionsRes : []);

      const defaultPersona = (Array.isArray(personasRes) ? personasRes : []).find((p) => p.isDefault) || personasRes?.[0];
      if (defaultPersona?.id) setPersonaId(defaultPersona.id);
      if (Array.isArray(loaded.arcs) && loaded.arcs[0]?.id) setStartingArcId(loaded.arcs[0].id);
      const castList = Array.isArray(loaded.cast) ? loaded.cast : [];
      const requested = new URLSearchParams(window.location.search).get('playAs');
      const role = loaded.originType === 'wiki' && playableStoryCast(castList).find(member => member.id === requested);
      setPlayerRoleType(role ? 'canon' : 'oc');
      setCanonCastId(role ? role.id : '');
      setOpeningHookIndex(0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load story.');
    } finally {
      setLoading(false);
    }
  }, [storyId, user]);

  useEffect(() => {
    if (!authLoading) {
      loadLobby();
    }
  }, [authLoading, loadLobby]);

  useEffect(() => {
    if (!prefsHydrated || appliedDefaultsRef.current) return;
    appliedDefaultsRef.current = true;
    const defaults = accountPreferences.storyDefaults;
    setProvider(resolveSupportedProvider(defaults.defaultProvider, isAdmin));
    setWritingStyle(defaults.writingStyle);
    setOutputLength(defaults.outputLength);
  }, [prefsHydrated, accountPreferences.storyDefaults, isAdmin]);

  useEffect(() => {
    if (!isAdmin) {
      setGlmStatus(null);
      return;
    }
    let cancelled = false;
    api.getColabGlmStatus({ silent: true })
      .then((status) => {
        if (!cancelled) setGlmStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  if (loading || authLoading) {
    return (
      <div className="content-container story-lobby-page atlas-workspace">
        <div className="double-bezel-shell">
          <div className="double-bezel-core studio-card">
            <p className="hint" role="status">Loading Story World configuration...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !story) {
    return (
      <div className="content-container story-lobby-page atlas-workspace">
        <div className="story-inline-alert" role="alert">
          <span>{error || 'Story not found.'}</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="btn-secondary btn-sm" onClick={loadLobby}>
              Try Again
            </button>
            <Link href="/stories" className="btn-ghost btn-sm">
              Back to Stories
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isWiki = story.originType === 'wiki';
  const arcs = Array.isArray(story.arcs) ? story.arcs : [];
  const selectedArc = arcs.find((a) => a.id === startingArcId) || arcs[0] || null;
  const hooks = Array.isArray(story.startingHooks) && story.startingHooks.length
    ? story.startingHooks
    : [{ id: 'hook_default', title: 'Opening Scene', summary: story.tagline || '', openingScene: story.worldPremise || '', activeCastNames: [] }];
  const selectedHook = hooks[openingHookIndex] || hooks[0];
  const cast = Array.isArray(story.cast) ? story.cast : [];
  const playableCast = playableStoryCast(cast);
  const creatorOverrides = Array.isArray(story.canonOverrides) ? story.canonOverrides : [];
  const canModify = Boolean(user && (user.role === 'admin' || (story.ownerUserId && story.ownerUserId === user.id)));
  const safeCover = safeImageSrc(story.coverImage, '/favicon.svg');
  const wikiUrlSafe = story.wikiSourceUrl && /^https?:\/\//i.test(story.wikiSourceUrl) ? story.wikiSourceUrl : '';

  const storySessions = existingSessions.filter(
    (s) => (s.mode === 'story' || (!s.characterId && Boolean(s.storyId))) && s.storyId === story.id
  );

  const selectedCanon = playableCast.find((c) => c.id === canonCastId) || null;
  const selectedPersona = personas.find((p) => p.id === personaId) || null;
  const roleLabel =
    isWiki && playerRoleType === 'canon'
      ? selectedCanon ? `Canon: ${selectedCanon.name}` : 'Select Canon Character'
      : `OC: ${selectedPersona?.name || 'Default Traveler'}`;

  const getArcOverridesCount = (arc: typeof arcs[number]) => {
    const milestones = new Set((arc.canonMilestones || []).map((m) => String(m || '').trim()));
    return creatorOverrides.filter((ov) => {
      if (ov.note && ov.note.trim() === String(arc.title || '').trim()) return true;
      return milestones.has(String(ov.target || '').trim());
    }).length;
  };

  const getMilestoneOverride = (milestoneText: string) => {
    const target = String(milestoneText || '').trim();
    return creatorOverrides.find(
      (ov) => (ov.type === 'delete_event' || ov.type === 'alter_event') && String(ov.target || '').trim() === target
    ) || null;
  };

  const handleToggleLike = async () => {
    if (!user) {
      router.push(storySignInUrl(storyLobbyHref(story.id), playerRoleType === 'canon' ? canonCastId : null));
      return;
    }
    try {
      const res = await api.toggleStoryLike(story.id);
      setStory((prev) =>
        prev ? { ...prev, likes: Number(res?.likes ?? prev.likes), isLiked: Boolean(res?.liked) } : prev
      );
    } catch {
      setActionMsg('Could not update like right now.');
    }
  };

  const handleDeleteStory = async () => {
    if (isDeletingStory || !window.confirm(`Delete "${story.title}" and all its cast & lorebooks?`)) return;
    setIsDeletingStory(true);
    try {
      await api.deleteStory(story.id);
      router.push('/stories');
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to delete story.');
      setIsDeletingStory(false);
    }
  };

  const handleDeleteSession = async (sid: string) => {
    if (!window.confirm('Delete this saved playthrough?')) return;
    try {
      await api.deleteChatSession(sid);
      clearActiveSessionForStory(story.id, sid);
      setExistingSessions((prev) => prev.filter((s) => s.id !== sid));
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : 'Could not delete playthrough.');
    }
  };

  const handleLaunchStory = async () => {
    if (isLaunching) return;
    if (!user) {
      router.push(storySignInUrl(storyLobbyHref(story.id), playerRoleType === 'canon' ? canonCastId : null));
      return;
    }
    if (isWiki && playerRoleType === 'canon' && !canonCastId) {
      setActionMsg('Please select a canon character to step into, or switch to Custom OC.');
      return;
    }

    setActionMsg(null);
    setIsLaunching(true);
    try {
      const cleanSessionOverrides = sessionOverrides
        .map((ov) => ({
          ...ov,
          target: String(ov.target || '').trim(),
          replacement: String(ov.replacement || '').trim(),
          note: String(ov.note || '').trim(),
        }))
        .filter((ov) => ov.target || ov.replacement);

      const res = await api.createStorySession(story.id, {
        personaId: playerRoleType === 'oc' ? personaId || undefined : undefined,
        provider: resolveSupportedProvider(provider || 'gemini', isAdmin),
        writingStyle,
        outputLength,
        thinkingDepth: accountPreferences.storyDefaults.thinkingDepth,
        directorEffort: accountPreferences.storyDefaults.directorEffort,
        ...(accountPreferences.storyDefaults.globalUserNote
          ? { userNote: accountPreferences.storyDefaults.globalUserNote }
          : {}),
        ...(isWiki
          ? {
              startingArcId: selectedArc?.id || undefined,
              playerRoleType,
              canonCastId: playerRoleType === 'canon' ? canonCastId : undefined,
              canonStrictness,
              sessionOverrides: cleanSessionOverrides,
            }
          : {
              playerRoleType: 'oc',
              openingHookIndex,
            }),
      });
      if (!res?.session?.id) throw new Error('Story session could not be initialized.');
      setActiveSessionForStory(story.id, res.session.id);
      router.push(storyChatHref(story.id, res.session.id));
    } catch (err: unknown) {
      setActionMsg(err instanceof Error ? err.message : 'Could not start story session.');
      setIsLaunching(false);
    }
  };

  return (
    <div className="content-container story-lobby-page atlas-workspace">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', gap: '12px', flexWrap: 'wrap' }}>
        <Link href="/stories" className="btn-ghost btn-sm">
          <ArrowLeft size="1em" strokeWidth={1.6} aria-hidden="true" />
          <span>Back to Stories</span>
        </Link>
        {actionMsg && (
          <div className="story-inline-alert" role="alert" style={{ padding: '8px 12px' }}>
            <span>{actionMsg}</span>
          </div>
        )}
      </div>

      {/* Hero Overview */}
      <section className={`story-lobby-hero ${isWiki ? 'is-wiki' : ''}`} aria-label="Story Overview">
        <div className="story-lobby-cover">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={safeCover}
            alt={story.title}
            width={220}
            height={280}
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = '/favicon.svg';
            }}
          />
        </div>

        <div className="story-lobby-hero-copy">
          <div>
            <div className="story-lobby-badges" style={{ marginBottom: '10px' }}>
              <span className={`story-origin-badge ${isWiki ? 'is-wiki' : 'is-original'}`}>
                {isWiki ? 'Wiki Universe' : 'Original Story'}
              </span>
              {story.visibility === 'draft' && <span className="mono-tag">Draft</span>}
              <span className="mono-tag">By {story.creator || '@community'}</span>
              <span className="mono-tag">{formatCount(story.interactions || 0)} plays</span>
              <span className="mono-tag">{cast.length} cast</span>
            </div>
            <h1 className="view-title" style={{ margin: '0 0 8px' }}>{story.title}</h1>
            <p className="view-subtitle" style={{ margin: '0 0 12px' }}>
              {story.tagline || story.worldPremise || 'Enter this universe and shape its unfolding scenes.'}
            </p>
            <div className="cai-card-tags" style={{ marginBottom: '8px' }}>
              {(Array.isArray(story.genreTags) ? story.genreTags : []).map((t) => (
                <span className="tag-badge" key={t}>{t}</span>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-pressed={Boolean(story.isLiked)}
              onClick={handleToggleLike}
            >
              <Heart size="1em" strokeWidth={1.6} fill={story.isLiked ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>Like ({formatCount(story.likes || 0)})</span>
            </button>
            {wikiUrlSafe && (
              <a href={wikiUrlSafe} target="_blank" rel="noopener noreferrer" className="btn-ghost btn-sm">
                <ExternalLink size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Wiki Source</span>
              </a>
            )}
            {canModify && (
              <>
                <Link href={`/stories/create?id=${encodeURIComponent(story.id)}`} className="btn-secondary btn-sm">
                  <Pencil size="1em" strokeWidth={1.6} aria-hidden="true" />
                  <span>Edit Story</span>
                </Link>
                <button
                  type="button"
                  className="btn-ghost btn-sm story-delete-btn"
                  disabled={isDeletingStory}
                  onClick={handleDeleteStory}
                >
                  <Trash2 size="1em" strokeWidth={1.6} aria-hidden="true" />
                  <span>{isDeletingStory ? 'Deleting...' : 'Delete'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {isWiki && (
        <section className="story-role-section" aria-labelledby="story-role-title">
          <h2 id="story-role-title">Play as</h2>
          <div className="story-role-shelf" role="radiogroup" aria-labelledby="story-role-title">
            <label className="story-role-option">
              <input type="radio" name="story-role" value="" checked={playerRoleType === 'oc'} onChange={() => setPlayerRoleType('oc')} />
              <span className="story-role-portrait story-role-persona" aria-hidden="true"><Contact2 size="1em" strokeWidth={1.6} /></span>
              <span>Custom persona</span>
            </label>
            {playableCast.map(member => (
              <label key={member.id} className="story-role-option">
                <input type="radio" name="story-role" value={member.id} checked={playerRoleType === 'canon' && canonCastId === member.id}
                  onChange={() => { setCanonCastId(member.id); setPlayerRoleType('canon'); }} />
                {member.avatar ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="story-role-portrait" src={safeImageSrc(member.avatar)} alt="" width={64} height={64} onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = '/favicon.svg'; }} />
                  </>
                ) : (
                  <span className="story-role-portrait story-role-persona" aria-hidden="true">{member.name.slice(0, 1)}</span>
                )}
                <span>{member.name}</span>
              </label>
            ))}
          </div>
          {playerRoleType === 'oc' && (
            <PersonaSelectBlock userSignedIn={Boolean(user)} personas={personas} personaId={personaId} onChange={setPersonaId} />
          )}
        </section>
      )}
      <div className="story-lobby-grid">
        {/* Left Setup Column (Diverges by Wiki vs Original) */}
        <div className="studio-left-col">
          {isWiki ? (
            <>
              {/* Starting Canon Arc */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row">
                    <h2 className="card-heading">Starting Canon Arc</h2>
                    <span className="mono-tag">{arcs.length} {arcs.length === 1 ? 'Arc' : 'Arcs'}</span>
                  </div>
                  <p className="card-hint">
                    Choose where on the timeline your playthrough begins. Creator canon overrides are highlighted.
                  </p>

                  {arcs.length === 0 ? (
                    <p className="hint">This universe opens directly from the world premise.</p>
                  ) : (
                    <div className="lobby-choice-grid">
                      {arcs.map((arc) => {
                        const isSelected = selectedArc?.id === arc.id;
                        const ovCount = getArcOverridesCount(arc);
                        return (
                          <button
                            key={arc.id}
                            type="button"
                            className="lobby-choice-card"
                            aria-pressed={isSelected}
                            onClick={() => setStartingArcId(arc.id)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                              <strong style={{ color: 'var(--text-primary)', fontSize: '.94rem' }}>{arc.title}</strong>
                              {ovCount > 0 && <span className="lobby-arc-override-tag">{ovCount} altered</span>}
                            </div>
                            <span style={{ fontSize: '.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                              {(arc.summary || '').slice(0, 140)}
                            </span>
                            {Array.isArray(arc.activeCastNames) && arc.activeCastNames.length > 0 && (
                              <span className="mono-tag" style={{ marginTop: 'auto' }}>
                                Cast: {arc.activeCastNames.slice(0, 3).join(', ')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {selectedArc && (
                    <div className="atlas-section" style={{ paddingTop: '12px' }}>
                      <div className="mono-tag" style={{ marginBottom: '6px' }}>SELECTED ARC TIMELINE</div>
                      {selectedArc.startingScene && (
                        <p style={{ fontSize: '.84rem', color: 'var(--text-secondary)', margin: '0 0 10px' }}>
                          {selectedArc.startingScene}
                        </p>
                      )}
                      {Array.isArray(selectedArc.canonMilestones) && selectedArc.canonMilestones.length > 0 && (
                        <ul style={{ margin: 0, paddingLeft: '18px', display: 'grid', gap: '5px', fontSize: '.8rem', color: 'var(--text-secondary)' }}>
                          {selectedArc.canonMilestones.map((m, mIdx) => {
                            const ov = getMilestoneOverride(m);
                            if (ov?.type === 'delete_event') {
                              return (
                                <li key={mIdx}>
                                  <span style={{ textDecoration: 'line-through', opacity: 0.6 }}>{m}</span> &rarr;{' '}
                                  <strong style={{ color: 'var(--danger)' }}>{ov.replacement || 'Erased'}</strong>
                                </li>
                              );
                            }
                            if (ov?.type === 'alter_event') {
                              return (
                                <li key={mIdx}>
                                  <strong style={{ color: 'var(--warning)' }}>Rewritten:</strong> {ov.replacement || m}
                                </li>
                              );
                            }
                            return <li key={mIdx}>{m}</li>;
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Canon Strictness */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row">
                    <h2 className="card-heading">Canon Strictness</h2>
                  </div>
                  <div className="lobby-strictness-pills" role="group" aria-label="Canon Strictness">
                    {STRICTNESS_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className="lobby-choice-card"
                        aria-pressed={canonStrictness === opt.id}
                        onClick={() => setCanonStrictness(opt.id)}
                      >
                        <strong style={{ color: 'var(--text-primary)', fontSize: '.9rem' }}>{opt.title}</strong>
                        <span style={{ fontSize: '.78rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                          {opt.desc}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Personal What-If Rules */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                    <h2 className="card-heading">Personal &ldquo;What-If&rdquo; Rules</h2>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() =>
                        setSessionOverrides((prev) => [
                          ...prev,
                          {
                            id: makeLobbyOverrideId(),
                            type: 'alter_relationship',
                            target: cast[0]?.name || '',
                            replacement: '',
                            note: 'Player session override',
                          },
                        ])
                      }
                    >
                      <Plus size="1em" strokeWidth={1.6} aria-hidden="true" />
                      <span>Add What-If Rule</span>
                    </button>
                  </div>
                  <p className="card-hint">
                    Add private twists just for this playthrough (e.g., &ldquo;User is Kana&apos;s husband&rdquo; or &ldquo;Ai survived&rdquo;). These never overwrite the creator&apos;s story.
                  </p>

                  <div className="lobby-session-overrides">
                    {sessionOverrides.length === 0 ? (
                      <p className="hint" style={{ margin: 0 }}>No personal playthrough overrides added.</p>
                    ) : (
                      sessionOverrides.map((ov, idx) => (
                        <div className="canon-truth-card" key={ov.id}>
                          <div className="story-editor-item-head">
                            <span className="mono-tag">Personal Override #{idx + 1}</span>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => setSessionOverrides((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              Remove
                            </button>
                          </div>
                          <div className="form-row-2col">
                            <FormField label="Rule Type" variant="studio" style={{ margin: 0 }}>
                              {({ id }) => (
                                <div className="select-wrap">
                                  <select
                                    id={id}
                                    className="select-control"
                                    value={ov.type}
                                    onChange={(e) => {
                                      const nextType = e.target.value as CanonOverride['type'];
                                      setSessionOverrides((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, type: nextType } : item))
                                      );
                                    }}
                                  >
                                    <option value="alter_relationship">Alter Relationship</option>
                                    <option value="add_fact">Add World Fact</option>
                                    <option value="alter_event">Rewrite Canon Event</option>
                                    <option value="delete_event">Erase Canon Event</option>
                                  </select>
                                </div>
                              )}
                            </FormField>
                            <FormField label="Target" variant="studio" style={{ margin: 0 }}>
                              {({ id }) => (
                                <input
                                  id={id}
                                  type="text"
                                  className="form-input"
                                  value={ov.target}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setSessionOverrides((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, target: val } : item))
                                    );
                                  }}
                                  placeholder="Character or event"
                                />
                              )}
                            </FormField>
                          </div>
                          <FormField label="Truth for This Playthrough" variant="studio" style={{ margin: 0 }}>
                            {({ id }) => (
                              <input
                                id={id}
                                type="text"
                                className="form-input"
                                value={ov.replacement}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSessionOverrides((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, replacement: val } : item))
                                  );
                                }}
                                placeholder="What is true in your run..."
                              />
                            )}
                          </FormField>
                        </div>
                      ))
                    )}
                  </div>

                  {creatorOverrides.length > 0 && (
                    <div className="atlas-section" style={{ paddingTop: '12px' }}>
                      <div className="mono-tag" style={{ marginBottom: '6px' }}>
                        CREATOR CANON OVERRIDES ALREADY ACTIVE ({creatorOverrides.length})
                      </div>
                      <ul style={{ margin: 0, paddingLeft: '18px', display: 'grid', gap: '4px', fontSize: '.8rem', color: 'var(--text-secondary)' }}>
                        {creatorOverrides.map((ov) => (
                          <li key={ov.id || ov.target}>
                            <strong>{ov.type}:</strong> {ov.replacement || ov.target}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* 1. Original Opening Hooks */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row">
                    <h2 className="card-heading">1. Choose Opening Scenario</h2>
                    <span className="mono-tag">{hooks.length} {hooks.length === 1 ? 'Hook' : 'Hooks'}</span>
                  </div>
                  <div className="lobby-choice-grid">
                    {hooks.map((hook, idx) => (
                      <button
                        key={hook.id || idx}
                        type="button"
                        className="lobby-choice-card"
                        aria-pressed={openingHookIndex === idx}
                        onClick={() => setOpeningHookIndex(idx)}
                      >
                        <strong style={{ color: 'var(--text-primary)', fontSize: '.94rem' }}>
                          {hook.title || `Hook ${idx + 1}`}
                        </strong>
                        <span style={{ fontSize: '.8rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                          {hook.summary || 'Start here.'}
                        </span>
                        {Array.isArray(hook.activeCastNames) && hook.activeCastNames.length > 0 && (
                          <span className="mono-tag" style={{ marginTop: 'auto' }}>
                            Cast: {hook.activeCastNames.slice(0, 3).join(', ')}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {selectedHook?.openingScene && (
                    <div className="atlas-section" style={{ paddingTop: '12px' }}>
                      <div className="mono-tag" style={{ marginBottom: '6px' }}>OPENING SCENE PREVIEW</div>
                      <p style={{ fontSize: '.86rem', color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 }}>
                        {selectedHook.openingScene}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 2. Persona */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row">
                    <h2 className="card-heading">2. Choose Your Persona</h2>
                  </div>
                  <PersonaSelectBlock
                    userSignedIn={Boolean(user)}
                    personas={personas}
                    personaId={personaId}
                    onChange={setPersonaId}
                  />
                </div>
              </div>

              {/* 3. Cast & World Rules Dossier */}
              <div className="double-bezel-shell">
                <div className="double-bezel-core studio-card">
                  <div className="card-header-row">
                    <h2 className="card-heading">3. World Rules &amp; Cast Dossier</h2>
                    <span className="mono-tag">
                      {cast.length} Cast · {Array.isArray(story.lorebooks) ? story.lorebooks.length : 0} Lore
                    </span>
                  </div>
                  {story.worldPremise && (
                    <p style={{ fontSize: '.88rem', color: 'var(--text-primary)', margin: '0 0 8px' }}>
                      {story.worldPremise}
                    </p>
                  )}
                  {story.worldRules && (
                    <p className="hint" style={{ margin: '0 0 12px' }}>
                      <strong>World Rules:</strong> {story.worldRules}
                    </p>
                  )}
                  {cast.length === 0 ? (
                    <p className="hint">No cast members defined.</p>
                  ) : (
                    <div className="lobby-cast-grid-readonly">
                      {cast.map((c) => {
                        const avatarSrc = safeImageSrc(
                          c.avatar,
                          `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(c.name)}`
                        );
                        return (
                          <div className="lobby-cast-dossier" key={c.id}>
                            <div className="lobby-cast-dossier-head">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={avatarSrc}
                                alt={c.name}
                                width={44}
                                height={44}
                                onError={(e) => {
                                  e.currentTarget.onerror = null;
                                  e.currentTarget.src = '/favicon.svg';
                                }}
                              />
                              <div style={{ minWidth: 0 }}>
                                <strong style={{ display: 'block', color: 'var(--text-primary)', fontSize: '.88rem' }}>
                                  {c.name}
                                </strong>
                                <span className="mono-tag">{c.roleTier || 'supporting'}</span>
                              </div>
                            </div>
                            <p style={{ margin: 0, fontSize: '.78rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                              {(c.motivation || c.personality || '').slice(0, 140)}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Right Sticky Launch Setup */}
        <div className="studio-right-col">
          <div className="double-bezel-shell sticky-preview-shell">
            <div className="double-bezel-core studio-card">
              <div className="card-header-row">
                <h2 className="card-heading">Launch Setup</h2>
                <span className={`story-origin-badge ${isWiki ? 'is-wiki' : 'is-original'}`}>
                  {isWiki ? 'Wiki' : 'Original'}
                </span>
              </div>

              <div className="lobby-summary-list">
                <div className="lobby-summary-row">
                  <span>{isWiki ? 'Starting Arc' : 'Opening Hook'}</span>
                  <strong>{isWiki ? selectedArc?.title || 'World Opening' : selectedHook?.title || 'Opening Scene'}</strong>
                </div>
                <div className="lobby-summary-row">
                  <span>Your Identity</span>
                  <strong>{roleLabel}</strong>
                </div>
                {isWiki && (
                  <>
                    <div className="lobby-summary-row">
                      <span>Strictness</span>
                      <strong>{STRICTNESS_OPTIONS.find((o) => o.id === canonStrictness)?.title || canonStrictness}</strong>
                    </div>
                    <div className="lobby-summary-row">
                      <span>Personal What-Ifs</span>
                      <strong>{sessionOverrides.filter((o) => o.target.trim() || o.replacement.trim()).length}</strong>
                    </div>
                  </>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="lobbyProviderSelect">AI Engine</label>
                <div className="select-wrap">
                  <select
                    className="select-control"
                    id="lobbyProviderSelect"
                    value={resolveSupportedProvider(provider, isAdmin)}
                    onChange={(e) => setProvider(resolveSupportedProvider(e.target.value, isAdmin))}
                  >
                    {getAvailableProviders(isAdmin).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.id === 'colab_glm'
                          ? `${p.label} · ${glmStatus?.online ? `● Online (${glmStatus.quantTier || '3.05'} bpw)` : '○ Offline'}`
                          : p.label}
                      </option>
                    ))}
                  </select>
                </div>
                {isAdmin && (
                  <div style={{ marginTop: '6px', fontSize: '.74rem', color: glmStatus?.online ? '#34d399' : 'var(--text-muted)' }}>
                    {glmStatus?.online
                      ? `● Colab G4 Online (${glmStatus.quantTier || '3.05'} bpw)`
                      : '○ Colab G4 Offline'}
                  </div>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="lobbyWritingStyleSelect">Writing Style</label>
                <div className="select-wrap">
                  <select
                    className="select-control"
                    id="lobbyWritingStyleSelect"
                    value={writingStyle}
                    onChange={(e) => setWritingStyle(e.target.value as StoryWritingStyleId)}
                  >
                    {STORY_WRITING_STYLES.map((style) => (
                      <option key={style.id} value={style.id}>
                        {style.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="lobbyOutputLengthSelect">Output Length</label>
                <div className="select-wrap">
                  <select
                    className="select-control"
                    id="lobbyOutputLengthSelect"
                    value={outputLength}
                    onChange={(e) => setOutputLength(e.target.value as StoryOutputLengthId)}
                  >
                    {STORY_OUTPUT_LENGTHS.map((len) => (
                      <option key={len.id} value={len.id}>
                        {len.multiplierLabel} · {len.label} (~{len.targetWords}w)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                className="btn-island"
                id="btnLaunchStory"
                style={{ width: '100%', justifyContent: 'center' }}
                disabled={isLaunching}
                onClick={handleLaunchStory}
              >
                <span>{isLaunching ? 'Starting Story...' : 'Enter Story'}</span>
                <span className="btn-island-icon" aria-hidden="true">
                  <Play size="1em" strokeWidth={1.6} />
                </span>
              </button>

              {storySessions.length > 0 && (
                <div className="atlas-section" style={{ paddingTop: '12px' }}>
                  <div className="mono-tag" style={{ marginBottom: '8px' }}>
                    RESUME EXISTING PLAYTHROUGHS ({storySessions.length})
                  </div>
                  <div className="lobby-resume-list">
                    {storySessions.slice(0, 6).map((sess) => (
                      <div className="lobby-resume-item" key={sess.id}>
                        <Link
                          href={storyChatHref(story.id, sess.id)}
                          style={{ textDecoration: 'none', color: 'inherit', minWidth: 0, flex: 1 }}
                        >
                          <div style={{ fontSize: '.82rem', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {sess.storyTitle || sess.title || story.title}
                          </div>
                          <div style={{ fontSize: '.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {(sess.lastMessage || 'Continue playthrough...').replace(/\*/g, '').slice(0, 60)}
                          </div>
                        </Link>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Delete playthrough"
                          aria-label="Delete playthrough"
                          onClick={() => handleDeleteSession(sess.id)}
                        >
                          <Trash2 size="1em" strokeWidth={1.6} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PersonaSelectBlock({
  userSignedIn,
  personas,
  personaId,
  onChange,
}: {
  userSignedIn: boolean;
  personas: UserPersona[];
  personaId: string;
  onChange: (id: string) => void;
}) {
  if (!userSignedIn) {
    return (
      <p className="hint" style={{ margin: '6px 0 0' }}>
        Sign in when launching to select one of your custom personas.
      </p>
    );
  }
  if (personas.length === 0) {
    return (
      <p className="hint" style={{ margin: '6px 0 0' }}>
        Default Traveler persona will be used.{' '}
        <Link href="/personas" style={{ color: 'var(--accent)' }}>Create a Persona &rarr;</Link>
      </p>
    );
  }
  return (
    <div className="form-group" style={{ margin: '8px 0 0' }}>
      <label htmlFor="lobbyPersonaSelect">Active Persona</label>
      <div className="select-wrap">
        <select
          className="select-control"
          id="lobbyPersonaSelect"
          value={personaId}
          onChange={(e) => onChange(e.target.value)}
        >
          {personas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}{p.isDefault ? ' (Default)' : ''}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
