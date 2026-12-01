import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryChatView } from '@/components/story/story-chat-view';

interface StoryChatPageProps {
  params: {
    storyId: string;
  };
  searchParams?: {
    session?: string;
  };
}

export const metadata: Metadata = {
  title: 'Ensemble Story Scene · My C.AI Universe',
  description:
    'Real-time multi-character interactive story powered by the Hybrid Two-Tier Story Director and live World State HUD.',
};

export default function StoryChatPage({ params, searchParams }: StoryChatPageProps) {
  return (
    <Suspense
      fallback={
        <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
          <p className="hint" role="status">Entering story scene...</p>
        </div>
      }
    >
      <StoryChatView
        key={JSON.stringify([params.storyId, searchParams?.session])}
        storyId={decodeURIComponent(params.storyId)}
        initialSessionId={searchParams?.session || null}
      />
    </Suspense>
  );
}
