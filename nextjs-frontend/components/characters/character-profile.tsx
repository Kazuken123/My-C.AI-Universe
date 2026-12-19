'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import type { Character } from '@/types/character';
import { api } from '@/lib/api';
import { formatCount, resolveAvatarUrl } from '@/lib/character-utils';
import { characterChatHref, characterProfileHref } from '@/lib/routes';
import { cn } from '@/lib/utils';

function extractCharacterIdFromLocation(): string {
  if (typeof window === 'undefined') return '';
  const match = window.location.pathname.match(/^\/characters\/([^/]+)\/?$/);
  if (match && match[1]) {
    try {
      const decoded = decodeURIComponent(match[1]).trim();
      if (decoded && decoded !== '_shell' && decoded !== 'create') {
        return decoded;
      }
    } catch {
      // ignore malformed URI sequence
    }
  }
  const queryId = new URLSearchParams(window.location.search).get('id')?.trim();
  return queryId && queryId !== '_shell' ? queryId : '';
}

function normalizeCategories(categories: Character['categories'] | string | undefined): string[] {
  if (Array.isArray(categories) && categories.length > 0) {
    return categories.map((c) => String(c || '').trim()).filter(Boolean);
  }
  if (typeof categories === 'string' && categories.trim()) {
    return categories.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return ['Roleplay'];
}

function splitParagraphs(text?: string | null): string[] {
  if (!text) return [];
  return String(text)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function CharacterProfile({ characterId }: { characterId: string }) {
  const initialId = characterId && characterId !== '_shell' ? characterId : '';
  const [resolvedId, setResolvedId] = useState<string>(initialId);
  const [character, setCharacter] = useState<Character | null>(null);
  const [relatedCharacters, setRelatedCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [likes, setLikes] = useState<number>(0);
  const [isLiked, setIsLiked] = useState<boolean>(false);
  const [isLiking, setIsLiking] = useState<boolean>(false);
  const [avatarSrc, setAvatarSrc] = useState<string>('');
  const [relatedFallbackMap, setRelatedFallbackMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (characterId && characterId !== '_shell') {
      setResolvedId(characterId);
      return;
    }
    const fromLocation = extractCharacterIdFromLocation();
    if (fromLocation) {
      setResolvedId(fromLocation);
    } else {
      setLoading(false);
      setError('Character not found.');
    }
  }, [characterId]);

  const loadCharacter = useCallback(async (targetId: string) => {
    if (!targetId) return;
    setLoading(true);
    setError(null);
    try {
      const [charData, allChars] = await Promise.all([
        api.getCharacter(targetId),
        api.getCharacters({ sort: 'popular' }).catch(() => [] as Character[]),
      ]);
      if (!charData?.id) {
        throw new Error('Character not found.');
      }
      setCharacter(charData);
      setLikes(Number(charData.likes) || 0);
      setIsLiked(Boolean(charData.isLiked ?? charData.is_liked));
      setAvatarSrc(resolveAvatarUrl(charData.avatar, charData.name));

      if (typeof document !== 'undefined') {
        document.title = `${charData.name} — My C.AI Universe`;
      }

      const others = (Array.isArray(allChars) ? allChars : []).filter((c) => c.id !== charData.id);
      const charCats = new Set(normalizeCategories(charData.categories).map((c) => c.toLowerCase()));
      others.sort((a, b) => {
        const aOverlap = normalizeCategories(a.categories).filter((c) => charCats.has(c.toLowerCase())).length;
        const bOverlap = normalizeCategories(b.categories).filter((c) => charCats.has(c.toLowerCase())).length;
        if (bOverlap !== aOverlap) return bOverlap - aOverlap;
        return (Number(b.interactions) || 0) - (Number(a.interactions) || 0);
      });
      setRelatedCharacters(others.slice(0, 3));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Character not found.');
      setCharacter(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (resolvedId) {
      loadCharacter(resolvedId);
    }
  }, [resolvedId, loadCharacter]);

  const handleToggleLike = async () => {
    if (!character || isLiking) return;
    setIsLiking(true);
    const prevLiked = isLiked;
    const prevCount = likes;
    setIsLiked(!prevLiked);
    setLikes(prevLiked ? Math.max(0, prevCount - 1) : prevCount + 1);
    try {
      const res = await api.toggleLike(character.id);
      setIsLiked(Boolean(res.isLiked));
      setLikes(Number(res.likes) || 0);
    } catch {
      setIsLiked(prevLiked);
      setLikes(prevCount);
    } finally {
      setIsLiking(false);
    }
  };

  if (loading) {
    return (
      <div className="content-container max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <Link
            href="/characters"
            className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
          >
            <i className="ph-light ph-arrow-left" aria-hidden="true" />
            <span>Back to Character Catalog</span>
          </Link>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start animate-pulse" aria-busy="true">
          <div className="lg:col-span-4 flex flex-col gap-5">
            <div className="aspect-square w-full rounded-xl bg-white/5 border border-white/10" />
            <div className="h-10 rounded-lg bg-white/5" />
            <div className="h-11 rounded-lg bg-white/5" />
          </div>
          <div className="lg:col-span-8 flex flex-col gap-6">
            <div className="h-12 w-2/3 rounded-lg bg-white/5" />
            <div className="h-6 w-1/3 rounded-lg bg-white/5" />
            <div className="h-32 w-full rounded-xl bg-white/5" />
            <div className="h-44 w-full rounded-xl bg-white/5" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !character) {
    return (
      <div className="content-container max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="mb-8">
          <Link
            href="/characters"
            className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
          >
            <i className="ph-light ph-arrow-left" aria-hidden="true" />
            <span>Back to Character Catalog</span>
          </Link>
        </div>
        <div className="rounded-xl border border-white/10 bg-[var(--bg-core)] p-8 text-center">
          <h1 className="text-2xl font-semibold text-[var(--text-primary)] mb-2">
            Character not found
          </h1>
          <p className="text-[var(--text-secondary)] mb-6">
            {error || 'This character profile could not be found or is no longer available.'}
          </p>
          <Link href="/characters" className="btn-primary inline-flex items-center gap-2">
            <i className="ph-light ph-compass" aria-hidden="true" />
            <span>Explore Character Catalog</span>
          </Link>
        </div>
      </div>
    );
  }

  const categories = normalizeCategories(character.categories);
  const creatorLabel =
    character.creator && character.creator !== '@you' ? character.creator : '@community';
  const personalityParagraphs = splitParagraphs(character.personality);
  const backgroundParagraphs = splitParagraphs(character.background);
  const speakingStyle = character.speaking_style || character.speakingStyle || '';

  return (
    <div className="content-container max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-8">
        <Link
          href="/characters"
          className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
        >
          <i className="ph-light ph-arrow-left text-base" aria-hidden="true" />
          <span>Back to Character Catalog</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        <aside className="lg:col-span-4 flex flex-col gap-6 lg:sticky lg:top-8">
          <div className="aspect-square w-full overflow-hidden rounded-xl border border-white/10 bg-[var(--bg-core)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={avatarSrc || resolveAvatarUrl(character.avatar, character.name)}
              alt={`${character.name} portrait`}
              className="w-full h-full object-cover"
              onError={() => {
                setAvatarSrc(
                  `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(character.name)}`
                );
              }}
            />
          </div>

          <div className="flex flex-wrap gap-2" aria-label="Character categories">
            {categories.map((cat) => (
              <span
                key={cat}
                className="tag-badge px-3 py-1 rounded-lg bg-[var(--bg-core-elevated)] border border-white/10 text-xs font-mono text-[var(--text-secondary)]"
              >
                {cat}
              </span>
            ))}
          </div>

          <div className="flex items-center justify-between py-3 border-y border-white/10">
            <div className="flex items-center gap-2 text-xs font-mono text-[var(--text-secondary)]">
              <i className="ph-light ph-chat-circle text-base text-[var(--text-muted)]" aria-hidden="true" />
              <span>{formatCount(character.interactions || 0)} chats</span>
            </div>
            <button
              type="button"
              onClick={handleToggleLike}
              disabled={isLiking}
              aria-pressed={isLiked}
              aria-label={`${isLiked ? 'Unlike' : 'Like'} ${character.name}`}
              className={cn(
                'inline-flex items-center gap-2 text-xs font-mono transition-colors',
                isLiked
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--accent)]'
              )}
            >
              <i
                className={cn('text-base', isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart')}
                aria-hidden="true"
              />
              <span>{formatCount(likes)} likes</span>
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <Link
              href={characterChatHref(character.id)}
              className="w-full py-3 px-5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--text-on-accent)] font-semibold flex items-center justify-center gap-2 transition-colors no-underline shadow-sm"
              data-testid="open-chat-cta"
            >
              <i className="ph-fill ph-chat-circle-dots text-lg" aria-hidden="true" />
              <span>Open chat</span>
            </Link>
            <Link
              href={`/create?id=${encodeURIComponent(character.id)}`}
              className="btn-secondary w-full py-3 px-5 rounded-lg font-medium flex items-center justify-center gap-2 no-underline"
            >
              <i className="ph-light ph-pencil-simple text-base" aria-hidden="true" />
              <span>Edit character</span>
            </Link>
          </div>
        </aside>

        <section className="lg:col-span-8 flex flex-col gap-10">
          <div className="flex flex-col gap-3">
            <h1 className="text-4xl sm:text-5xl font-medium tracking-tight text-[var(--text-primary)] leading-tight">
              {character.name}
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Authored by{' '}
              <span className="font-mono text-xs text-[var(--accent)]">{creatorLabel}</span>
            </p>
            {character.tagline && (
              <p className="text-lg text-[var(--text-secondary)] mt-1 max-w-2xl leading-relaxed">
                {character.tagline}
              </p>
            )}
          </div>

          {character.greeting && (
            <div className="rounded-xl border border-white/10 bg-[var(--bg-core)] p-6 flex flex-col gap-3">
              <h2 className="text-xl font-medium text-[var(--text-primary)]">
                Opening greeting
              </h2>
              <blockquote className="text-base text-[var(--text-primary)]/90 italic border-l-2 border-[var(--accent)]/60 pl-4 py-1 leading-relaxed whitespace-pre-line">
                {character.greeting}
              </blockquote>
            </div>
          )}

          {(personalityParagraphs.length > 0 || backgroundParagraphs.length > 0 || speakingStyle) && (
            <div className="flex flex-col gap-4 max-w-2xl">
              <h2 className="text-2xl font-medium text-[var(--text-primary)]">
                Personality and background
              </h2>
              {personalityParagraphs.map((para, idx) => (
                <p
                  key={`personality-${idx}`}
                  className="text-base text-[var(--text-secondary)] leading-relaxed"
                >
                  {para}
                </p>
              ))}
              {backgroundParagraphs.map((para, idx) => (
                <p
                  key={`background-${idx}`}
                  className="text-base text-[var(--text-secondary)] leading-relaxed"
                >
                  {para}
                </p>
              ))}
              {speakingStyle && (
                <div className="mt-2 pt-4 border-t border-white/10">
                  <h3 className="text-sm font-mono uppercase tracking-wider text-[var(--text-muted)] mb-2">
                    Speaking style
                  </h3>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    {speakingStyle}
                  </p>
                </div>
              )}
            </div>
          )}

          {relatedCharacters.length > 0 && (
            <div className="pt-6 border-t border-white/10 flex flex-col gap-5">
              <h2 className="text-xl font-medium text-[var(--text-primary)]">
                Related characters
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {relatedCharacters.map((rel) => {
                  const relSrc =
                    relatedFallbackMap[rel.id] || resolveAvatarUrl(rel.avatar, rel.name);
                  return (
                    <Link
                      key={rel.id}
                      href={characterProfileHref(rel.id)}
                      className="group rounded-xl border border-white/10 hover:border-[var(--accent)]/50 bg-[var(--bg-core)] p-4 flex flex-col gap-3 transition-colors no-underline"
                    >
                      <div className="flex items-center gap-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={relSrc}
                          alt={rel.name}
                          className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
                          loading="lazy"
                          onError={() => {
                            setRelatedFallbackMap((prev) => ({
                              ...prev,
                              [rel.id]: `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(rel.name)}`,
                            }));
                          }}
                        />
                        <span className="text-base font-medium text-[var(--text-primary)] underline decoration-white/25 group-hover:decoration-[var(--accent)] group-hover:text-[var(--accent)] transition-colors">
                          {rel.name}
                        </span>
                      </div>
                      {rel.tagline && (
                        <p className="text-sm text-[var(--text-secondary)] line-clamp-2 leading-snug">
                          {rel.tagline}
                        </p>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
