'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import type { Character } from '@/types/character';
import { formatCount, resolveAvatarUrl } from '@/lib/character-utils';
import { api } from '@/lib/api';
import { characterChatHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { cn } from '@/lib/utils';

export interface CharacterCardProps {
  character: Character;
  spanClass?: string;
  onDelete?: (id: string) => void;
}

export function CharacterCard({
  character,
  spanClass = 'bento-cell',
}: CharacterCardProps) {
  const { user } = useAuth();
  const [likes, setLikes] = useState(character.likes || 0);
  const [isLiked, setIsLiked] = useState(Boolean(character.isLiked ?? character.is_liked));
  const [isLiking, setIsLiking] = useState(false);
  const [avatarSrc, setAvatarSrc] = useState(() =>
    resolveAvatarUrl(character.avatar, character.name)
  );

  const tags = Array.isArray(character.categories)
    ? character.categories
    : typeof character.categories === 'string'
    ? (character.categories as string).split(',').map((s) => s.trim()).filter(Boolean)
    : ['Roleplay'];

  const creatorLabel =
    character.creator && character.creator !== '@you'
      ? character.creator
      : '@community';

  const ownerId = character.ownerUserId ?? character.owner_user_id;
  const canModify = Boolean(
    user && ((ownerId && ownerId === user.id) || user.role === 'admin')
  );
  const chatHref = characterChatHref(character.id);

  const handleLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isLiking) return;

    setIsLiking(true);
    const prevLiked = isLiked;
    const prevCount = likes;

    setIsLiked(!prevLiked);
    setLikes(prevLiked ? Math.max(0, prevCount - 1) : prevCount + 1);

    try {
      const res = await api.toggleLike(character.id);
      setIsLiked(res.isLiked);
      setLikes(res.likes);
    } catch {
      setIsLiked(prevLiked);
      setLikes(prevCount);
    } finally {
      setIsLiking(false);
    }
  };

  return (
    <div className={spanClass}>
      <article
        className="double-bezel-shell card-shell"
        data-char-card={character.id}
      >
        <div className="double-bezel-core cai-card">
          <div className="cai-card-top">
            <div className="cai-avatar-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="cai-avatar"
                src={avatarSrc}
                alt={character.name}
                loading="lazy"
                decoding="async"
                onError={() => {
                  setAvatarSrc(
                    `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(character.name)}`
                  );
                }}
              />
            </div>
            <div className="cai-card-info">
              <h3 className="cai-card-name">
                <Link
                  href={chatHref}
                  style={{ color: 'inherit', textDecoration: 'none' }}
                >
                  {character.name}
                </Link>
              </h3>
              <div className="cai-card-creator">Authored by {creatorLabel}</div>
              <div className="cai-card-tagline">{character.tagline || ''}</div>
            </div>
          </div>

          <div className="cai-card-tags">
            {tags.slice(0, 3).map((t) => (
              <span key={t} className="tag-badge">
                {t}
              </span>
            ))}
          </div>

          <div className="cai-card-footer">
            <div className="cai-card-stats">
              <button
                className={cn('like-btn', isLiked && 'liked')}
                onClick={handleLike}
                type="button"
                title="Like character"
                aria-label={`${isLiked ? 'Unlike' : 'Like'} ${character.name}`}
                aria-pressed={isLiked}
                disabled={isLiking}
              >
                <i className={isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart'} aria-hidden="true" />
                <span>{formatCount(likes)}</span>
              </button>
              <span className="mono-tag">
                {formatCount(character.interactions || 0)} chats
              </span>
            </div>
            <div className="cai-card-actions">
              {canModify && (
                <Link
                  href={`/create?edit=${encodeURIComponent(character.id)}`}
                  className="icon-btn"
                  title="Edit character"
                  aria-label={`Edit ${character.name}`}
                >
                  <i className="ph-light ph-pencil-simple" aria-hidden="true" />
                </Link>
              )}
              <Link
                href={chatHref}
                className="btn-secondary btn-sm"
                aria-label={`Chat with ${character.name}`}
                title={`Chat with ${character.name}`}
              >
                <i className="ph-light ph-chat-circle-dots" aria-hidden="true" />
                <span>
                  Chat<span className="sr-only"> with {character.name}</span>
                </span>
              </Link>
            </div>
          </div>
        </div>
      </article>
    </div>
  );
}
