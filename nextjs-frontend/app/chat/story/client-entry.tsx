'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { StoryChatView } from '@/components/story/story-chat-view';

function StaticStoryChatEntry() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const storyId = (searchParams.get('id') || '').trim();
  const sessionId = searchParams.get('session') || null;

  useEffect(() => {
    if (!storyId) {
      router.replace('/stories');
    }
  }, [storyId, router]);

  if (!storyId) {
    return (
      <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
        <p className="hint" role="status">Entering story scene...</p>
      </div>
    );
  }

  return (
    <StoryChatView
      key={JSON.stringify([storyId, sessionId])}
      storyId={decodeURIComponent(storyId)}
      initialSessionId={sessionId}
    />
  );
}

export default function StaticStoryChatPage() {
  return (
    <Suspense
      fallback={
        <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
          <p className="hint" role="status">Entering story scene...</p>
        </div>
      }
    >
      <StaticStoryChatEntry />
    </Suspense>
  );
}
