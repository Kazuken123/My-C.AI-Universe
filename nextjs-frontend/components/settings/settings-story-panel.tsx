'use client';

import React from 'react';
import { useAuth } from '@/context/auth-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { getAvailableProviders } from '@/lib/chat-utils';
import { InlineRoleplayText } from '@/components/chat/inline-roleplay-text';
import {
  MAX_STORY_USER_NOTE_CHARS,
  STORY_OUTPUT_LENGTHS,
  STORY_THINKING_DEPTHS,
  STORY_WRITING_STYLES,
  STORY_WRITING_STYLE_BY_ID,
  resolveEffectiveStoryThinkingDepth,
  type StoryOutputLengthId,
  type StoryThinkingDepthId,
} from '../../../shared/domain/story-style.js';
import type { DefaultProviderId, DirectorEffortId } from '../../../shared/domain/user-preferences.js';

const DIRECTOR_EFFORT_OPTIONS: Array<{ id: DirectorEffortId; label: string; description: string }> = [
  { id: 'off', label: 'Off', description: 'Skip background plot beats' },
  { id: 'low', label: 'Low', description: 'Rare subtle twists' },
  { id: 'medium', label: 'Medium', description: 'Balanced ensemble pacing' },
  { id: 'high', label: 'High', description: 'Active twists & entrances' },
];

export interface SettingsStoryPanelProps {
  globalNoteDraft: string;
  onGlobalNoteDraftChange: (value: string) => void;
}

export function SettingsStoryPanel({
  globalNoteDraft,
  onGlobalNoteDraftChange,
}: SettingsStoryPanelProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { accountPreferences, updateAccountPreferences } = useUserPreferences();

  const { storyDefaults } = accountPreferences;
  const availableProviders = getAvailableProviders(isAdmin);
  const selectedPreset =
    STORY_WRITING_STYLE_BY_ID[storyDefaults.writingStyle] || STORY_WRITING_STYLE_BY_ID.default;
  const effectiveThinking = resolveEffectiveStoryThinkingDepth(
    storyDefaults.outputLength,
    storyDefaults.thinkingDepth
  );

  const handleSelectLength = (nextLen: StoryOutputLengthId) => {
    updateAccountPreferences({
      storyDefaults: {
        outputLength: nextLen,
        ...(nextLen === 'default' ? { thinkingDepth: 'off' } : {}),
      },
    });
  };

  const handleSelectThinking = (nextDepth: StoryThinkingDepthId) => {
    updateAccountPreferences({
      storyDefaults: {
        thinkingDepth: nextDepth,
        ...(nextDepth !== 'off' && storyDefaults.outputLength === 'default'
          ? { outputLength: '1.5x' }
          : {}),
      },
    });
  };

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h3>Story &amp; AI Defaults</h3>
          <p>
            Set default prose style, response length, thinking depth, director pacing, and OOC directives applied to new
            chats and story playthroughs.
          </p>
        </div>
      </div>

      {/* Default AI Engine */}
      <div className="settings-card">
        <span className="settings-card-title">Default AI Engine</span>
        <div className="settings-option-grid" role="group" aria-label="Default AI engine">
          {availableProviders.map((prov) => (
            <button
              key={prov.id}
              type="button"
              className="settings-option-card"
              aria-pressed={storyDefaults.defaultProvider === prov.id}
              disabled={prov.disabled}
              onClick={() =>
                updateAccountPreferences({
                  storyDefaults: { defaultProvider: prov.id as DefaultProviderId },
                })
              }
            >
              <span>{prov.label}</span>
              {!prov.disabled && <span className="settings-option-sub">Used when launching new scenes</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Default Writing Style */}
      <div className="settings-card">
        <span className="settings-card-title">Default Writing Style</span>
        <div
          className="settings-option-grid"
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))' }}
          role="group"
          aria-label="Default writing style"
        >
          {STORY_WRITING_STYLES.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="settings-option-card"
              aria-pressed={storyDefaults.writingStyle === preset.id}
              onClick={() =>
                updateAccountPreferences({
                  storyDefaults: { writingStyle: preset.id },
                })
              }
            >
              <span>{preset.name}</span>
              <span className="settings-option-sub">{preset.description}</span>
            </button>
          ))}
        </div>
        <div className="story-style-preview" style={{ marginTop: 4 }}>
          {selectedPreset.exampleText.split('\n').map((line, idx) => (
            <p key={idx} style={{ margin: 0 }}>
              <InlineRoleplayText text={line} />
            </p>
          ))}
        </div>
      </div>

      {/* Output Length & Thinking Depth */}
      <div className="settings-modal-grid">
        <div className="settings-card">
          <span className="settings-card-title">Default Output Length</span>
          <div className="settings-option-grid" role="group" aria-label="Default output length">
            {STORY_OUTPUT_LENGTHS.map((len) => (
              <button
                key={len.id}
                type="button"
                className="settings-option-card"
                aria-pressed={storyDefaults.outputLength === len.id}
                onClick={() => handleSelectLength(len.id)}
              >
                <span>{len.multiplierLabel} · {len.label}</span>
                <span className="settings-option-sub">~{len.targetWords} words</span>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-card">
          <span className="settings-card-title">Default Thinking Depth</span>
          <div className="settings-option-grid" role="group" aria-label="Default thinking depth">
            {STORY_THINKING_DEPTHS.map((depth) => (
              <button
                key={depth.id}
                type="button"
                className="settings-option-card"
                aria-pressed={effectiveThinking === depth.id}
                onClick={() => handleSelectThinking(depth.id)}
              >
                <span>{depth.label}</span>
                <span className="settings-option-sub">
                  {depth.thinkingBudget > 0 ? `+${depth.thinkingBudget} tokens` : 'Direct prose'}
                </span>
              </button>
            ))}
          </div>
          <p className="settings-card-desc">
            {storyDefaults.outputLength === 'default'
              ? 'Picking Basic, Deep, or Deeper automatically raises length to 1.5× so reasoning never starves prose.'
              : 'Dedicated thinking headroom is added on top of your prose budget.'}
          </p>
        </div>
      </div>

      {/* Director Effort */}
      <div className="settings-card">
        <span className="settings-card-title">Default Story Director Effort</span>
        <div className="settings-option-grid settings-option-grid--4" role="group" aria-label="Default director effort">
          {DIRECTOR_EFFORT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={storyDefaults.directorEffort === opt.id}
              onClick={() =>
                updateAccountPreferences({
                  storyDefaults: { directorEffort: opt.id },
                })
              }
            >
              <span>{opt.label}</span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Global User Note / OOC Directives */}
      <div className="settings-card">
        <div className="settings-modal-field">
          <label htmlFor="settingsGlobalUserNote">
            Global User Note &amp; OOC Directives
          </label>
          <textarea
            id="settingsGlobalUserNote"
            rows={4}
            maxLength={MAX_STORY_USER_NOTE_CHARS}
            value={globalNoteDraft}
            onChange={(e) => onGlobalNoteDraftChange(e.target.value)}
            placeholder="Persistent preferences seeded into new stories (e.g. Keep dialogue sharp, favor grounded physical tension, avoid summarizing my actions)."
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="settings-modal-hint">
              Pre-fills User Note for new Story Mode playthroughs. Save Changes applies this note.
            </span>
            <span className="mono-tag">
              {globalNoteDraft.length} / {MAX_STORY_USER_NOTE_CHARS}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
