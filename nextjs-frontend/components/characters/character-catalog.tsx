'use client';

import React, { Suspense, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { DiscoverModeNav } from '@/components/layout/discover-mode-nav';
import {
  consumeDiscoverTransition,
  type DiscoverEnterDirection,
} from '@/lib/discover-transition';

function isDiscoverMotionAllowed(): boolean {
  if (typeof document === 'undefined') return true;
  const mode = document.documentElement?.dataset?.orbitMotion;
  if (mode === 'paused') return false;
  if (mode === 'running') return true;
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
import {
  CHARACTER_CATEGORY_TABS,
  resolveCharacterCategory,
} from '@/lib/catalog-filters';
import { flushSync } from 'react-dom';
import type { Character, CharacterSortOption } from '@/types/character';
import { CharacterCard } from './character-card';
import { OrbitHero } from './orbit-hero';
import { api } from '@/lib/api';
import { sceneSparkCreateHref } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { getShortcutMode, resolveNavigationShortcutAction } from '@/lib/keyboard-shortcuts';

function CategoryParamSync({ onSync }: { onSync: (category: string) => void }) {
  const searchParams = useSearchParams();
  const rawCategory = searchParams.get('category');

  useEffect(() => {
    onSync(resolveCharacterCategory(rawCategory));
  }, [rawCategory, onSync]);

  return null;
}

function transitionCatalog(update: () => void) {
  const run = (window as Window & { orbitViewTransition?: (callback: () => void) => unknown }).orbitViewTransition;
  if (run) run(() => flushSync(update));
  else update();
}

export function CharacterCatalog() {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const [hydrated, setHydrated] = useState(false);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('All Canon');
  const [sort, setSort] = useState<CharacterSortOption>('popular');
  const [enterDir, setEnterDir] = useState<DiscoverEnterDirection>('none');

  useEffect(() => {
    setHydrated(true);
  }, []);

  const handleSyncCategory = useCallback((nextCategory: string) => {
    setActiveCategory((prev) => (prev === nextCategory ? prev : nextCategory));
  }, []);

  useLayoutEffect(() => {
    const dir = consumeDiscoverTransition('characters');
    if (dir !== 'none' && isDiscoverMotionAllowed()) setEnterDir(dir);
  }, []);

  const fetchCharacters = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    document.getElementById('discover-grid')?.scrollTo({ left: 0, behavior: 'instant' });
    setError(null);
    try {
      const category = activeCategory === 'All Canon' ? undefined : activeCategory === 'Mentor' ? 'Helper' : activeCategory;
      const data = await api.getCharacters({ search: search.trim() || undefined, category, sort });
      if (currentRequest === requestId.current) transitionCatalog(() => {
        if (currentRequest === requestId.current) {
          setCharacters(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      });
    } catch (err: unknown) {
      if (currentRequest === requestId.current) {
        setError(err instanceof Error ? err.message : 'Could not load characters.');
        setLoading(false);
      }
    }
  }, [search, activeCategory, sort]);

  useEffect(() => {
    const pendingRequests = requestId;
    const delay = search.trim() ? 180 : 0;
    const timer = setTimeout(fetchCharacters, delay);
    return () => { clearTimeout(timer); pendingRequests.current++; };
  }, [fetchCharacters, search]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const active = document.activeElement;
      if (active?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const action = resolveNavigationShortcutAction(event, getShortcutMode());
      if (action?.type === 'focus-search') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const resetFilters = () => {
    setSearch('');
    setActiveCategory('All Canon');
    router.push('/', { scroll: false });
  };
  const hasFilters = Boolean(search || activeCategory !== 'All Canon');

  return (
    <div
      className="content-container orbit-discover"
      data-discover-mode="characters"
      data-enter-dir={enterDir}
    >
      {hydrated && (
        <Suspense fallback={null}>
          <CategoryParamSync onSync={handleSyncCategory} />
        </Suspense>
      )}
      <DiscoverModeNav active="characters" />
      <header className="discover-topbar universe-searchbar">
        <div className="topbar-title-group"><span className="topbar-index">YOUR UNIVERSE</span><span className="topbar-heading">Discover</span></div>
        <div className="search-controls md:ml-auto" style={{ gap: '10px', flexWrap: 'wrap' }}>
          <div className="search-box">
            <i className="ph-light ph-magnifying-glass search-icon" aria-hidden="true" />
            <input ref={searchInputRef} type="search" id="discoverSearch" value={search} onChange={event => setSearch(event.target.value)} aria-label="Search characters" placeholder="Search characters, worlds, stories..." autoComplete="off" />
            <kbd className="search-kbd">/</kbd>
          </div>
        </div>
        <Link
          href={sceneSparkCreateHref()}
          className="btn-secondary max-md:order-2 whitespace-nowrap shrink-0 rounded-full px-4 text-xs"
          data-discover-scene-spark
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /></svg>
          <span>Start with a scene</span>
        </Link>
      </header>
      {hasFilters ? <h1 className="sr-only">Discover characters</h1> : <OrbitHero />}
      <section className="section-block orbit-roster" id="character-roster" aria-labelledby="roster-heading">
        <div className="orbit-section-heading">
          <div><h2 id="roster-heading">{hasFilters ? 'Find your kind of story' : 'Discover your next connection'}</h2><p role="status">{loading ? 'Finding your next connection…' : error ? 'Your universe will be right back.' : characters.length + ' characters. Endless ways to begin.'}</p></div>
          <div className="select-wrap">
            <i className="ph-light ph-funnel-simple select-icon" aria-hidden="true" />
            <select className="select-control" id="discoverSort" value={sort} onChange={event => { const value = event.target.value as CharacterSortOption; transitionCatalog(() => setSort(value)); }} aria-label="Sort characters">
              <option value="popular">Most interactions</option><option value="likes">Most loved</option><option value="newest">New arrivals</option><option value="name">Name A–Z</option>
            </select>
          </div>
        </div>
        <div className="roster-filter-bar"><div className="category-pills" id="category-pills" role="group" aria-label="Character Categories">
          {CHARACTER_CATEGORY_TABS.map(tab => (
            <Link
              key={tab.label}
              href={tab.href}
              scroll={false}
              onClick={() => transitionCatalog(() => setActiveCategory(tab.label))}
              className={cn('category-pill', activeCategory === tab.label && 'active')}
              aria-current={activeCategory === tab.label ? 'page' : undefined}
            >
              {tab.label}
            </Link>
          ))}
        </div></div>
        <div className="character-rail" data-character-rail>
        <button className="rail-arrow rail-prev" type="button" data-rail-prev aria-label="Previous characters" aria-controls="discover-grid" hidden>
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <div className="bento-character-grid character-track" id="discover-grid" aria-busy={loading} tabIndex={0} role="region" aria-roledescription="carousel" aria-label="Characters. Use left and right arrow keys to browse.">
          {loading ? Array.from({ length: 8 }, (_, index) => <div className="orbit-skeleton" key={index} aria-hidden="true" />) : error ? (
            <div className="orbit-state" role="alert"><h3>A little pause in the story.</h3><p>We couldn’t load the characters. Please try again.</p><button className="btn-island" type="button" onClick={fetchCharacters}>Try again <span aria-hidden="true">↗</span></button></div>
          ) : characters.length ? characters.map(character => <CharacterCard key={character.id} character={character} />) : (
            <div className="orbit-state"><h3>{hasFilters ? 'No characters found. Yet.' : 'Your universe starts here.'}</h3><p>{hasFilters ? 'Try a different name or explore another genre.' : 'Create your first character and give a new story a beginning.'}</p>{hasFilters ? <button className="btn-island" type="button" onClick={resetFilters}>Clear filters</button> : <Link className="btn-island" href="/create">Create a character ↗</Link>}</div>
          )}
        </div>
        <button className="rail-arrow rail-next" type="button" data-rail-next aria-label="Next characters" aria-controls="discover-grid" hidden>
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
        </button>
        <span className="sr-only" data-rail-status role="status" aria-live="polite" />
        </div>
      </section>
      <footer className="orbit-footer"><strong>Made for the stories only you can tell.</strong><span>My C.AI Universe · Your imagination, in motion.</span></footer>
    </div>
  );
}
