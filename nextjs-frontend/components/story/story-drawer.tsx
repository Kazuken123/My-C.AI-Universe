'use client';

import React, { useState, useEffect } from 'react';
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
import type { StoryMemoryItem, StoryNarrativeState, StoryNpcRelationState, StoryWithLike } from '@/types/story';
import type { ChatSession } from '@/types/chat';
import { api } from '@/lib/api';
import { storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { safeStoryImgSrc } from './story-studio-editors';

export interface StoryDrawerProps {
  open: boolean;
  initialTab?: 'cast' | 'events' | 'memories';
  story: StoryWithLike;
  session: ChatSession;
  storyState: StoryNarrativeState | null;
  onClose: () => void;
  onPrefillSummon: (name: string) => void;
}

export function StoryDrawer({
  open,
  initialTab = 'cast',
  story,
  session,
  storyState,
  onClose,
  onPrefillSummon,
}: StoryDrawerProps) {
  const { user } = useAuth();
  const [tab, setTab] = useState<'cast' | 'events' | 'memories'>(initialTab);
  const [memories, setMemories] = useState<StoryMemoryItem[]>([]);
  const [loadingMemories, setLoadingMemories] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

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

  if (!open) return null;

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

  return (
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgb(4 7 15 / 55%)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="atlas-chat-dialog"
        style={{ display: 'flex', flexDirection: 'column', height: '100dvh', padding: '1rem' }}
        aria-label="Story World Inspector"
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
              <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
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

        <div className="story-drawer-tabs" role="tablist" aria-label="Story Inspector Tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cast'}
            className="story-drawer-tab"
            onClick={() => setTab('cast')}
          >
            Cast ({cast.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'events'}
            className="story-drawer-tab"
            onClick={() => setTab('events')}
          >
            Canon &amp; Events
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'memories'}
            className="story-drawer-tab"
            onClick={() => setTab('memories')}
          >
            Memories
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', paddingRight: '2px' }}>
          {tab === 'cast' && (
            <div>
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
            </div>
          )}

          {tab === 'events' && (
            <div>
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
            </div>
          )}

          {tab === 'memories' && (
            <div>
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
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
