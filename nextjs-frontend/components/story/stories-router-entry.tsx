'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';

const StoryLobby = dynamic(
  () => import('@/components/story/story-lobby').then((mod) => mod.StoryLobby),
  { ssr: false }
);

export function StoriesRouterEntry() {
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();
  if (storyId) {
    return <StoryLobby storyId={decodeURIComponent(storyId)} />;
  }
  return <StoryCatalog />;
}
