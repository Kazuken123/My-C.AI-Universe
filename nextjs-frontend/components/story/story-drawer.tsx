'use client';

import React, { useState, useEffect, useId } from 'react';
import Link from 'next/link';
import {
  X,
  Compass,
  SlidersHorizontal,
  Zap,
  GitBranch,
  Route,
  Pin,
  Clapperboard,
  Database,
} from 'lucide-react';
import type { StoryMemoryItem, StoryNarrativeState, StoryNpcRelationState, StorySessionConfig, StoryWithLike } from '@/types/story';
import type { ChatSession } from '@/types/chat';
import { api } from '@/lib/api';
import { storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { Tabs, TabList, Tab, TabPanel } from '@/components/ui/tabs';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { InlineRoleplayText } from '@/components/chat/inline-roleplay-text';
import { safeStoryImgSrc } from './story-studio-editors';
import {
  STORY_WRITING_STYLES,
  STORY_WRITING_STYLE_BY_ID,
  STORY_OUTPUT_LENGTHS,
  STORY_THINKING_DEPTHS,
  MAX_STORY_USER_NOTE_CHARS,
  normalizeStoryWritingStyle,
  normalizeStoryOutputLength,
  normalizeStoryThinkingDepth,
  resolveEffectiveStoryThinkingDepth,
  type StoryWritingStyleId,
  type StoryOutputLengthId,
  type StoryThinkingDepthId,
} from '../../../shared/domain/story-style.js';

const DIRECTOR_EFFORT_OPTIONS = [
  { id: 'off' as const, label: 'Off' },
  { id: 'low' as const, label: 'Low' },
  { id: 'medium' as const, label: 'Medium' },
  { id: 'high' as const, label: 'High' },
];

export type StoryDrawerTab = 'cast' | 'events' | 'memories' | 'style';

export interface StoryDrawerProps {
  open: boolean;
  initialTab?: StoryDrawerTab;
  story: StoryWithLike;
  session: ChatSession;
  storyState: StoryNarrativeState | null;
  onClose: () => void;
  onPrefillSummon: (name: string) => void;
  onStoryConfigUpdated?: (nextConfig: StorySessionConfig, updatedAt?: string) => void;
}

export function StoryDrawer({
  open,
  initialTab = 'cast',
  story,
  session,
  storyState,
  onClose,
  onPrefillSummon,
  onStoryConfigUpdated,
}: StoryDrawerProps) {
  const titleId = useId();
  const { user } = useAuth();
  const [tab, setTab] = useState<StoryDrawerTab>(initialTab);
  const [memories, setMemories] = useState<StoryMemoryItem[]>([]);
  const [loadingMemories, setLoadingMemories] = useState(false);

  const [draftStyle, setDraftStyle] = useState<StoryWritingStyleId>('default');
  const [draftLength, setDraftLength] = useState<StoryOutputLengthId>('default');
  const [draftThinking, setDraftThinking] = useState<StoryThinkingDepthId>('off');
  const [draftEffort, setDraftEffort] = useState<'off' | 'low' | 'medium' | 'high'>('medium');
  const [draftUserNote, setDraftUserNote] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!open) return;
    const cfg = session?.storyConfig || {};
    const len = normalizeStoryOutputLength(cfg.outputLength);
    setDraftStyle(normalizeStoryWritingStyle(cfg.writingStyle));
    setDraftLength(len);
    setDraftThinking(resolveEffectiveStoryThinkingDepth(len, normalizeStoryThinkingDepth(cfg.thinkingDepth)));
    const eff = cfg.directorEffort;
    setDraftEffort(eff === 'off' || eff === 'low' || eff === 'medium' || eff === 'high' ? eff : 'medium');
    setDraftUserNote(typeof cfg.userNote === 'string' ? cfg.userNote : '');
    setSettingsStatus(null);
  }, [open, session?.id, session?.storyConfig]);

  useEffect(() => {
    if (!open || !session?.id) return;
    let active = true;
    setLoadingMemories(true);
    api
      .getStoryMemories(session.id)
      .then((res) => {
        if (active) setMemories(Array.isArray(res?.memories) ? res.memories : []);
      })
      .catch(() => {
        if (active) setMemories([]);
      })
      .finally(() => {
        if (active) setLoadingMemories(false);
      });
    return () => {
      active = false;
    };
  }, [open, session?.id, session?.messages?.length]);

  const st: Partial<StoryNarrativeState> = open ? (storyState || session?.narrativeState?.story || {}) : {};
  const cast = Array.isArray(story.cast) ? story.cast : [];
  const presentIds = Array.isArray(st.presentCastIds) ? st.presentCastIds : [];
  const presentNames = Array.isArray(st.presentCastNames) ? st.presentCastNames : [];
  const npcRelations = (st.npcRelations && typeof st.npcRelations === 'object' ? st.npcRelations : {}) as Record<
    string,
    StoryNpcRelationState
  >;

  const isPresent = (m: { id?: string; name?: string }) =>
    Boolean(
      (m.id && presentIds.includes(m.id)) ||
        presentNames.some((n) => String(n).toLowerCase() === String(m.name || '').toLowerCase())
    );

  const sortedCast = [...cast].sort((a, b) => Number(isPresent(b)) - Number(isPresent(a)));
  const canEdit = Boolean(user && (user.role === 'admin' || user.id === story.ownerUserId));

  const activeEvents = Array.isArray(st.activeEvents) ? st.activeEvents : [];
  const allOverrides = [
    ...(Array.isArray(story.canonOverrides) ? story.canonOverrides : []).map((o) => ({ ...o, scope: 'Universe' })),
    ...(Array.isArray(session?.storyConfig?.sessionOverrides) ? session.storyConfig!.sessionOverrides! : []).map(
      (o) => ({ ...o, scope: 'Session' })
    ),
  ];

  const arcs = Array.isArray(story.arcs) ? story.arcs : [];
  const activeArc = arcs.find((a) => a.id === (st.arcId || session?.storyConfig?.startingArcId)) || arcs[0];
  const triggered = Array.isArray(st.triggeredMilestones) ? st.triggeredMilestones : [];
  const pinnedMsgs = (session?.messages || []).filter((m) => m.isPinned);
  const directorBeats = (session?.messages || [])
    .filter((m) => m.metadata?.directorBeat?.beatType && m.metadata.directorBeat.beatType !== 'none')
    .slice(-8)
    .reverse();

  const selectedStylePreset = STORY_WRITING_STYLE_BY_ID[draftStyle] || STORY_WRITING_STYLE_BY_ID.default;
  const effectiveDraftThinking = resolveEffectiveStoryThinkingDepth(draftLength, draftThinking);

  const handleSelectLength = (nextLen: StoryOutputLengthId) => {
    setDraftLength(nextLen);
    if (nextLen === 'default') {
      setDraftThinking('off');
    }
    setSettingsStatus(null);
  };

  const handleSelectThinking = (nextDepth: StoryThinkingDepthId) => {
    if (nextDepth !== 'off' && draftLength === 'default') {
      setDraftLength('1.5x');
    }
    setDraftThinking(nextDepth);
    setSettingsStatus(null);
  };

  const handleSaveSettings = async () => {
    if (!session?.id || savingSettings) return;
    setSavingSettings(true);
    setSettingsStatus(null);
    try {
      const res = await api.updateStoryConfig(session.id, {
        writingStyle: draftStyle,
        outputLength: draftLength,
        thinkingDepth: effectiveDraftThinking,
        directorEffort: draftEffort,
        userNote: draftUserNote,
      });
      if (res?.storyConfig) {
        onStoryConfigUpdated?.(res.storyConfig, res.updatedAt);
      }
      setSettingsStatus({ kind: 'saved', text: 'Story settings saved.' });
    } catch (err: unknown) {
      setSettingsStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save story settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <ModalDialog
      isOpen={open}
      onClose={onClose}
      variant="drawer"
      labelledBy={titleId}
      style={{ padding: '1rem' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '.65rem', minWidth: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={safeStoryImgSrc(story.coverImage)}
            alt={story.title}
            style={{ width: '40px', height: '40px', borderRadius: '.5rem', objectFit: 'cover' }}
          />
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              {story.title}
            </h2>
            <span className="mono-tag">By {story.creator || '@community'}</span>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <X size="1em" strokeWidth={1.6} aria-hidden="true" />
        </button>
      </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '.75rem' }}>
          <Link href={storyLobbyHref(story.id)} className="btn-secondary btn-sm">
            <Compass size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>Pre-Play Lobby</span>
          </Link>
          {canEdit && (
            <Link href={`/stories/create?id=${encodeURIComponent(story.id)}`} className="btn-secondary btn-sm">
              <SlidersHorizontal size="1em" strokeWidth={1.6} aria-hidden="true" />
              <span>Edit Universe</span>
            </Link>
          )}
        </div>

        <Tabs value={tab} onValueChange={setTab} idPrefix="story-drawer">
          <TabList className="story-drawer-tabs" aria-label="Story Inspector Tabs">
            <Tab value="cast" className="story-drawer-tab">
              Cast ({cast.length})
            </Tab>
            <Tab value="events" className="story-drawer-tab">
              Events
            </Tab>
            <Tab value="memories" className="story-drawer-tab">
              Memories
            </Tab>
            <Tab value="style" className="story-drawer-tab">
              Style &amp; Note
            </Tab>
          </TabList>

          <div style={{ flex: 1, overflowY: 'auto', paddingRight: '2px' }}>
            <TabPanel value="cast">
              {sortedCast.length === 0 ? (
                <p className="story-drawer-empty">No cast members defined yet.</p>
              ) : (
                sortedCast.map((member) => {
                  const present = isPresent(member);
                  const rel =
                    npcRelations[member.id] ||
                    npcRelations[member.name] ||
                    Object.values(npcRelations).find(
                      (r) => String(r?.name || '').toLowerCase() === String(member.name || '').toLowerCase()
                    ) ||
                    null;
                  const trust = Number(rel?.trust ?? 0);
                  const affinity = Number(rel?.affinity ?? 0);
                  const disposition = rel?.disposition || (present ? 'In Scene' : 'Dormant');

                  return (
                    <div className="story-drawer-card" key={member.id}>
                      <div className="story-drawer-card-head">
                        <div className="story-drawer-cast-head">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            className="story-drawer-cast-avatar"
                            src={safeStoryImgSrc(member.avatar)}
                            alt=""
                          />
                          <div>
                            <div className="story-drawer-card-title">{member.name}</div>
                            <div className="story-drawer-card-meta">
                              {member.roleTier || 'cast'} · {disposition}
                            </div>
                          </div>
                        </div>
                        {present ? (
                          <span className="story-slash-badge">In scene</span>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            onClick={() => {
                              onPrefillSummon(member.name);
                              onClose();
                            }}
                          >
                            Summon
                          </button>
                        )}
                      </div>
                      <div className="story-drawer-card-meta">
                        Trust {trust > 0 ? `+${trust}` : trust} · Affinity {affinity > 0 ? `+${affinity}` : affinity}
                      </div>
                      {(rel?.note || member.motivation || member.personality) && (
                        <div className="story-drawer-card-body">
                          {(rel?.note || member.motivation || member.personality || '').slice(0, 140)}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </TabPanel>

            <TabPanel value="events">
              <div className="story-drawer-section-label">
                <Zap size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Active Scene Events</span>
              </div>
              {activeEvents.length === 0 ? (
                <p className="story-drawer-empty">No active plot events right now.</p>
              ) : (
                activeEvents.map((ev, idx) => (
                  <div className="story-drawer-card" key={idx}>
                    <div className="story-drawer-card-head">
                      <span className="story-drawer-card-title">{ev.title || 'Event'}</span>
                      {ev.ttlTurns !== undefined && (
                        <span className="story-drawer-card-meta">{ev.ttlTurns}t left</span>
                      )}
                    </div>
                    {ev.description && <div className="story-drawer-card-body">{ev.description}</div>}
                  </div>
                ))
              )}

              <div className="story-drawer-section-label">
                <GitBranch size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Canon &amp; Session Overrides ({allOverrides.length})</span>
              </div>
              {allOverrides.length === 0 ? (
                <p className="story-drawer-empty">Standard universe rules (no overrides active).</p>
              ) : (
                allOverrides.map((ov, idx) => (
                  <div className="story-drawer-card" key={ov.id || idx}>
                    <div className="story-drawer-card-head">
                      <span className="story-drawer-card-title">{ov.type}</span>
                      <span className="story-drawer-card-meta">{ov.scope}</span>
                    </div>
                    {ov.target && <div className="story-drawer-card-meta">Target: {ov.target}</div>}
                    {ov.replacement && <div className="story-drawer-card-body">{ov.replacement}</div>}
                  </div>
                ))
              )}

              {story.originType === 'wiki' && activeArc && (
                <>
                  <div className="story-drawer-section-label">
                    <Route size="1em" strokeWidth={1.6} aria-hidden="true" />
                    <span>Arc Timeline · {activeArc.title}</span>
                  </div>
                  {(activeArc.canonMilestones || []).map((ms, idx) => {
                    const hit = triggered.includes(ms);
                    const ov = allOverrides.find(
                      (o) => o.target === ms && (o.type === 'delete_event' || o.type === 'alter_event')
                    );
                    const statusText = ov
                      ? ov.type === 'delete_event'
                        ? 'Erased'
                        : 'Altered'
                      : hit
                        ? 'Triggered'
                        : 'Pending';
                    return (
                      <div className="story-drawer-card" key={idx}>
                        <div className="story-drawer-card-head">
                          <span className="story-drawer-card-title">{ms}</span>
                          <span className="story-drawer-card-meta">{statusText}</span>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </TabPanel>

            <TabPanel value="memories">
              <div className="story-drawer-section-label">
                <Pin size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Pinned Context ({pinnedMsgs.length})</span>
              </div>
              {pinnedMsgs.length === 0 ? (
                <p className="story-drawer-empty">No pinned turns yet.</p>
              ) : (
                pinnedMsgs.map((p) => (
                  <div className="story-drawer-card" key={p.id}>
                    <div className="story-drawer-card-meta">
                      {p.role === 'user' ? 'Player' : story.title}
                    </div>
                    <div className="story-drawer-card-body">{(p.content || '').slice(0, 140)}</div>
                  </div>
                ))
              )}

              <div className="story-drawer-section-label">
                <Clapperboard size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Director Beats</span>
              </div>
              {directorBeats.length === 0 ? (
                <p className="story-drawer-empty">No Director beats triggered yet.</p>
              ) : (
                directorBeats.map((m) => (
                  <div className="story-drawer-card" key={m.id}>
                    <div className="story-drawer-card-head">
                      <span className="story-drawer-card-title">
                        {m.metadata?.directorBeat?.label || m.metadata?.directorBeat?.beatType}
                      </span>
                      <span className="story-drawer-card-meta">{m.metadata?.directorBeat?.beatType}</span>
                    </div>
                  </div>
                ))
              )}

              <div className="story-drawer-section-label">
                <Database size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Recorded Story Memories</span>
              </div>
              {loadingMemories ? (
                <p className="story-drawer-empty">Loading memories...</p>
              ) : memories.length === 0 ? (
                <p className="story-drawer-empty">No persistent story memories recorded yet.</p>
              ) : (
                memories.map((mem) => (
                  <div className="story-drawer-card" key={mem.id}>
                    <div className="story-drawer-card-meta">{String(mem.kind || 'event').toUpperCase()}</div>
                    <div className="story-drawer-card-body">{mem.content}</div>
                  </div>
                ))
              )}
            </TabPanel>

            <TabPanel value="style">
              <div className="story-style-section">
                <div className="story-style-label">Writing Style</div>
                <div className="story-style-cards" role="group" aria-label="Writing style presets">
                  {STORY_WRITING_STYLES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="story-style-card"
                      aria-pressed={draftStyle === preset.id}
                      onClick={() => {
                        setDraftStyle(preset.id);
                        setSettingsStatus(null);
                      }}
                    >
                      <span className="story-style-card-title">
                        <span>{preset.name}</span>
                        {draftStyle === preset.id && <span className="mono-tag">Active</span>}
                      </span>
                      <span className="story-style-card-desc">{preset.description}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="story-style-section">
                <div className="story-style-label">Style Preview · {selectedStylePreset.name}</div>
                <div className="story-style-preview">
                  {selectedStylePreset.exampleText.split('\n').map((line, i) => (
                    <p key={i} style={{ margin: 0 }}>
                      <InlineRoleplayText text={line} />
                    </p>
                  ))}
                </div>
              </div>

              <div className="story-style-section">
                <div className="story-style-label">Output Length</div>
                <div className="story-segmented" role="group" aria-label="Output length">
                  {STORY_OUTPUT_LENGTHS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className="story-segmented-btn"
                      aria-pressed={draftLength === opt.id}
                      onClick={() => handleSelectLength(opt.id)}
                    >
                      <span>{opt.multiplierLabel}</span>
                      <span style={{ fontSize: '.64rem', opacity: 0.78 }}>{opt.label}</span>
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>
                  Target beat: ~
                  {STORY_OUTPUT_LENGTHS.find((o) => o.id === draftLength)?.targetWords || '190–270'} words per turn.
                </div>
              </div>

              <div className="story-style-section">
                <div className="story-style-label">Thinking Depth</div>
                <div className="story-segmented" role="group" aria-label="Thinking depth">
                  {STORY_THINKING_DEPTHS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className="story-segmented-btn"
                      aria-pressed={effectiveDraftThinking === opt.id}
                      onClick={() => handleSelectThinking(opt.id)}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>
                  {draftLength === 'default'
                    ? 'Choosing Basic, Deep, or Deeper automatically raises Output Length to 1.5× so thinking never shortens prose.'
                    : 'Reserves dedicated thinking headroom on top of your prose token budget.'}
                </div>
              </div>

              <div className="story-style-section">
                <div className="story-style-label">Director Effort</div>
                <div className="story-segmented" role="group" aria-label="Director effort">
                  {DIRECTOR_EFFORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className="story-segmented-btn"
                      aria-pressed={draftEffort === opt.id}
                      onClick={() => {
                        setDraftEffort(opt.id);
                        setSettingsStatus(null);
                      }}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="story-style-section">
                <label className="story-style-label" htmlFor="storyUserNoteInput">
                  User Note (Injected Every Turn)
                </label>
                <textarea
                  id="storyUserNoteInput"
                  className="story-note-textarea"
                  maxLength={MAX_STORY_USER_NOTE_CHARS}
                  value={draftUserNote}
                  onChange={(e) => {
                    setDraftUserNote(e.target.value);
                    setSettingsStatus(null);
                  }}
                  placeholder="Persistent scene instructions, character abilities, secrets, or tone rules..."
                />
                <div className="story-note-footer">
                  <span>Stays pinned at recency across long sessions.</span>
                  <span className="font-mono">
                    {draftUserNote.length} / {MAX_STORY_USER_NOTE_CHARS}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', flexWrap: 'wrap', paddingBottom: '1rem' }}>
                <button
                  type="button"
                  className="btn-island btn-sm"
                  disabled={savingSettings}
                  onClick={handleSaveSettings}
                >
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
                {settingsStatus && (
                  <span
                    role="status"
                    style={{
                      fontSize: '.76rem',
                      color: settingsStatus.kind === 'saved' ? 'var(--accent)' : 'var(--danger, #f87171)',
                    }}
                  >
                    {settingsStatus.text}
                  </span>
                )}
              </div>
            </TabPanel>
          </div>
        </Tabs>
    </ModalDialog>
  );
}
