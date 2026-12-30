'use client';

import React, { useState, useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import type {
  StoryCheckpoint, StoryCheckpoints, StoryLedger, StoryLedgerRuntimeProvenance, StoryLedgerWorldEntry,
  StoryMemoryItem, StoryNarrativeState,
  StoryNpcRelationState, StorySessionConfig, StoryWithLike,
} from '@/types/story';
import type { ChatSession } from '@/types/chat';
import { api } from '@/lib/api';
import { storyChatHref, storyLobbyHref } from '@/lib/routes';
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

export type StoryDrawerTab = 'cast' | 'events' | 'memories' | 'style' | 'ledger';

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

export function StoryDrawer(props: StoryDrawerProps) {
  const titleId = useId();
  const { user, loading, isAuthenticated } = useAuth();
  const { open, session, story, onClose } = props;
  const visible = Boolean(
    open && !loading && isAuthenticated && user?.id && session.id &&
    (!session.userId || session.userId === user.id) && (!session.storyId || session.storyId === story.id)
  );

  return (
    <ModalDialog
      isOpen={visible}
      onClose={onClose}
      variant="drawer"
      labelledBy={titleId}
      style={{ padding: '1rem' }}
    >
      {visible && user && (
        <StoryInspector
          {...props}
          key={props.initialTab}
          titleId={titleId}
          accountId={user.id}
          canEdit={user.role === 'admin' || user.id === story.ownerUserId}
        />
      )}
    </ModalDialog>
  );
}

function StoryInspector({
  titleId,
  accountId,
  canEdit,
  initialTab = 'cast',
  story,
  session,
  storyState,
  onClose,
  onPrefillSummon,
  onStoryConfigUpdated,
}: StoryDrawerProps & { titleId: string; accountId: string; canEdit: boolean }) {
  const [tab, setTab] = useState<StoryDrawerTab>(initialTab);

  const [draftStyle, setDraftStyle] = useState<StoryWritingStyleId>('default');
  const [draftLength, setDraftLength] = useState<StoryOutputLengthId>('default');
  const [draftThinking, setDraftThinking] = useState<StoryThinkingDepthId>('off');
  const [draftEffort, setDraftEffort] = useState<'off' | 'low' | 'medium' | 'high'>('medium');
  const [draftUserNote, setDraftUserNote] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsStatus, setSettingsStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const cfg = session?.storyConfig || {};
    const len = normalizeStoryOutputLength(cfg.outputLength);
    setDraftStyle(normalizeStoryWritingStyle(cfg.writingStyle));
    setDraftLength(len);
    setDraftThinking(resolveEffectiveStoryThinkingDepth(len, normalizeStoryThinkingDepth(cfg.thinkingDepth)));
    const eff = cfg.directorEffort;
    setDraftEffort(eff === 'off' || eff === 'low' || eff === 'medium' || eff === 'high' ? eff : 'medium');
    setDraftUserNote(typeof cfg.userNote === 'string' ? cfg.userNote : '');
    setSettingsStatus(null);
  }, [session?.id, session?.storyConfig]);

  const st: Partial<StoryNarrativeState> = storyState || session?.narrativeState?.story || {};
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
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '.65rem', minWidth: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={safeStoryImgSrc(story.coverImage)}
            alt={story.title}
            style={{ width: '40px', height: '40px', borderRadius: '.5rem', objectFit: 'cover' }}
          />
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} className="truncate" style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              {story.title}
            </h2>
            <span className="mono-tag block truncate">By {story.creator || '@community'}</span>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <i className="ph-light ph-x" aria-hidden="true" />
        </button>
      </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '.75rem' }}>
          <Link href={storyLobbyHref(story.id)} className="btn-secondary btn-sm">
            <i className="ph-light ph-compass" aria-hidden="true" />
            <span>Pre-Play Lobby</span>
          </Link>
          {canEdit && (
            <Link href={`/stories/create?id=${encodeURIComponent(story.id)}`} className="btn-secondary btn-sm">
              <i className="ph-light ph-sliders" aria-hidden="true" />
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
            <Tab value="ledger" className="story-drawer-tab">
              Ledger
            </Tab>
          </TabList>

          {/* A new scope gets a fresh scroll region and fresh request state in the
              same commit. Inactive TabPanels unmount their readers entirely. */}
          <div
            key={JSON.stringify([accountId, story.id, session.id, tab])}
            className="story-drawer-scroll"
          >
            <TabPanel value="ledger" tabIndex={0} className="story-ledger px-1 pt-1 pb-4 text-sm text-text-secondary">
              <LedgerReader sessionId={session.id} storyId={story.id} />
              <CheckpointsSection sessionId={session.id} storyId={story.id} />
            </TabPanel>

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
                <i className="ph-light ph-lightning" aria-hidden="true" />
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
                <i className="ph-light ph-git-branch" aria-hidden="true" />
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
                    <i className="ph-light ph-path" aria-hidden="true" />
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
                <i className="ph-light ph-push-pin" aria-hidden="true" />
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
                <i className="ph-light ph-film-slate" aria-hidden="true" />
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
                <i className="ph-light ph-database" aria-hidden="true" />
                <span>Recorded Story Memories</span>
              </div>
              <RecordedMemories key={session.messages?.length} sessionId={session.id} />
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
    </>
  );
}

function RecordedMemories({ sessionId }: { sessionId: string }) {
  const [memories, setMemories] = useState<StoryMemoryItem[] | null>(null);
  useEffect(() => {
    // This older client method has no AbortSignal. Ignore completions after unmount.
    let active = true;
    api.getStoryMemories(sessionId)
      .then((res) => {
        if (active) setMemories(Array.isArray(res?.memories) ? res.memories : []);
      })
      .catch(() => { if (active) setMemories([]); });
    return () => { active = false; };
  }, [sessionId]);

  if (!memories) return <p className="story-drawer-empty">Loading memories...</p>;
  if (!memories.length) return <p className="story-drawer-empty">No persistent story memories recorded yet.</p>;
  return memories.map((mem) => (
    <div className="story-drawer-card" key={mem.id}>
      <div className="story-drawer-card-meta">{String(mem.kind || 'event').toUpperCase()}</div>
      <div className="story-drawer-card-body">{mem.content}</div>
    </div>
  ));
}

const checkpointLabels = {
  initial: 'Opening event', turn: 'Turn event', autoplay: 'Autoplay event',
};
const checkpointStateLabels = {
  recorded: 'Recorded state', unavailable: 'State unavailable',
  malformed: 'Malformed state', oversized: 'State unavailable (oversized)',
};

type CheckpointsScope = { sessionId: string; storyId: string };
type CheckpointsResult = StoryCheckpoints | 'loading' | 'error' | 'unavailable' | 'legacy-unavailable';

function checkpointRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const checkpointIndex = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const checkpointCount = (value: unknown) => value === null || checkpointIndex(value);
const checkpointScore = (value: unknown) => value === null ||
  (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100);
const checkpointText = (value: unknown) => value === null ||
  (typeof value === 'string' && value.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(value));
const checkpointId = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 128 &&
  value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);
const optionalCheckpointId = (value: unknown) => value === null || checkpointId(value);
const checkpointDate = (value: unknown) => value === null ||
  (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)));

function validCheckpoint(value: unknown) {
  if (!checkpointRecord(value)) return false;
  const { id, position, kind, messageId, createdAt, state, stateStatus } = value;
  if (!optionalCheckpointId(id) || !checkpointCount(position) || !optionalCheckpointId(messageId) ||
    !checkpointDate(createdAt) || (kind !== null && kind !== 'initial' && kind !== 'turn' && kind !== 'autoplay')) {
    return false;
  }
  if (stateStatus === 'recorded') {
    return checkpointRecord(state) && checkpointIndex(state.turnIndex) && optionalCheckpointId(state.arcId) &&
      [state.location, state.arcTitle, state.beatType, state.beatLabel].every(checkpointText) &&
      checkpointScore(state.canonDivergence) && checkpointScore(state.tensionLevel) &&
      checkpointCount(state.activeEventCount);
  }
  return state === null && (stateStatus === 'unavailable' || stateStatus === 'malformed' || stateStatus === 'oversized');
}

function readCheckpoints(value: unknown, { sessionId, storyId }: CheckpointsScope): CheckpointsResult {
  if (!checkpointRecord(value) || !checkpointRecord(value.meta)) return 'error';
  const { meta, checkpoints, siblings, chronicleCursor } = value;
  if (meta.sessionId !== sessionId || typeof meta.legacy !== 'boolean' || !checkpointCount(meta.revision)) return 'error';
  if (meta.storyAvailable === false && meta.storyId === null) {
    return meta.legacy ? 'legacy-unavailable' : 'unavailable';
  }
  if (meta.storyAvailable !== true || meta.storyId !== storyId) return 'error';

  const { bounds, truncation } = meta;
  if (!checkpointRecord(bounds) || bounds.checkpoints !== 24 || bounds.siblings !== 12 ||
    bounds.text !== 160 || bounds.stateJsonBytes !== 262144 || !checkpointRecord(truncation) ||
    !['checkpoints', 'siblings', 'text', 'stateJson'].every(key => typeof truncation[key] === 'boolean')) return 'error';
  if (!Array.isArray(checkpoints) || checkpoints.length > bounds.checkpoints || !checkpoints.every(validCheckpoint) ||
    !Array.isArray(siblings) || siblings.length > bounds.siblings || !siblings.every(row =>
      checkpointRecord(row) && checkpointId(row.sessionId) && row.isCurrent === (row.sessionId === sessionId) &&
      checkpointText(row.title) && checkpointCount(row.revision) && checkpointCount(row.turnIndex) &&
      checkpointCount(row.messageCount) && checkpointDate(row.updatedAt))) return 'error';
  if (chronicleCursor !== null && (!checkpointRecord(chronicleCursor) ||
    chronicleCursor.kind !== 'internal_summarization' || !checkpointCount(chronicleCursor.summarizedCount) ||
    !checkpointCount(chronicleCursor.revision) || !optionalCheckpointId(chronicleCursor.lastMessageId) ||
    !checkpointDate(chronicleCursor.updatedAt))) return 'error';

  return value as unknown as StoryCheckpoints;
}

function CheckpointsSection({ sessionId, storyId }: CheckpointsScope) {
  const [expanded, setExpanded] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const contentId = useId();

  return (
    <section className="story-ledger-section mt-3 border-t border-border-subtle">
      <button
        ref={buttonRef}
        type="button"
        className="flex min-h-12 w-full items-center gap-2 rounded-sm text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setExpanded(previous => !previous)}
      >
        <i className={expanded ? 'ph-light ph-caret-down' : 'ph-light ph-caret-right'} aria-hidden="true" />
        <span className="story-ledger-heading font-semibold text-text-primary">Checkpoints &amp; Playthroughs</span>
      </button>
      <div id={contentId} hidden={!expanded}>
        {expanded && (
          <CheckpointsReader sessionId={sessionId} storyId={storyId} focusDisclosure={() => buttonRef.current?.focus()} />
        )}
      </div>
    </section>
  );
}

function CheckpointsReader({ sessionId, storyId, focusDisclosure }: CheckpointsScope & { focusDisclosure: () => void }) {
  const [result, setResult] = useState<CheckpointsResult>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.getStoryCheckpoints(sessionId, { signal })
      .then(value => {
        if (!signal.aborted) setResult(readCheckpoints(value, { sessionId, storyId }));
      })
      .catch(() => { if (!signal.aborted) setResult('error'); });
    return () => controller.abort();
  }, [sessionId, storyId, attempt]);

  if (result === 'loading') return <p role="status">Loading checkpoints and playthroughs…</p>;
  if (result === 'error') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="alert">Couldn’t load checkpoints and playthroughs for this session.</p>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => {
            focusDisclosure();
            setResult('loading');
            setAttempt(previous => previous + 1);
          }}
        >
          Retry checkpoints
        </button>
      </div>
    );
  }
  if (result === 'unavailable' || result === 'legacy-unavailable') {
    return <p role="status">{result === 'legacy-unavailable' && 'Legacy session. '}The original Story is unavailable.</p>;
  }
  return <CheckpointsContents data={result} storyId={storyId} />;
}

function CheckpointRow({ item }: { item: StoryCheckpoint }) {
  const { state } = item;
  return (
    <LedgerRow title={item.kind ? checkpointLabels[item.kind] : 'Recorded event'} source={checkpointStateLabels[item.stateStatus]}>
      {item.position !== null && <p>Position · {item.position}</p>}
      {item.createdAt && <p>Recorded · <time dateTime={item.createdAt}>{item.createdAt}</time></p>}
      {state && (
        <>
          <p>Turn {state.turnIndex}</p>
          {state.location && <p>Location · {state.location}</p>}
          {state.arcTitle && <p>Arc · {state.arcTitle}</p>}
          {(state.beatLabel || state.beatType) && <p>Beat · {state.beatLabel || state.beatType}</p>}
          {state.canonDivergence !== null && <p>Canon divergence · {state.canonDivergence}</p>}
          {state.tensionLevel !== null && <p>Tension · {state.tensionLevel}</p>}
          {state.activeEventCount !== null && <p>Active events · {state.activeEventCount}</p>}
        </>
      )}
    </LedgerRow>
  );
}

function CheckpointsContents({ data, storyId }: { data: StoryCheckpoints; storyId: string }) {
  const { meta, checkpoints, chronicleCursor, siblings } = data;
  const { truncation } = meta;
  return (
    <div className="grid gap-3">
      {meta.legacy && <p>Legacy session. Some recorded details may be missing.</p>}
      <div>
        <h4 className="font-semibold text-text-primary">Recorded checkpoints</h4>
        {truncation.checkpoints && <p>Older checkpoints are outside this list.</p>}
        {truncation.text && <p>Some text was shortened.</p>}
        {truncation.stateJson && <p>Some recorded state was too large to display.</p>}
        {checkpoints.length === 0 && <p>No recorded checkpoints for this session.</p>}
        {checkpoints.map((item, index) => <CheckpointRow key={index} item={item} />)}
      </div>
      <div>
        <h4 className="font-semibold text-text-primary">Chronicle summary cursor</h4>
        <p>Internal summarization progress.</p>
        <p>Messages summarized · {chronicleCursor?.summarizedCount ?? 'Unavailable'}</p>
        {chronicleCursor?.updatedAt && (
          <p>Updated · <time dateTime={chronicleCursor.updatedAt}>{chronicleCursor.updatedAt}</time></p>
        )}
      </div>
      <div>
        <h4 className="font-semibold text-text-primary">Playthroughs</h4>
        {truncation.siblings && <p>Older playthroughs are outside this list.</p>}
        {!siblings.some(row => !row.isCurrent) && !truncation.siblings && <p>No other playthroughs to show.</p>}
        {siblings.map(row => {
          const title = row.title || 'Untitled playthrough';
          return (
            <LedgerRow key={row.sessionId} title={title} source={row.isCurrent ? 'Current session' : 'Same Story'}>
              <p>Turn index · {row.turnIndex ?? 'Unavailable'}</p>
              <p>Message count · {row.messageCount ?? 'Unavailable'}</p>
              {row.updatedAt && <p>Updated · <time dateTime={row.updatedAt}>{row.updatedAt}</time></p>}
              {!row.isCurrent && (
                <Link
                  href={storyChatHref(storyId, row.sessionId)}
                  prefetch={false}
                  className="btn-secondary btn-sm w-fit max-w-full"
                  aria-label={`Resume ${title}`}
                >
                  Resume
                </Link>
              )}
            </LedgerRow>
          );
        })}
      </div>
    </div>
  );
}

function LedgerReader({ sessionId, storyId }: { sessionId: string; storyId: string }) {
  const [result, setResult] = useState<StoryLedger | 'loading' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.getStoryLedger(sessionId, { signal })
      .then((ledger) => {
        if (signal.aborted) return;
        const { meta } = ledger;
        const matches = meta.sessionId === sessionId && (!meta.storyAvailable || meta.storyId === storyId);
        setResult(matches ? ledger : 'error');
      })
      .catch(() => { if (!signal.aborted) setResult('error'); });
    return () => controller.abort();
  }, [sessionId, storyId, attempt]);

  if (result === 'loading') {
    return (
      <div role="status">
        <p>Loading ledger…</p>
        <div aria-hidden="true" className="mt-4 grid gap-3">
          <span className="atlas-skeleton h-4 w-2/3" />
          <span className="atlas-skeleton h-10" />
          <span className="atlas-skeleton h-10" />
        </div>
      </div>
    );
  }
  if (result === 'error') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="alert">Couldn’t load this session’s ledger.</p>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={(event) => {
            event.currentTarget.closest<HTMLElement>('[role="tabpanel"]')?.focus();
            setResult('loading');
            setAttempt((previous) => previous + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  }
  return <LedgerContents ledger={result} />;
}

const provenanceLabel = { authored: 'Authored', inferred: 'Inferred', unavailable: 'Unavailable' };
const overrideLabel = {
  delete_event: 'Removed event', alter_event: 'Changed event',
  add_fact: 'Added fact', alter_relationship: 'Changed relationship',
};
const limitLabel: Record<keyof StoryLedger['meta']['truncation'], string> = {
  overrides: 'overrides', milestones: 'milestones', npcs: 'characters', factions: 'factions',
  events: 'events', knownFacts: 'known facts', memories: 'memories', text: 'text', sessionJson: 'session data',
};

function runtimeSummary(count: number, provenance: StoryLedgerRuntimeProvenance) {
  return count ? `${count} · ${provenanceLabel[provenance]}` : 'Unavailable';
}

function LedgerSection({ title, summary, children }: {
  title: string; summary: string; children: React.ReactNode;
}) {
  return (
    <details className="story-ledger-section border-t border-border-subtle open:pb-3">
      <summary className="flex min-h-12 cursor-pointer items-center gap-2.5">
        <span className="story-ledger-heading font-semibold text-text-primary">{title}</span>
        <span className="story-ledger-meta ml-auto text-right">{summary}</span>
      </summary>
      {children}
    </details>
  );
}

function LedgerRow({ title, source, children }: {
  title: string; source: string; children?: React.ReactNode;
}) {
  return (
    <div className="story-ledger-row my-2 grid gap-1 whitespace-pre-wrap rounded-sm bg-input p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <strong className="font-semibold text-text-primary">{title}</strong>
        <span className="story-ledger-meta">{source}</span>
      </div>
      {children}
    </div>
  );
}

function WorldRow({ entry, kind }: { entry: StoryLedgerWorldEntry; kind: string }) {
  return (
    <LedgerRow title={entry.name || kind} source={kind}>
      {entry.location && <p>Location · {entry.location}</p>}
      {entry.status && <p>Status · {entry.status}</p>}
      {entry.agenda && <p>Agenda · {entry.agenda}</p>}
      {entry.knownFacts.length > 0 && (
        <ul className="list-disc pl-5">
          {entry.knownFacts.map((fact, index) => <li key={index}>{fact}</li>)}
        </ul>
      )}
      {entry.lastUpdatedTurn !== null && <p className="story-ledger-meta">Updated on turn {entry.lastUpdatedTurn}</p>}
    </LedgerRow>
  );
}

function ledgerScore(value: number | null) {
  if (value === null || value === 0) return 'Unavailable';
  return value > 0 ? `+${value}` : String(value);
}

function LedgerContents({ ledger }: { ledger: StoryLedger }) {
  const { meta, canon, relationships, worldLedger, events, memories } = ledger;
  if (!meta.storyAvailable) {
    return (
      <p role="status">
        {meta.legacy && 'Legacy session. '}The original Story is unavailable. Its ledger can’t be shown.
      </p>
    );
  }
  const { baseline, userNote, overrides, milestones } = canon;
  const inferred = milestones.filter((item) => item.provenance === 'inferred').length;
  const authored = [baseline, userNote].filter(Boolean).length + overrides.length + milestones.length - inferred;
  const worldCount = worldLedger.npcs.length + worldLedger.factions.length;
  const characterCount = relationships.npcs.length;
  const hasSessionEntries = Boolean(
    userNote || overrides.some((item) => item.source === 'session') || inferred ||
    characterCount || worldCount || events.items.length || memories.items.length
  );
  const limits = (Object.keys(limitLabel) as Array<keyof typeof limitLabel>)
    .filter((key) => meta.truncation[key]).map((key) => limitLabel[key]);
  const canonSummary = [authored && `${authored} authored`, inferred && `${inferred} inferred`].filter(Boolean).join(' · ');

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="font-serif text-2xl font-medium text-text-primary">Story ledger</h3>
        {meta.turnIndex !== null && <span className="story-ledger-meta">Turn {meta.turnIndex}</span>}
      </div>
      {meta.legacy && <p className="my-2">Legacy session. Some details may be missing.</p>}
      {limits.length > 0 && (
        <p className="my-3 border-l-2 border-accent pl-3">Some entries were shortened or omitted ({limits.join(', ')}).</p>
      )}
      {!authored && !hasSessionEntries ? (
        <p role="status" className="mt-3">No ledger entries to show for this session.</p>
      ) : (
        <>
          {!hasSessionEntries && <p role="status" className="mt-2">No session entries to show yet.</p>}
          <dl className="story-ledger-key my-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[.8rem]">
            <dt>Authored</dt><dd>Saved Story text or your settings</dd>
            <dt>Inferred</dt><dd>Generated during play, unconfirmed</dd>
            <dt>Unavailable</dt><dd>No reliable record</dd>
          </dl>

          <LedgerSection title="Canon" summary={canonSummary || 'Unavailable'}>
            {baseline && (
              <LedgerRow title={baseline.title || 'Story'} source={provenanceLabel[baseline.provenance]}>
                {baseline.worldPremise && <p>{baseline.worldPremise}</p>}
                {baseline.worldRules && <p>World rules · {baseline.worldRules}</p>}
              </LedgerRow>
            )}
            {userNote && (
              <LedgerRow title="Your note" source={provenanceLabel[userNote.provenance]}>
                <p>{userNote.content}</p>
              </LedgerRow>
            )}
            {overrides.map((item, index) => (
              <LedgerRow key={index} title={overrideLabel[item.type]}
                source={`${provenanceLabel[item.provenance]} · ${item.source === 'story' ? 'Story' : 'Session'}`}>
                {item.target && <p>Target · {item.target}</p>}
                {item.replacement && <p>{item.replacement}</p>}
                {item.note && <p>Note · {item.note}</p>}
              </LedgerRow>
            ))}
            {milestones.map((item, index) => (
              <LedgerRow key={index} title="Milestone" source={provenanceLabel[item.provenance]}>
                <p>{item.content}</p>
              </LedgerRow>
            ))}
            {!canonSummary && <p>No canon recorded.</p>}
          </LedgerSection>

          <LedgerSection
            title="Relationships"
            summary={characterCount ? `${characterCount} ${characterCount === 1 ? 'character' : 'characters'}` : 'Unavailable'}
          >
            <p>Session appraisal · {provenanceLabel[relationships.sessionAppraisal.provenance]}</p>
            {relationships.npcs.map((npc) => (
              <LedgerRow key={npc.id} title={npc.name || 'Unnamed character'} source={`Scores · ${provenanceLabel[npc.provenance]}`}>
                <div className="flex flex-wrap gap-x-4">
                  <span>Trust {ledgerScore(npc.trust)}</span>
                  <span>Affinity {ledgerScore(npc.affinity)}</span>
                </div>
                {npc.disposition && <p>{npc.disposition}</p>}
                {npc.note && <p>{npc.note}</p>}
              </LedgerRow>
            ))}
          </LedgerSection>

          <LedgerSection title="World" summary={runtimeSummary(worldCount, worldLedger.provenance)}>
            {worldLedger.npcs.map((npc) => <WorldRow key={npc.id} kind="Character" entry={npc} />)}
            {worldLedger.factions.map((faction) => <WorldRow key={faction.id} kind="Faction" entry={faction} />)}
            {!worldCount && <p>No world updates recorded.</p>}
          </LedgerSection>

          <LedgerSection title="Events" summary={runtimeSummary(events.items.length, events.provenance)}>
            {events.items.map((item, index) => (
              <LedgerRow key={index} title={item.title} source={provenanceLabel[events.provenance]}>
                {item.description && <p>{item.description}</p>}
                {item.ttlTurns !== null && <p>{item.ttlTurns} {item.ttlTurns === 1 ? 'turn' : 'turns'} left</p>}
              </LedgerRow>
            ))}
            {!events.items.length && <p>No active events recorded.</p>}
          </LedgerSection>

          <LedgerSection title="Memories" summary={runtimeSummary(memories.items.length, memories.provenance)}>
            {memories.items.map((item) => (
              <LedgerRow key={`${item.source}:${item.id}`} title={item.source === 'story_memory' ? 'Story memory' : 'Session memory'}
                source={`${provenanceLabel[item.provenance]} · ${item.kind}`}>
                <p>{item.content}</p>
              </LedgerRow>
            ))}
            {!memories.items.length && <p>No memories recorded.</p>}
          </LedgerSection>
        </>
      )}
    </>
  );
}
