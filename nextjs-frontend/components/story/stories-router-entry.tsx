'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoryLobby } from '@/components/story/story-lobby';

import type { StorySummaryWithLike } from '@/types/story';

export interface StoriesRouterEntryProps {
  initialStories?: StorySummaryWithLike[] | null;
  initialError?: string | null;
}

function StoryIdParamSync({ onSync }: { onSync: (storyId: string) => void }) {
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();

  useEffect(() => {
    onSync(storyId);
  }, [storyId, onSync]);

  return null;
}

export function StoriesRouterEntry({
  initialStories,
  initialError,
}: StoriesRouterEntryProps = {}) {
  const [hydrated, setHydrated] = useState(false);
  const [storyId, setStoryId] = useState('');

  useEffect(() => {
    setHydrated(true);
  }, []);

  return (
    <>
      {hydrated && (
        <Suspense fallback={null}>
          <StoryIdParamSync onSync={setStoryId} />
        </Suspense>
      )}
      {storyId ? (
        <StoryLobby storyId={decodeURIComponent(storyId)} />
      ) : (
        <StoryCatalog initialStories={initialStories} initialError={initialError} />
      )}
    </>
  );
}
