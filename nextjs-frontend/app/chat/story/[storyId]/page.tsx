import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicStoryChatClient } from './client-entry';
import { buildPageMetadata } from '@/lib/seo';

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
    ...buildPageMetadata({
      title: 'Ensemble Story Scene',
      description:
        'Play through a real-time multi-character interactive story where your choices shape the unfolding scene.',
      path: canonical,
      noIndex: true,
    }),
    title: 'Ensemble Story Scene',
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
