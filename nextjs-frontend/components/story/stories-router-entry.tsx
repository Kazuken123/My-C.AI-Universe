'use client';

import React from 'react';
import { useSearchParams } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoryLobby } from '@/components/story/story-lobby';

import type { StorySummaryWithLike } from '@/types/story';

export interface StoriesRouterEntryProps {
  initialStories?: StorySummaryWithLike[] | null;
  initialError?: string | null;
}

export function StoriesRouterEntry({
  initialStories,
  initialError,
}: StoriesRouterEntryProps = {}) {
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();
  if (storyId) {
    return <StoryLobby storyId={decodeURIComponent(storyId)} />;
  }
  return <StoryCatalog initialStories={initialStories} initialError={initialError} />;
}
