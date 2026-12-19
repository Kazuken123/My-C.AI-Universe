'use client';

import React, { Suspense, useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { sortStoryCatalog } from '../../../shared/domain/story-catalog.js';
import { DiscoverModeNav } from '@/components/layout/discover-mode-nav';
import {
  consumeDiscoverTransition,
  type DiscoverEnterDirection,
} from '@/lib/discover-transition';
import {
  STORY_ORIGIN_TABS,
  resolveStoryOriginFilter,
  type PublicStoryOriginFilter,
} from '@/lib/catalog-filters';
import type { StorySummaryWithLike } from '@/types/story';
import { api } from '@/lib/api';
import { formatCount } from '@/lib/character-utils';
import { storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { cn } from '@/lib/utils';
import { getShortcutMode, resolveNavigationShortcutAction } from '@/lib/keyboard-shortcuts';
import { LikeButton } from '@/components/ui/like-button';

type OriginFilter = PublicStoryOriginFilter | 'mine';

function OriginParamSync({ onSync }: { onSync: (origin: PublicStoryOriginFilter) => void }) {
  const searchParams = useSearchParams();
  const rawOrigin = searchParams.get('origin');

  useEffect(() => {
    onSync(resolveStoryOriginFilter(rawOrigin));
  }, [rawOrigin, onSync]);

  return null;
}

function safeImageSrc(src?: string | null, fallback = '/favicon.svg'): string {
  const val = String(src || '').trim();
  if (!val) return fallback;
  if (/^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val)) {
    return val;
  }
  return fallback;
}

export interface StoryCatalogProps {
  initialStories?: StorySummaryWithLike[] | null;
  initialError?: string | null;
}

export function StoryCatalog({
  initialStories,
  initialError = null,
}: StoryCatalogProps = {}) {
  const router = useRouter();
  const hasInitialData = Array.isArray(initialStories);
  const { user } = useAuth();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const [hydrated, setHydrated] = useState(false);
  const [stories, setStories] = useState<StorySummaryWithLike[]>(hasInitialData ? initialStories : []);
  const [loading, setLoading] = useState(!hasInitialData && !initialError);
  const [error, setError] = useState<string | null>(hasInitialData ? null : initialError);
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [sort, setSort] = useState<'popular' | 'likes' | 'newest'>('popular');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [enterDir, setEnterDir] = useState<DiscoverEnterDirection>('none');
  const prevFiltersRef = useRef({ originFilter: 'all' as OriginFilter, search: '' });

  useEffect(() => {
    setHydrated(true);
  }, []);

  const handleSyncOrigin = useCallback((nextOrigin: PublicStoryOriginFilter) => {
    setOriginFilter((prev) => (prev === nextOrigin ? prev : nextOrigin));
  }, []);

  useEffect(() => {
    const dir = consumeDiscoverTransition('stories');
    if (dir !== 'none') setEnterDir(dir);
  }, []);

  const fetchStories = useCallback(async () => {
    const req = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getStories({
        origin: originFilter === 'wiki' || originFilter === 'original' ? originFilter : 'all',
        mine: originFilter === 'mine' ? true : undefined,
        q: search.trim() || undefined,
      });
      if (req !== requestId.current) return;
      setStories(Array.isArray(res?.stories) ? res.stories : []);
    } catch (err: unknown) {
      if (req !== requestId.current) return;
      setError(err instanceof Error ? err.message : 'Could not load story worlds.');
    } finally {
      if (req === requestId.current) setLoading(false);
    }
  }, [originFilter, search]);

  useEffect(() => {
    const prev = prevFiltersRef.current;
    const filtersChanged = prev.originFilter !== originFilter || prev.search !== search;
    prevFiltersRef.current = { originFilter, search };

    if (!filtersChanged && (hasInitialData || Boolean(initialError))) {
      return;
    }

    const delay = search.trim() ? 160 : 0;
    const timer = window.setTimeout(fetchStories, delay);
    return () => {
      window.clearTimeout(timer);
      requestId.current += 1;
    };
  }, [fetchStories, originFilter, search, hasInitialData, initialError]);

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

  const handleToggleLike = async (storyId: string) => {
    if (!user) {
      window.location.href = `/auth?mode=signin&return=${encodeURIComponent('/stories')}`;
      return;
    }
    try {
      const res = await api.toggleStoryLike(storyId);
      setStories((prev) =>
        prev.map((s) =>
          s.id === storyId
            ? {
                ...s,
                likes: Number(res?.likes ?? s.likes),
                isLiked: Boolean(res?.liked),
              }
            : s
        )
      );
    } catch {
      // Keep UI responsive
    }
  };

  const handleDeleteStory = async (story: StorySummaryWithLike) => {
    if (deletingId || !window.confirm(`Delete "${story.title}" permanently?`)) return;
    setDeletingId(story.id);
    try {
      await api.deleteStory(story.id);
      setStories((prev) => prev.filter((s) => s.id !== story.id));
    } catch {
      setError('Could not delete story. Please try again.');
    } finally {
      setDeletingId(null);
    }
  };

  const hasFilters = Boolean(search.trim() || originFilter !== 'all');

  const featured = !hasFilters && sort === 'popular' && !loading && !error
    ? stories.find(story => story.id === 'oshi-no-ko')
    : undefined;
  const gridStories = sortStoryCatalog(stories, sort);

  return (
    <div
      className="content-container atlas-workspace"
      data-discover-mode="stories"
      data-enter-dir={enterDir}
    >
      {hydrated && (
        <Suspense fallback={null}>
          <OriginParamSync onSync={handleSyncOrigin} />
        </Suspense>
      )}
      <DiscoverModeNav active="stories" />
      <header className="discover-topbar universe-searchbar">
        <div className="topbar-title-group">
          <span className="topbar-index">STORY WORLDS</span>
          <span className="topbar-heading">Stories</span>
        </div>

        <div className="search-controls" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div className="search-box">
            <i className="ph-light ph-magnifying-glass search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              id="storiesSearch"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search stories"
              placeholder="Search wiki universes, original worlds, cast..."
              autoComplete="off"
            />
            <kbd className="search-kbd">/</kbd>
          </div>

          <Link href="/stories/create?mode=wiki" className="btn-secondary btn-sm">
            <i className="ph-light ph-globe-hemisphere-west" aria-hidden="true" />
            <span>Import Wiki</span>
          </Link>
          <Link href="/stories/create?mode=original" className="btn-island btn-sm">
            <span>Create Story</span>
            <span className="btn-island-icon" aria-hidden="true">
              <i className="ph-light ph-plus" />
            </span>
          </Link>
        </div>
      </header>

      {featured && (
        <Link href={storyLobbyHref(featured.id)} className="story-feature">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="story-feature-cover" src={safeImageSrc(featured.coverImage)} alt="" />
          <div className="story-feature-copy">
            <span className="story-feature-kicker">
              <span className="story-feature-kicker-dot" aria-hidden="true" />
              Featured World · {featured.originType === 'wiki' ? 'Wiki Universe' : 'Original'}
            </span>
            <h2>{featured.title}</h2>
            <p>{featured.tagline}</p>
            <div className="story-feature-meta-row">
              <span className="story-feature-action">
                Enter story <span className="story-feature-action-arrow" aria-hidden="true">↗</span>
              </span>
              {Array.isArray(featured.cast) && featured.cast.length > 0 && (
                <span className="story-feature-cast-strip">
                  <span className="story-card-cast-stack" aria-hidden="true">
                    {featured.cast.slice(0, 4).map((member, idx) => (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        key={member.id || `featured_c_${idx}`}
                        className="story-card-cast-avatar"
                        src={safeImageSrc(member?.avatar, '/favicon.svg')}
                        alt=""
                      />
                    ))}
                  </span>
                  <span>
                    {(() => {
                      const arcCount = Number(featured.arcCount ?? (Array.isArray(featured.arcs) ? featured.arcs.length : 0));
                      const leadCount = Number(featured.castCount ?? featured.cast.length);
                      return `${arcCount} ${arcCount === 1 ? 'arc' : 'arcs'} · ${leadCount} ${leadCount === 1 ? 'playable lead' : 'playable leads'}`;
                    })()}
                  </span>
                </span>
              )}
            </div>
          </div>
        </Link>
      )}
      <section className="section-block" aria-labelledby="stories-heading">
        <div className="orbit-section-heading" style={{ marginBottom: '1rem' }}>
          <div>
            <h1 id="stories-heading" className="view-title" style={{ margin: '0 0 4px' }}>
              Interactive Ensemble Story Worlds
            </h1>
            <p className="view-subtitle" role="status" style={{ margin: 0 }}>
              {loading
                ? 'Loading story worlds...'
                : error
                  ? 'Story directory temporarily unavailable.'
                  : `${stories.length} ${stories.length === 1 ? 'world' : 'worlds'} · Rewrite wiki canon or architect an original ensemble.`}
            </p>
          </div>

          <div className="select-wrap">
            <i className="ph-light ph-funnel-simple select-icon" aria-hidden="true" />
            <select
              className="select-control"
              id="storiesSort"
              value={sort}
              onChange={(e) => setSort(e.target.value as 'popular' | 'likes' | 'newest')}
              aria-label="Sort stories"
            >
              <option value="popular">Most played</option>
              <option value="likes">Most loved</option>
              <option value="newest">Newest</option>
            </select>
          </div>
        </div>

        <div className="roster-filter-bar" style={{ marginBottom: '1.25rem' }}>
          <div className="category-pills" role="group" aria-label="Story Origin Filters">
            {STORY_ORIGIN_TABS.map((tab) => (
              <Link
                key={tab.id}
                href={tab.href}
                scroll={false}
                onClick={() => setOriginFilter(tab.id)}
                className={cn('category-pill', originFilter === tab.id && 'active')}
                aria-current={originFilter === tab.id ? 'page' : undefined}
              >
                {tab.label}
              </Link>
            ))}
            {user && (
              <button
                type="button"
                onClick={() => setOriginFilter('mine')}
                className={cn('category-pill', originFilter === 'mine' && 'active')}
                aria-pressed={originFilter === 'mine'}
              >
                My Worlds &amp; Drafts
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="bento-character-grid">
            {Array.from({ length: 6 }, (_, idx) => (
              <div className="bento-cell" key={idx}>
                <div className="double-bezel-shell card-shell skeleton-shell">
                  <div className="double-bezel-core cai-card">
                    <div className="cai-card-top">
                      <div className="cai-avatar-wrap skeleton-box skeleton-avatar-box" />
                      <div className="cai-card-info" style={{ flex: 1 }}>
                        <div className="skeleton-line skeleton-title-line" />
                        <div className="skeleton-line skeleton-meta-line" />
                        <div className="skeleton-line skeleton-desc-line" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="orbit-state" role="alert">
            <h3>Could not load story worlds</h3>
            <p>{error}</p>
            <button type="button" className="btn-island" onClick={fetchStories}>
              <span>Try again</span>
              <span className="btn-island-icon" aria-hidden="true">↗</span>
            </button>
          </div>
        ) : stories.length === 0 ? (
          <div className="orbit-state">
            <h3>{hasFilters ? 'No matching story worlds found.' : 'Be the first to author a Story World.'}</h3>
            <p>
              {hasFilters
                ? 'Clear your filters or launch a brand-new wiki or original universe.'
                : 'Paste a Fandom/Wikipedia URL to remix canon, or build a fresh ensemble world from scratch.'}
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              {hasFilters && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setSearch('');
                    setOriginFilter('all');
                    router.push('/stories', { scroll: false });
                  }}
                >
                  Clear filters
                </button>
              )}
              <Link href="/stories/create" className="btn-island">
                <span>Launch Story Studio</span>
                <span className="btn-island-icon" aria-hidden="true">↗</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="bento-character-grid">
            {gridStories.map((story) => {
              const isWiki = story.originType === 'wiki';
              const safeCover = safeImageSrc(story.coverImage, '/favicon.svg');
              const castList = Array.isArray(story.cast) ? story.cast : [];
              const castCount = Number.isFinite(Number(story.castCount))
                ? Number(story.castCount)
                : castList.length;
              const arcOrHookCount = isWiki
                ? Number(story.arcCount ?? (Array.isArray(story.arcs) ? story.arcs.length : 0))
                : Number(story.hookCount ?? (Array.isArray(story.startingHooks) ? story.startingHooks.length : 0));
              const unitLabel = isWiki
                ? arcOrHookCount === 1 ? 'arc' : 'arcs'
                : arcOrHookCount === 1 ? 'hook' : 'hooks';
              const canModify = Boolean(
                user && ((story.ownerUserId && story.ownerUserId === user.id) || user.role === 'admin')
              );
              const overrideCount = Number(
                story.canonOverridesCount ?? (Array.isArray(story.canonOverrides) ? story.canonOverrides.length : 0)
              );
              const visibleCast = castList.slice(0, 4);
              const overflowCount = Math.max(0, castCount - visibleCast.length);

              return (
                <div className="bento-cell" key={story.id}>
                  <div className="double-bezel-shell card-shell">
                    <div className="double-bezel-core cai-card">
                      <div className="cai-card-top">
                        <div className="story-card-cover-wrap">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            className="story-card-cover"
                            src={safeCover}
                            alt={story.title || 'Story cover'}
                            width={76}
                            height={96}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = '/favicon.svg';
                            }}
                          />
                        </div>
                        <div className="cai-card-info">
                          <div className="story-card-header-badges">
                            <span className={cn('story-card-origin-pill', isWiki ? 'is-wiki' : 'is-original')}>
                              {isWiki ? 'Wiki Universe' : 'Original'}
                            </span>
                            <span className="story-card-arc-badge">
                              {arcOrHookCount} {unitLabel} · {castCount} cast
                            </span>
                            {overrideCount > 0 && (
                              <span className="lobby-arc-override-tag">{overrideCount} AU edits</span>
                            )}
                          </div>
                          <h3 className="cai-card-name">
                            <Link href={storyLobbyHref(story.id)} style={{ color: 'inherit', textDecoration: 'none' }}>
                              {story.title || 'Untitled Story'}
                            </Link>
                          </h3>
                          <div className="cai-card-creator">
                            By {story.creator || '@community'}
                            {story.visibility === 'draft' ? ' · Draft' : ''}
                          </div>
                          <div className="cai-card-tagline">{story.tagline || ''}</div>
                        </div>
                      </div>

                      <div className="story-card-cast-row">
                        {visibleCast.length > 0 ? (
                          <div className="story-card-cast-stack" aria-label={`${castCount} cast members`}>
                            {visibleCast.map((member, idx) => {
                              const mName = member?.name || `Cast ${idx + 1}`;
                              const mSrc = safeImageSrc(
                                member?.avatar,
                                `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(mName)}`
                              );
                              return (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={member.id || `${story.id}_c_${idx}`}
                                  className="story-card-cast-avatar"
                                  src={mSrc}
                                  alt={mName}
                                  title={mName}
                                  loading="lazy"
                                  onError={(e) => {
                                    e.currentTarget.onerror = null;
                                    e.currentTarget.src = '/favicon.svg';
                                  }}
                                />
                              );
                            })}
                            {overflowCount > 0 && (
                              <span className="story-card-cast-overflow">+{overflowCount}</span>
                            )}
                          </div>
                        ) : (
                          <span className="mono-tag">{castCount} cast</span>
                        )}

                        <div className="cai-card-tags">
                          {(Array.isArray(story.genreTags) ? story.genreTags : []).slice(0, 3).map((tag) => (
                            <span className="tag-badge" key={tag}>
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="cai-card-footer">
                        <div className="cai-card-stats">
                          <LikeButton
                            itemName={story.title}
                            count={story.likes || 0}
                            isLiked={Boolean(story.isLiked)}
                            onClick={() => handleToggleLike(story.id)}
                          />
                          <span className="mono-tag">{formatCount(story.interactions || 0)} plays</span>
                        </div>

                        <div className="cai-card-actions story-card-actions">
                          {canModify && (
                            <>
                              <Link
                                href={`/stories/create?id=${encodeURIComponent(story.id)}`}
                                className="icon-btn"
                                title="Edit story"
                                aria-label={`Edit ${story.title}`}
                              >
                                <i className="ph-light ph-pencil-simple" />
                              </Link>
                              <button
                                type="button"
                                className="icon-btn story-delete-btn"
                                title="Delete story"
                                aria-label={`Delete ${story.title}`}
                                disabled={deletingId === story.id}
                                onClick={() => handleDeleteStory(story)}
                              >
                                <i className="ph-light ph-trash" />
                              </button>
                            </>
                          )}
                          <Link
                            href={storyLobbyHref(story.id)}
                            className="btn-secondary btn-sm"
                          >
                            <i className="ph-light ph-book-open-text" aria-hidden="true" />
                            <span>Enter Story</span>
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
