'use client';

import React from 'react';
import { formatCount } from '@/lib/character-utils';
import { cn } from '@/lib/utils';

export interface LikeButtonProps {
  itemName: string;
  count: number;
  isLiked: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  title?: string;
  className?: string;
}

export function LikeButton({
  itemName,
  count,
  isLiked,
  onClick,
  disabled = false,
  title,
  className,
}: LikeButtonProps) {
  const formattedCount = formatCount(count);
  const actionLabel = isLiked ? 'Unlike' : 'Like';
  const countUnit = count === 1 ? 'like' : 'likes';

  return (
    <button
      type="button"
      className={cn('like-btn', isLiked && 'liked', className)}
      onClick={onClick}
      title={title}
      aria-pressed={isLiked}
      disabled={disabled}
    >
      <i className={isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart'} aria-hidden="true" />
      <span className="sr-only">{`${actionLabel} ${itemName}, `}</span>
      <span>{formattedCount}</span>
      <span className="sr-only">{` ${countUnit}`}</span>
    </button>
  );
}
