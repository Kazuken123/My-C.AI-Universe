'use client';

import React from 'react';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { resolveAvatarUrl } from '@/lib/character-utils';
import type { CharacterExpressionsMap } from '@/types/character';
import type { CharacterExpressionKey } from '../../../../shared/domain/character-expressions.js';

export interface CharacterLivePreviewProps {
  onReturnToEditor?: React.MouseEventHandler<HTMLAnchorElement>;
  name: string;
  username?: string;
  tagline: string;
  greeting: string;
  categories: string;
  avatar: string;
  expressions: CharacterExpressionsMap;
  previewExpressionKey: CharacterExpressionKey | '';
  initialRelationshipStage: string;
  initialAffinity: number;
  voiceId: string;
  voiceName: string;
  relationshipDynamic: string;
}

export function CharacterLivePreview({
  onReturnToEditor,
  name,
  username,
  tagline,
  greeting,
  categories,
  avatar,
  expressions,
  previewExpressionKey,
  initialRelationshipStage,
  initialAffinity,
  voiceId,
  voiceName,
  relationshipDynamic,
}: CharacterLivePreviewProps) {
  return (
    <div id="studio-preview" tabIndex={-1} role="region" aria-label="Character preview" className="lg:sticky top-6 space-y-4">
      <div className="flex items-center justify-between px-1">
        <span className="font-mono text-xs font-semibold uppercase tracking-wider text-text-muted">
          Character preview
        </span>
        <a className="atlas-preview-link" href="#studio-fields" onClick={onReturnToEditor}>
          Back to editor ↑
        </a>
      </div>

      <DoubleBezel coreClassName="p-6 space-y-4">
        <div className="flex items-start gap-4">
          <div className="relative h-16 w-16 shrink-0 rounded-2xl overflow-hidden border border-accent/40 bg-core-elevated shadow-md">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolveAvatarUrl((previewExpressionKey && expressions[previewExpressionKey]) || avatar, name || 'New Character')}
              alt={name || 'Preview'}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="font-display text-lg font-bold text-text-primary truncate">{name || 'New Character'}</h3>
            <p className="font-mono text-[11px] text-text-muted truncate">{username ? `@${username}` : '@you'}</p>
            <p className="text-xs text-text-secondary line-clamp-2">{tagline || 'Roleplay character'}</p>
          </div>
        </div>

        <div className="rounded-xl border border-border-hairline bg-white/[0.02] p-3 text-xs italic text-text-secondary">
          {greeting.trim() ? <>&ldquo;{greeting}&rdquo;</> : <span className="text-text-muted">Scene awaits its opening line…</span>}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {categories
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 3)
            .map((cat) => (
              <span
                key={cat}
                className="rounded-full border border-border-hairline bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-text-muted"
              >
                {cat}
              </span>
            ))}
        </div>

        <div className="rounded-lg border border-border-hairline bg-core-elevated p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-text-muted">Relationship State:</span>
            <span className="font-mono font-bold text-accent">
              {initialRelationshipStage} ({initialAffinity >= 0 ? `+${initialAffinity}` : initialAffinity})
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-text-muted">Voice Engine:</span>
            <span className="font-mono font-semibold text-text-primary truncate max-w-[160px]">
              {voiceId ? voiceName || 'Fish Audio' : 'Browser Speech'}
            </span>
          </div>
          {relationshipDynamic && (
            <p className="text-[11px] text-text-secondary italic">{relationshipDynamic}</p>
          )}
        </div>
      </DoubleBezel>
    </div>
  );
}
