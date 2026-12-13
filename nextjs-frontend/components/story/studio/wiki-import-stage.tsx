'use client';

import React from 'react';
import {
  Globe,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  Search,
  Link2,
  Zap,
} from 'lucide-react';
import type { WikiDiscoverResponse } from '@/types/story';
import { safeStoryImgSrc } from '../story-studio-editors';
import { MAX_WIKI_ARCS, MAX_WIKI_CAST, WIKI_EXAMPLES } from './story-studio-types';

export function StoryOriginLanding({
  onSelectWiki,
  onSelectOriginal,
}: {
  onSelectWiki: () => void;
  onSelectOriginal: () => void;
}) {
  return (
    <div className="story-origin-grid">
      <button type="button" className="story-origin-card" onClick={onSelectWiki}>
        <div>
          <span className="story-origin-eyebrow">
            <Globe size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>PATH 1 · WIKI UNIVERSE + CANON STUDIO</span>
          </span>
          <h2>Import &amp; Alter a Wiki Universe</h2>
          <p>
            Paste any Fandom, Wikipedia, wiki.gg, or Miraheze link. Select your cast &amp; arcs, then delete canon deaths,
            rewrite fates, or insert your own relationship truths.
          </p>
          <ul className="story-origin-points">
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>2-stage wiki crawl with portrait roster curation</span></li>
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>Delete/alter canon events &amp; AI Ripple Propagation</span></li>
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>Pre-Play Arc picker, Canon/OC switch &amp; Butterfly meter</span></li>
          </ul>
        </div>
        <div className="story-origin-footer">
          <span>Start from Wiki Link</span>
          <ArrowRight size="1em" strokeWidth={1.6} aria-hidden="true" />
        </div>
      </button>

      <button type="button" className="story-origin-card" onClick={onSelectOriginal}>
        <div>
          <span className="story-origin-eyebrow">
            <Sparkles size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>PATH 2 · 4-STEP ORIGINAL ARCHITECT</span>
          </span>
          <h2>Architect an Original Story World</h2>
          <p>
            Build an ensemble world from scratch with an AI Co-Author: define world laws, assemble NPC rosters or import
            existing characters, craft lorebooks, and author 1–3 opening hooks.
          </p>
          <ul className="story-origin-points">
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>4-step guided world, cast, lore &amp; event deck builder</span></li>
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>Import directly from your existing 1:1 Character library</span></li>
            <li><CheckCircle2 size="1em" strokeWidth={1.6} aria-hidden="true" /><span>Pre-Play Opening Hooks 1–3 &amp; dynamic Tension Director</span></li>
          </ul>
        </div>
        <div className="story-origin-footer">
          <span>Build Original World</span>
          <ArrowRight size="1em" strokeWidth={1.6} aria-hidden="true" />
        </div>
      </button>
    </div>
  );
}

export function WikiDiscoverStage({
  wikiUrl,
  onWikiUrlChange,
  isDiscovering,
  discoverError,
  onDiscover,
  discovery,
  selectedCastTitles,
  setSelectedCastTitles,
  selectedArcTitles,
  setSelectedArcTitles,
  selectedLoreTitles,
  setSelectedLoreTitles,
  onCompile,
}: {
  wikiUrl: string;
  onWikiUrlChange: (value: string) => void;
  isDiscovering: boolean;
  discoverError: string;
  onDiscover: () => void;
  discovery: WikiDiscoverResponse | null;
  selectedCastTitles: Set<string>;
  setSelectedCastTitles: React.Dispatch<React.SetStateAction<Set<string>>>;
  selectedArcTitles: Set<string>;
  setSelectedArcTitles: React.Dispatch<React.SetStateAction<Set<string>>>;
  selectedLoreTitles: Set<string>;
  setSelectedLoreTitles: React.Dispatch<React.SetStateAction<Set<string>>>;
  onCompile: () => void;
}) {
  return (
    <div className="wiki-discover-section">
      <div className="double-bezel-shell">
        <div className="double-bezel-core studio-card">
          <div className="card-header-row">
            <h2 id="wiki-import-url-heading" className="card-heading">Step 1 — Paste Series Wiki URL</h2>
            <span className="story-origin-badge is-wiki">Fandom · Wikipedia · wiki.gg · Miraheze</span>
          </div>
          <div className="inline-input-group">
            <input
              type="url"
              aria-labelledby="wiki-import-url-heading"
              className="form-input"
              value={wikiUrl}
              onChange={(e) => onWikiUrlChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onDiscover();
                }
              }}
              placeholder="https://oshinoko.fandom.com/wiki/Oshi_no_Ko"
            />
            <button type="button" className="btn-island" disabled={isDiscovering} onClick={onDiscover}>
              <span>{isDiscovering ? 'Discovering...' : 'Discover Universe'}</span>
              <span className="btn-island-icon" aria-hidden="true">
                <Search size="1em" strokeWidth={1.6} />
              </span>
            </button>
          </div>

          <div className="story-example-chips">
            {WIKI_EXAMPLES.map((ex) => (
              <button key={ex.url} type="button" className="story-example-chip" onClick={() => onWikiUrlChange(ex.url)}>
                <Link2 size="1em" strokeWidth={1.6} aria-hidden="true" />
                <span>{ex.label}</span>
              </button>
            ))}
          </div>

          {discoverError && (
            <div className="story-inline-alert" role="alert" style={{ marginTop: '10px' }}>
              <span>{discoverError}</span>
            </div>
          )}
        </div>
      </div>

      {discovery && (
        <div className="double-bezel-shell">
          <div className="double-bezel-core studio-card">
            <div className="wiki-discover-header">
              <div>
                <h2 className="card-heading" style={{ marginBottom: '4px' }}>
                  {discovery.title || 'Discovered Universe'}
                </h2>
                <p className="hint" style={{ margin: 0 }}>{discovery.tagline || discovery.sourceUrl}</p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <span className={`wiki-selection-counter ${selectedCastTitles.size >= MAX_WIKI_CAST ? 'is-full' : ''}`}>
                  {selectedCastTitles.size}/{MAX_WIKI_CAST} Cast · {selectedArcTitles.size}/{MAX_WIKI_ARCS} Arcs
                </span>
                <button type="button" className="btn-island" onClick={onCompile}>
                  <span>Compile Universe</span>
                  <span className="btn-island-icon" aria-hidden="true">
                    <Zap size="1em" strokeWidth={1.6} />
                  </span>
                </button>
              </div>
            </div>

            {discovery.fallbackSinglePage && (
              <div className="story-inline-alert story-inline-alert-info">
                <span>
                  Single-page synthesis mode active for this wiki article — compilation will extract key characters,
                  locations, and plot arcs directly.
                </span>
              </div>
            )}

            {discovery.castCandidates?.length > 0 && (
              <div>
                <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '0 0 8px' }}>
                  Cast Roster Candidates ({selectedCastTitles.size}/{MAX_WIKI_CAST} max)
                </h3>
                <div className="wiki-discover-grid">
                  {discovery.castCandidates.map((cand, idx) => {
                    const checked = selectedCastTitles.has(cand.title);
                    const disabled = !checked && selectedCastTitles.size >= MAX_WIKI_CAST;
                    const imgSrc = safeStoryImgSrc((cand as any).avatar || cand.image, '');
                    return (
                      <label
                        key={`${cand.title}_${idx}`}
                        className={`wiki-candidate-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="wiki-candidate-checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={(e) => {
                            setSelectedCastTitles((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked && next.size < MAX_WIKI_CAST) next.add(cand.title);
                              else next.delete(cand.title);
                              return next;
                            });
                          }}
                        />
                        {imgSrc && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img className="wiki-candidate-portrait" src={imgSrc} alt={cand.title} />
                        )}
                        <div className="wiki-candidate-meta">
                          <div className="wiki-candidate-title">{cand.title}</div>
                          <div className="wiki-candidate-blurb">{cand.summary || 'Canon cast page'}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {discovery.arcCandidates?.length > 0 && (
              <div>
                <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '12px 0 8px' }}>
                  Canon Story Arcs ({selectedArcTitles.size}/{MAX_WIKI_ARCS} max)
                </h3>
                <div className="wiki-arc-grid">
                  {discovery.arcCandidates.map((cand, idx) => {
                    const checked = selectedArcTitles.has(cand.title);
                    const disabled = !checked && selectedArcTitles.size >= MAX_WIKI_ARCS;
                    return (
                      <label
                        key={`${cand.title}_${idx}`}
                        className={`wiki-candidate-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="wiki-candidate-checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={(e) => {
                            setSelectedArcTitles((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked && next.size < MAX_WIKI_ARCS) next.add(cand.title);
                              else next.delete(cand.title);
                              return next;
                            });
                          }}
                        />
                        <div className="wiki-candidate-meta">
                          <div className="wiki-candidate-title">{cand.title}</div>
                          <div className="wiki-candidate-blurb">{cand.summary || 'Story arc page'}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {discovery.loreCandidates?.length > 0 && (
              <div>
                <h3 style={{ fontSize: '.94rem', color: 'var(--text-primary)', margin: '12px 0 8px' }}>
                  Locations, Factions &amp; Lore ({selectedLoreTitles.size} selected)
                </h3>
                <div className="wiki-lore-grid">
                  {discovery.loreCandidates.map((cand, idx) => {
                    const checked = selectedLoreTitles.has(cand.title);
                    return (
                      <label key={`${cand.title}_${idx}`} className={`wiki-candidate-card ${checked ? 'is-selected' : ''}`}>
                        <input
                          type="checkbox"
                          className="wiki-candidate-checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedLoreTitles((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(cand.title);
                              else next.delete(cand.title);
                              return next;
                            });
                          }}
                        />
                        <div className="wiki-candidate-meta">
                          <div className="wiki-candidate-title">{cand.title}</div>
                          <div className="wiki-candidate-blurb">{cand.summary || 'World lore page'}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WikiCompileStage({
  title,
  compileProgress,
  onBack,
  onRetry,
  onCancel,
}: {
  title: string;
  compileProgress: { step: string; completed: number; total: number; logs: string[]; error: string };
  onBack: () => void;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const pct = Math.min(100, Math.round((compileProgress.completed / Math.max(1, compileProgress.total)) * 100));
  return (
    <div className="double-bezel-shell" style={{ maxWidth: '820px' }}>
      <div className="double-bezel-core studio-card story-compile-rail">
        <div className="story-compile-header">
          <div>
            <h2 className="card-heading" style={{ marginBottom: '4px' }}>Synthesizing {title}</h2>
            <p className="hint" style={{ margin: 0 }}>Step: <strong>{compileProgress.step}</strong></p>
          </div>
          <span className="story-compile-counter" role="status" aria-live="polite">
            {compileProgress.completed} / {compileProgress.total} ({pct}%)
          </span>
        </div>

        <div
          className="story-compile-track"
          role="progressbar"
          aria-label={`Synthesizing ${title}`}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="story-compile-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="story-compile-log" aria-live="polite">
          {compileProgress.logs.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>

        {compileProgress.error ? (
          <div className="story-inline-alert" role="alert">
            <span>{compileProgress.error}</span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn-ghost btn-sm" onClick={onBack}>Back to Selection</button>
              <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>Retry Compile</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>Cancel &amp; Back</button>
          </div>
        )}
      </div>
    </div>
  );
}
