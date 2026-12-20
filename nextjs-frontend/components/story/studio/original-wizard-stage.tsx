'use client';

import React from 'react';
import {
  Wand2,
  ArrowRight,
  Users,
  Plus,
  ArrowLeft,
  Check,
} from 'lucide-react';
import { Tabs, TabList, Tab, TabPanel } from '@/components/ui/tabs';
import { FormField } from '@/components/ui/form-field';
import { CastRosterEditor, LorebookEditorList, makeStudioId } from '../story-studio-editors';
import type { StoryDraftState } from './story-studio-types';
import { StudioPublishColumn } from './studio-publish-column';

export function OriginalWizardStage({
  draft,
  setDraft,
  originalStep,
  setOriginalStep,
  maxUnlockedStep,
  setMaxUnlockedStep,
  editStoryId,
  assistingStep,
  onOriginalAssist,
  onOpenImport,
  onTitleMissingError,
  safeCover,
  isSaving,
  onSaveStory,
}: {
  draft: StoryDraftState;
  setDraft: React.Dispatch<React.SetStateAction<StoryDraftState>>;
  originalStep: number;
  setOriginalStep: React.Dispatch<React.SetStateAction<number>>;
  maxUnlockedStep: number;
  setMaxUnlockedStep: React.Dispatch<React.SetStateAction<number>>;
  editStoryId: string | null;
  assistingStep: 'premise' | 'cast' | 'lore' | 'opening' | null;
  onOriginalAssist: (step: 'premise' | 'cast' | 'lore' | 'opening') => void;
  onOpenImport: () => void;
  onTitleMissingError: () => void;
  safeCover: string;
  isSaving: boolean;
  onSaveStory: (visibility: 'public' | 'draft') => void;
}) {
  return (
    <Tabs
      value={String(originalStep)}
      onValueChange={(next) => setOriginalStep(Number(next))}
      idPrefix="original-wizard"
    >
      <TabList className="story-stepper" aria-label="Original Story Architect Steps">
        {['Premise & Rules', 'Cast Roster', 'Lore & Event Deck', 'Opening Hooks'].map((label, idx) => {
          const isActive = idx === originalStep;
          const isComplete = idx < originalStep;
          const disabled = idx > maxUnlockedStep && !editStoryId;
          return (
            <Tab
              key={label}
              value={String(idx)}
              disabled={disabled}
              className={`story-step-pill ${isActive ? 'is-active' : ''} ${isComplete ? 'is-complete' : ''}`}
            >
              <span className="story-step-num" aria-hidden="true">{isComplete ? '✓' : idx + 1}</span>
              <span>{label}</span>
            </Tab>
          );
        })}
      </TabList>

      <div className="studio-grid">
        <div className="studio-left-col">
          <TabPanel value="0">
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row">
                  <h2 className="card-heading">Step 1 — World Premise &amp; Rules</h2>
                  <button
                    type="button"
                    className="btn-secondary btn-sm story-coauthor-btn"
                    disabled={assistingStep === 'premise'}
                    onClick={() => onOriginalAssist('premise')}
                  >
                    <Wand2 size="1em" strokeWidth={1.6} aria-hidden="true" />
                    <span>{assistingStep === 'premise' ? 'Thinking...' : 'AI Co-Author'}</span>
                  </button>
                </div>
                <div className="form-row-2col">
                  <FormField label="Story Title" required variant="studio">
                    {({ id }) => (
                      <input
                        id={id}
                        type="text"
                        className="form-input"
                        value={draft.title}
                        onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                        placeholder="Echoes of Kepler-7"
                      />
                    )}
                  </FormField>
                  <FormField label="Genre Tags (comma-separated)" variant="studio">
                    {({ id }) => (
                      <input
                        id={id}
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
                    )}
                  </FormField>
                </div>
                <div className="form-row-2col">
                  <FormField label="Tagline" variant="studio">
                    {({ id }) => (
                      <input
                        id={id}
                        type="text"
                        className="form-input"
                        value={draft.tagline}
                        onChange={(e) => setDraft((p) => ({ ...p, tagline: e.target.value }))}
                      />
                    )}
                  </FormField>
                  <FormField label="Tone & Narrative Style" variant="studio">
                    {({ id }) => (
                      <input
                        id={id}
                        type="text"
                        className="form-input"
                        value={draft.toneStyle}
                        onChange={(e) => setDraft((p) => ({ ...p, toneStyle: e.target.value }))}
                      />
                    )}
                  </FormField>
                </div>
                <FormField label="Cover Image URL" variant="studio">
                  {({ id }) => (
                    <input
                      id={id}
                      type="text"
                      className="form-input"
                      value={draft.coverImage}
                      onChange={(e) => setDraft((p) => ({ ...p, coverImage: e.target.value.trim() }))}
                      placeholder="https://..."
                    />
                  )}
                </FormField>
                <FormField label="World Premise" required variant="studio">
                  {({ id }) => (
                    <textarea
                      id={id}
                      className="form-textarea"
                      rows={4}
                      value={draft.worldPremise}
                      onChange={(e) => setDraft((p) => ({ ...p, worldPremise: e.target.value }))}
                    />
                  )}
                </FormField>
                <FormField label="World Rules & Mechanics" variant="studio" style={{ marginBottom: 0 }}>
                  {({ id }) => (
                    <textarea
                      id={id}
                      className="form-textarea"
                      rows={3}
                      value={draft.worldRules}
                      onChange={(e) => setDraft((p) => ({ ...p, worldRules: e.target.value }))}
                    />
                  )}
                </FormField>
                <div className="story-step-footer">
                  <span />
                  <button
                    type="button"
                    className="btn-island"
                    onClick={() => {
                      if (!draft.title.trim()) {
                        onTitleMissingError();
                        return;
                      }
                      setOriginalStep(1);
                      setMaxUnlockedStep((m) => Math.max(m, 1));
                    }}
                  >
                    <span>Next: Cast Roster</span>
                    <span className="btn-island-icon" aria-hidden="true">
                      <ArrowRight size="1em" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </TabPanel>

          <TabPanel value="1">
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                  <h2 className="card-heading">Step 2 — Cast Roster ({draft.cast.length})</h2>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button type="button" className="btn-secondary btn-sm" onClick={onOpenImport}>
                      <Users size="1em" strokeWidth={1.6} aria-hidden="true" />
                      <span>Import from My Characters</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-sm story-coauthor-btn"
                      disabled={assistingStep === 'cast'}
                      onClick={() => onOriginalAssist('cast')}
                    >
                      <Wand2 size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                      <Plus size="1em" strokeWidth={1.6} aria-hidden="true" />
                      <span>Add Custom Cast</span>
                    </button>
                  </div>
                </div>

                <CastRosterEditor cast={draft.cast} onChange={(nextCast) => setDraft((p) => ({ ...p, cast: nextCast }))} />

                <div className="story-step-footer">
                  <button type="button" className="btn-ghost" onClick={() => setOriginalStep(0)}>
                    <ArrowLeft size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                      <ArrowRight size="1em" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </TabPanel>

          <TabPanel value="2">
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                  <h2 className="card-heading">Step 3 — Locations, Factions &amp; Event Deck</h2>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-secondary btn-sm story-coauthor-btn"
                      disabled={assistingStep === 'lore'}
                      onClick={() => onOriginalAssist('lore')}
                    >
                      <Wand2 size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                            <FormField label="Event Title" variant="studio" style={{ margin: 0 }}>
                              {({ id }) => (
                                <input
                                  id={id}
                                  type="text"
                                  className="form-input"
                                  value={ev.title}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDraft((p) => ({
                                      ...p,
                                      eventDeck: p.eventDeck.map((item, i) => (i === idx ? { ...item, title: val } : item)),
                                    }));
                                  }}
                                />
                              )}
                            </FormField>
                            <FormField label="Trigger Hint" variant="studio" style={{ margin: 0 }}>
                              {({ id }) => (
                                <input
                                  id={id}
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
                              )}
                            </FormField>
                          </div>
                          <FormField label="Description" variant="studio" style={{ margin: 0 }}>
                            {({ id }) => (
                              <textarea
                                id={id}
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
                            )}
                          </FormField>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="story-step-footer">
                  <button type="button" className="btn-ghost" onClick={() => setOriginalStep(1)}>
                    <ArrowLeft size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                      <ArrowRight size="1em" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </TabPanel>

          <TabPanel value="3">
            <div className="double-bezel-shell">
              <div className="double-bezel-core studio-card">
                <div className="card-header-row" style={{ flexWrap: 'wrap' }}>
                  <h2 className="card-heading">Step 4 — Opening Scenario Hooks ({draft.startingHooks.length}/3)</h2>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-secondary btn-sm story-coauthor-btn"
                      disabled={assistingStep === 'opening'}
                      onClick={() => onOriginalAssist('opening')}
                    >
                      <Wand2 size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                        <FormField label="Hook Title" required variant="studio" style={{ margin: 0 }}>
                          {({ id }) => (
                            <input
                              id={id}
                              type="text"
                              className="form-input"
                              value={hook.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((p) => ({
                                  ...p,
                                  startingHooks: p.startingHooks.map((h, i) => (i === idx ? { ...h, title: val } : h)),
                                }));
                              }}
                            />
                          )}
                        </FormField>
                        <FormField label="Active Cast Names (comma-separated)" variant="studio" style={{ margin: 0 }}>
                          {({ id }) => (
                            <input
                              id={id}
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
                          )}
                        </FormField>
                      </div>
                      <FormField label="Summary" variant="studio" style={{ margin: 0 }}>
                        {({ id }) => (
                          <input
                            id={id}
                            type="text"
                            className="form-input"
                            value={hook.summary}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((p) => ({
                                ...p,
                                startingHooks: p.startingHooks.map((h, i) => (i === idx ? { ...h, summary: val } : h)),
                              }));
                            }}
                          />
                        )}
                      </FormField>
                      <FormField label="Opening Scene Narrative" variant="studio" style={{ margin: 0 }}>
                        {({ id }) => (
                          <textarea
                            id={id}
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
                        )}
                      </FormField>
                    </div>
                  ))}
                </div>

                <div className="story-step-footer">
                  <button type="button" className="btn-ghost" onClick={() => setOriginalStep(2)}>
                    <ArrowLeft size="1em" strokeWidth={1.6} aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isSaving}
                      onClick={() => onSaveStory('draft')}
                    >
                      Save as Draft
                    </button>
                    <button
                      type="button"
                      className="btn-island"
                      disabled={isSaving}
                      onClick={() => onSaveStory(draft.visibility || 'public')}
                    >
                      <span>{isSaving ? 'Saving...' : editStoryId ? 'Save Story Changes' : 'Publish Story'}</span>
                      <span className="btn-island-icon" aria-hidden="true">
                        <Check size="1em" strokeWidth={1.6} aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </TabPanel>
        </div>

        <StudioPublishColumn
          draft={draft}
          safeCover={safeCover}
          isSaving={isSaving}
          editStoryId={editStoryId}
          onVisibilityChange={(v) => setDraft((p) => ({ ...p, visibility: v }))}
          onPublish={() => onSaveStory(draft.visibility || 'public')}
          onSaveDraft={() => onSaveStory('draft')}
        />
      </div>
    </Tabs>
  );
}
