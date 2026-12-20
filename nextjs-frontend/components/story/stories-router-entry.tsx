'use client';

import React, { Suspense, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';

const StoryLobby = dynamic(
  () => import('@/components/story/story-lobby').then((mod) => mod.StoryLobby),
  { ssr: false }
);

function StoryIdParamSync({ onSync }: { onSync: (storyId: string) => void }) {
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();

  useEffect(() => {
    onSync(storyId);
  }, [storyId, onSync]);

  return null;
}

export function StoriesRouterEntry() {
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
      {storyId ? <StoryLobby storyId={decodeURIComponent(storyId)} /> : <StoryCatalog />}
    </>
  );
}
