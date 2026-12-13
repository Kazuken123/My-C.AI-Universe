'use client';

import React from 'react';
import { GitBranch, Sparkles, Plus } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';
import type { CanonOverride } from '@/types/story';
import { CastRosterEditor, LorebookEditorList, makeStudioId } from '../story-studio-editors';
import type { StoryDraftState } from './story-studio-types';
import { StudioPublishColumn } from './studio-publish-column';

export function WikiAlterStage({
  draft,
  setDraft,
  milestoneInputs,
  setMilestoneInputs,
  isRippleSyncing,
  onPropagateRipple,
  safeCover,
  isSaving,
  editStoryId,
  onSaveStory,
}: {
  draft: StoryDraftState;
  setDraft: React.Dispatch<React.SetStateAction<StoryDraftState>>;
  milestoneInputs: Record<number, string>;
  setMilestoneInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  isRippleSyncing: boolean;
  onPropagateRipple: () => void;
  safeCover: string;
  isSaving: boolean;
  editStoryId: string | null;
  onSaveStory: (visibility: 'public' | 'draft') => void;
}) {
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

  const milestoneTargets = new Set<string>();
  draft.arcs.forEach((a) =>
    (a.canonMilestones || []).forEach((m) => milestoneTargets.add(String(m || '').trim()))
  );
  const customTruthOverrides = draft.canonOverrides
    .map((ov, idx) => ({ ov, idx }))
    .filter(({ ov }) => !(ov.type === 'delete_event' && milestoneTargets.has(String(ov.target || '').trim())));

  return (
    <div className="studio-grid canon-studio-shell">
      <div className="studio-left-col">
        <div className="double-bezel-shell">
          <div className="double-bezel-core studio-card">
            <div className="card-header-row">
              <h2 className="card-heading">1. Universe Identity &amp; Rules</h2>
              <span className="story-origin-badge is-wiki">Wiki Universe</span>
            </div>
            <div className="form-row-2col">
              <FormField label="Universe Title" required variant="studio">
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    className="form-input"
                    value={draft.title}
                    onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                    placeholder="Oshi no Ko"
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
              <FormField label="Headline / Tagline" variant="studio">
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
            <div className="form-row-2col">
              <FormField label="World Premise" variant="studio" style={{ marginBottom: 0 }}>
                {({ id }) => (
                  <textarea
                    id={id}
                    className="form-textarea"
                    rows={3}
                    value={draft.worldPremise}
                    onChange={(e) => setDraft((p) => ({ ...p, worldPremise: e.target.value }))}
                  />
                )}
              </FormField>
              <FormField label="World Rules & Laws" variant="studio" style={{ marginBottom: 0 }}>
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
            </div>
          </div>
        </div>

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
                  <GitBranch size="1em" strokeWidth={1.6} style={{ color: 'var(--accent)' }} aria-hidden="true" />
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
                onClick={onPropagateRipple}
              >
                <span>{isRippleSyncing ? 'Propagating...' : 'Propagate Ripple Effects (AI)'}</span>
                <span className="btn-island-icon" aria-hidden="true">
                  <Sparkles size="1em" strokeWidth={1.6} />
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
                            <FormField
                              label={
                                st.state === 'delete'
                                  ? 'Counter-Fact Truth (What happened instead)'
                                  : 'Rewritten Canon Event'
                              }
                              variant="studio"
                              style={{ margin: 0 }}
                              labelStyle={{ fontSize: '.76rem' }}
                            >
                              {({ id }) => (
                                <textarea
                                  id={id}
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
                              )}
                            </FormField>
                          )}
                        </div>
                      );
                    })}

                    <div className="canon-add-milestone-row">
                      <input
                        type="text"
                        aria-label={`Add custom divergent event to ${arc.title}`}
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
                              idx === arcIdx ? { ...a, canonMilestones: [...(a.canonMilestones || []), label] } : a
                            ),
                            canonOverrides: [
                              ...prev.canonOverrides,
                              { id: makeStudioId('ov'), type: 'add_fact', target: arc.title, replacement: label, note: arc.title },
                            ],
                          }));
                          setMilestoneInputs((prev) => ({ ...prev, [arcIdx]: '' }));
                        }}
                      >
                        <Plus size="1em" strokeWidth={1.6} aria-hidden="true" />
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
                  <p className="hint" style={{ margin: 0 }}>No custom relationship or world truth rules yet.</p>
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
                        <FormField label="Rule Type" variant="studio" style={{ margin: 0 }}>
                          {({ id }) => (
                            <div className="select-wrap">
                              <select
                                id={id}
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
                          )}
                        </FormField>
                        <FormField label="Target (Character / Event)" variant="studio" style={{ margin: 0 }}>
                          {({ id }) => (
                            <input
                              id={id}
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
                          )}
                        </FormField>
                      </div>
                      <FormField label="Absolute World Truth / Replacement" variant="studio" style={{ margin: 0 }}>
                        {({ id }) => (
                          <input
                            id={id}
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
                        )}
                      </FormField>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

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
                <Plus size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>Add Cast Member</span>
              </button>
            </div>
            <CastRosterEditor cast={draft.cast} onChange={(nextCast) => setDraft((p) => ({ ...p, cast: nextCast }))} />
          </div>
        </div>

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
                <Plus size="1em" strokeWidth={1.6} aria-hidden="true" />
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
        onPublish={() => onSaveStory(draft.visibility || 'public')}
        onSaveDraft={() => onSaveStory('draft')}
      />
    </div>
  );
}
