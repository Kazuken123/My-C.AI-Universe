'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';
import type { StoryDraftState } from './story-studio-types';

export interface StudioPublishColumnProps {
  draft: StoryDraftState;
  safeCover: string;
  isSaving: boolean;
  editStoryId: string | null;
  onVisibilityChange: (visibility: 'public' | 'draft') => void;
  onPublish: () => void;
  onSaveDraft: () => void;
}

export function StudioPublishColumn({
  draft,
  safeCover,
  isSaving,
  editStoryId,
  onVisibilityChange,
  onPublish,
  onSaveDraft,
}: StudioPublishColumnProps) {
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

          <FormField label="Visibility" variant="studio" style={{ marginBottom: 0 }}>
            {({ id }) => (
              <div className="select-wrap">
                <select
                  id={id}
                  className="select-control"
                  value={draft.visibility}
                  onChange={(e) => onVisibilityChange(e.target.value === 'draft' ? 'draft' : 'public')}
                >
                  <option value="public">Public — Listed in Stories Discover</option>
                  <option value="draft">Draft — Private to you</option>
                </select>
              </div>
            )}
          </FormField>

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
                <Check size="1em" strokeWidth={1.6} />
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
