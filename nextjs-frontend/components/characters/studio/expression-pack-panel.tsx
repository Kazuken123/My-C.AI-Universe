'use client';

import React from 'react';
import { Loader2, Sparkles, User } from 'lucide-react';
import type { CharacterExpressionsMap } from '@/types/character';
import {
  CHARACTER_EXPRESSIONS,
  type CharacterExpressionKey,
} from '../../../../shared/domain/character-expressions.js';
import { cn } from '@/lib/utils';

export interface ExpressionPackPanelProps {
  expressions: CharacterExpressionsMap;
  previewExpressionKey: CharacterExpressionKey | '';
  onSelectPreviewKey: (key: CharacterExpressionKey | '') => void;
  isGeneratingPackAI: boolean;
  generatingExprKey: string | null;
  exprUploadRef: React.RefObject<HTMLInputElement>;
  onExpressionFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onGeneratePack: () => void;
  onGenerateSlot: (key: CharacterExpressionKey) => void;
  onRequestUpload: (key: CharacterExpressionKey) => void;
  onClearSlot: (key: CharacterExpressionKey) => void;
}

export function ExpressionPackPanel({
  expressions,
  previewExpressionKey,
  onSelectPreviewKey,
  isGeneratingPackAI,
  generatingExprKey,
  exprUploadRef,
  onExpressionFileChange,
  onGeneratePack,
  onGenerateSlot,
  onRequestUpload,
  onClearSlot,
}: ExpressionPackPanelProps) {
  return (
    <div className="rounded-xl border border-border-hairline bg-white/[0.02] p-4 space-y-3">
      <input
        ref={exprUploadRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={onExpressionFileChange}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-mono text-xs font-semibold text-text-primary">Facial Expressions</div>
          <p className="text-[11px] text-text-muted">
            Portraits switch automatically in chat when mood changes.
          </p>
        </div>
        <button
          type="button"
          onClick={onGeneratePack}
          disabled={isGeneratingPackAI}
          className="atlas-action atlas-action--secondary atlas-action--compact inline-flex items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
        >
          {isGeneratingPackAI ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          <span>{isGeneratingPackAI ? 'Generating 6...' : 'Generate Expression Pack (AI)'}</span>
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {CHARACTER_EXPRESSIONS.map((item) => {
          const url = expressions[item.key] || '';
          const isActive = previewExpressionKey === item.key;
          return (
            <div
              key={item.key}
              className={cn(
                'rounded-xl border p-2.5 space-y-2 bg-input',
                isActive ? 'border-accent bg-accent/10' : 'border-border-hairline'
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectPreviewKey(isActive ? '' : item.key)}
                  className="h-14 w-14 shrink-0 rounded-lg overflow-hidden border border-border-subtle bg-core flex items-center justify-center"
                  title={`Preview ${item.label}`}
                >
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={url} alt={item.label} width={56} height={56} className="h-14 w-14 object-cover object-top" />
                  ) : (
                    <User className="h-5 w-5 text-text-muted" />
                  )}
                </button>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-text-primary truncate">{item.label}</div>
                  <div className="font-mono text-[10px] text-text-muted">{url ? 'Saved in DB' : 'Not set'}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={generatingExprKey === item.key}
                  onClick={() => onGenerateSlot(item.key)}
                  className="atlas-action atlas-action--secondary atlas-action--compact rounded border border-border-hairline bg-white/5 px-2 py-1 text-[11px] font-medium text-text-primary hover:border-accent disabled:opacity-50"
                >
                  {generatingExprKey === item.key ? '...' : 'AI'}
                </button>
                <button
                  type="button"
                  onClick={() => onRequestUpload(item.key)}
                  className="atlas-action atlas-action--secondary atlas-action--compact rounded border border-border-hairline bg-white/5 px-2 py-1 text-[11px] font-medium text-text-secondary hover:text-text-primary"
                >
                  Upload
                </button>
                {url && (
                  <button
                    type="button"
                    onClick={() => onClearSlot(item.key)}
                    className="atlas-action atlas-action--tertiary atlas-action--compact rounded px-1.5 py-1 text-[11px] text-text-muted hover:text-text-primary"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
