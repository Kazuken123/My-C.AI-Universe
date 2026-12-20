'use client';

import React from 'react';
import { Globe, Loader2, Sparkles } from 'lucide-react';
import { AccentButton } from '@/components/ui/accent-button';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { FormField } from '@/components/ui/form-field';

export interface SynthesisAcceleratorsProps {
  aiConcept: string;
  onAiConceptChange: (value: string) => void;
  isGeneratingAI: boolean;
  onGenerateAI: () => void;
  wikiInput: string;
  onWikiInputChange: (value: string) => void;
  isExtractingWiki: boolean;
  onExtractWiki: () => void;
}

export function SynthesisAccelerators({
  aiConcept,
  onAiConceptChange,
  isGeneratingAI,
  onGenerateAI,
  wikiInput,
  onWikiInputChange,
  isExtractingWiki,
  onExtractWiki,
}: SynthesisAcceleratorsProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <DoubleBezel className="min-w-0" coreClassName="p-5 space-y-3">
        <div className="flex items-center gap-2 text-accent">
          <Sparkles className="h-4 w-4" />
          <h2 className="font-display text-sm font-bold text-text-primary">Start from a concept</h2>
        </div>
        <p className="text-xs text-text-muted leading-relaxed">
          Input a one-line prompt to generate a full personality, appearance, backstory, and greeting.
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <FormField label="Character concept prompt" srOnlyLabel className="flex-1 min-w-0">
            {({ id }) => (
              <input
                id={id}
                type="text"
                value={aiConcept}
                onChange={(e) => onAiConceptChange(e.target.value)}
                placeholder="e.g. Rogue alchemist seeking redemption in neon Tokyo"
                className="flex-1 min-w-0 w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onGenerateAI();
                  }
                }}
              />
            )}
          </FormField>
          <AccentButton
            type="button"
            onClick={onGenerateAI}
            disabled={isGeneratingAI}
            className="gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shrink-0 w-full sm:w-auto"
          >
            {isGeneratingAI ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{isGeneratingAI ? 'Synthesizing...' : 'Generate'}</span>
          </AccentButton>
        </div>
      </DoubleBezel>

      <DoubleBezel className="min-w-0" coreClassName="p-5 space-y-3">
        <div className="flex items-center gap-2 text-sky-400">
          <Globe className="h-4 w-4" />
          <h2 className="font-display text-sm font-bold text-text-primary">Canon Wiki Lore Parser</h2>
        </div>
        <p className="text-xs text-text-muted leading-relaxed">
          Ingest character lore, history, and traits directly from Fandom or Wikipedia.
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <FormField label="Canon wiki URL" srOnlyLabel className="flex-1 min-w-0">
            {({ id }) => (
              <input
                id={id}
                type="url"
                value={wikiInput}
                onChange={(e) => onWikiInputChange(e.target.value)}
                placeholder="https://fandom.com/wiki/..."
                className="flex-1 min-w-0 w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onExtractWiki();
                  }
                }}
              />
            )}
          </FormField>
          <button
            type="button"
            onClick={onExtractWiki}
            disabled={isExtractingWiki}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-400 transition-colors hover:bg-sky-500/20 disabled:opacity-50 shrink-0 w-full sm:w-auto"
          >
            {isExtractingWiki ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
            <span>{isExtractingWiki ? 'Ingesting...' : 'Ingest Lore'}</span>
          </button>
        </div>
      </DoubleBezel>
    </div>
  );
}
