'use client';

import React, { useState } from 'react';
import type { StoryCastMember, StoryNarrativeState, StoryNpcRelationState, StoryWithLike } from '@/types/story';
import type { ChatSession } from '@/types/chat';
import { getInitials } from '@/lib/chat-utils';
import { resolveCharacterExpressionAvatar } from '../../../shared/domain/character-expressions.js';
import { safeStoryImgSrc } from './story-studio-editors';

export interface StoryHudProps {
  story: StoryWithLike;
  session: ChatSession;
  storyState: StoryNarrativeState | null;
  onOpenEventsDrawer: () => void;
  onPrefillSummon: (castName: string) => void;
}

export const StoryHud = React.memo(function StoryHud({
  story,
  session,
  storyState,
  onOpenEventsDrawer,
  onPrefillSummon,
}: StoryHudProps) {
  const [selectedCast, setSelectedCast] = useState<{
    member: Partial<StoryCastMember> & { name: string };
    rel: StoryNpcRelationState | null;
    present: boolean;
  } | null>(null);

  const st: Partial<StoryNarrativeState> = storyState || session?.narrativeState?.story || {};
  const arcs = Array.isArray(story.arcs) ? story.arcs : [];
  const activeArc = arcs.find((a) => a.id === (st.arcId || session?.storyConfig?.startingArcId)) || arcs[0];
  const hooks = Array.isArray(story.startingHooks) ? story.startingHooks : [];
  const activeHook = hooks[Number(session?.storyConfig?.openingHookIndex ?? 0)];

  const locationText = st.location || activeArc?.title || activeHook?.title || 'Opening Scene';
  const timeText = st.timeLabel || `Turn ${st.turnIndex ?? 0}`;
  const arcText =
    st.arcTitle || activeArc?.title || activeHook?.title || (story.originType === 'wiki' ? 'Canon Timeline' : 'Sandbox');
  const contextParts = [locationText, timeText];
  if (arcText && arcText.trim().toLowerCase() !== locationText.trim().toLowerCase()) {
    contextParts.push(arcText);
  }
  const contextSummary = contextParts.join(' · ');

  const isWiki = story.originType === 'wiki';
  const meterVal = Math.max(
    0,
    Math.min(100, Math.round(Number(isWiki ? st.canonDivergence ?? 0 : st.tensionLevel ?? 0)))
  );

  const cast = Array.isArray(story.cast) ? story.cast : [];
  const presentIds = Array.isArray(st.presentCastIds) ? st.presentCastIds : [];
  const presentNames = Array.isArray(st.presentCastNames) ? st.presentCastNames : [];
  const npcRelations = (st.npcRelations && typeof st.npcRelations === 'object' ? st.npcRelations : {}) as Record<
    string,
    StoryNpcRelationState
  >;

  const isPresent = (c: { id?: string; name?: string }) =>
    Boolean(
      (c.id && presentIds.includes(c.id)) ||
        presentNames.some((n) => String(n).toLowerCase() === String(c.name || '').toLowerCase())
    );

  let visibleCast: Array<Partial<StoryCastMember> & { id?: string; name: string }> = cast.filter(isPresent);
  if (visibleCast.length === 0 && presentNames.length > 0) {
    visibleCast = presentNames.map((n) => ({ id: n, name: n, roleTier: 'supporting', avatar: '' }));
  }
  if (visibleCast.length === 0) {
    visibleCast = cast.slice(0, 5);
  }

  return (
    <div className="story-hud-bar" role="region" aria-label="Live Story HUD">
      <div className="story-hud-context" title={contextSummary}>
        <i className="ph-light ph-map-pin" aria-hidden="true" />
        <span>{contextSummary}</span>
      </div>

      <div className="story-hud-cast" role="list" aria-label="Cast in Scene">
        {visibleCast.length === 0 ? (
          <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Ensemble open</span>
        ) : (
          visibleCast.map((member) => {
            const initials = getInitials(member.name, 'NP');
            const present = isPresent(member);
            const rel =
              (member.id && npcRelations[member.id]) ||
              npcRelations[member.name] ||
              Object.values(npcRelations).find(
                (r) => String(r?.name || '').toLowerCase() === String(member.name || '').toLowerCase()
              ) ||
              null;
            const resolvedExprAvatar = resolveCharacterExpressionAvatar(member, rel?.disposition || 'Calm') || member.avatar;
            const avatar = resolvedExprAvatar ? safeStoryImgSrc(resolvedExprAvatar, '') : '';

            return (
              <span key={member.id || member.name} role="listitem">
                <button
                  type="button"
                  className={`story-cast-pill ${present ? '' : 'is-dormant'}`}
                  aria-expanded={selectedCast?.member.name === member.name}
                  onClick={() =>
                    setSelectedCast((prev) =>
                      prev?.member.name === member.name ? null : { member, rel, present }
                    )
                  }
                >
                  {avatar ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img className="story-cast-pill-avatar" src={avatar} alt="" />
                  ) : (
                    <span className="story-cast-pill-initials" aria-hidden="true">
                      {initials}
                    </span>
                  )}
                  <span>{member.name}</span>
                </button>
              </span>
            );
          })
        )}
      </div>

      <div className="story-hud-metrics">
        <button
          type="button"
          className="story-meter-pill"
          title={isWiki ? `Canon Divergence: ${meterVal}%` : `Scene Tension: ${meterVal}%`}
          aria-label={isWiki ? `Open canon events. Canon Divergence ${meterVal}%` : `Open scene events. Scene Tension ${meterVal}%`}
          onClick={onOpenEventsDrawer}
        >
          <span
            className="story-meter-readout"
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={meterVal}
            aria-label={isWiki ? 'Canon Divergence' : 'Scene Tension'}
          >
            <span>{isWiki ? 'Divergence' : 'Tension'}</span>
            <strong>{meterVal}%</strong>
          </span>
        </button>
      </div>

      {selectedCast && (
        <div className="story-npc-popover" role="dialog" aria-label={`${selectedCast.member.name} Status`}>
          <div className="story-npc-popover-head">
            <div className="story-npc-popover-title">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="story-npc-popover-avatar"
                src={safeStoryImgSrc(
                  resolveCharacterExpressionAvatar(selectedCast.member, selectedCast.rel?.disposition || 'Calm') ||
                    selectedCast.member.avatar,
                  '/favicon.svg'
                )}
                alt={selectedCast.member.name}
              />
              <div>
                <strong>{selectedCast.member.name}</strong>
                <span className="story-npc-popover-role">
                  {selectedCast.member.roleTier || 'cast'} · {selectedCast.present ? 'In Scene' : 'Dormant'}
                </span>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelectedCast(null)}
              aria-label="Close character popover"
            >
              <i className="ph-light ph-x" aria-hidden="true" />
            </button>
          </div>

          <div className="story-npc-popover-metrics">
            <div className="story-npc-metric-cell">
              <span>Trust</span>
              <strong>{Number(selectedCast.rel?.trust ?? 0)}</strong>
            </div>
            <div className="story-npc-metric-cell">
              <span>Affinity</span>
              <strong>{Number(selectedCast.rel?.affinity ?? 0)}</strong>
            </div>
            <div className="story-npc-metric-cell">
              <span>Disposition</span>
              <strong>{selectedCast.rel?.disposition || (selectedCast.present ? 'Present' : 'Watchful')}</strong>
            </div>
          </div>

          <p className="story-npc-popover-note">
            {selectedCast.rel?.note ||
              selectedCast.member.motivation ||
              selectedCast.member.personality ||
              'Active ensemble participant.'}
          </p>

          {!selectedCast.present && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                onPrefillSummon(selectedCast.member.name);
                setSelectedCast(null);
              }}
            >
              <i className="ph-light ph-megaphone" aria-hidden="true" />
              <span>Summon into Scene</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
