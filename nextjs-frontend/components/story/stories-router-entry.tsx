'use client';

import React from 'react';
import { useSearchParams } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoryLobby } from '@/components/story/story-lobby';

export function StoriesRouterEntry() {
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();
  if (storyId) {
    return <StoryLobby storyId={decodeURIComponent(storyId)} />;
  }
  return <StoryCatalog />;
}
