import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicStoryChatClient } from './client-entry';

interface StoryChatPageProps {
  params: {
    storyId: string;
  };
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export function generateMetadata({ params }: StoryChatPageProps): Metadata {
  const storyId = decodeURIComponent(params.storyId);
  const canonical =
    storyId === '_shell' ? '/chat/story' : `/chat/story/${encodeURIComponent(storyId)}`;

  return {
    title: 'Ensemble Story Scene · My C.AI Universe',
    description:
      'Real-time multi-character interactive story powered by the Hybrid Two-Tier Story Director and live World State HUD.',
    robots: { index: false, follow: false },
    alternates: {
      canonical,
    },
  };
}

export default function StoryChatPage({ params }: StoryChatPageProps) {
  return (
    <Suspense
      fallback={
        <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
          <p className="hint" role="status">Entering story scene...</p>
        </div>
      }
    >
      <DynamicStoryChatClient storyId={params.storyId} />
    </Suspense>
  );
}
