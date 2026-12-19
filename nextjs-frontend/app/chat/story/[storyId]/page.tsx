import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicStoryChatClient } from './client-entry';
import { buildPageMetadata } from '@/lib/seo';

interface StoryChatPageProps {
  params: Promise<{
    storyId: string;
  }>;
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export async function generateMetadata({ params }: StoryChatPageProps): Promise<Metadata> {
  const { storyId: rawStoryId } = await params;
  const storyId = decodeURIComponent(rawStoryId);
  const canonical =
    storyId === '_shell' ? '/chat/story' : `/chat/story/${encodeURIComponent(storyId)}`;

  return {
    ...buildPageMetadata({
      title: 'Interactive Story Scene',
      description:
        'Play through a real-time multi-character interactive story where your choices shape the unfolding scene.',
      path: canonical,
      noIndex: true,
    }),
    alternates: {
      canonical,
    },
  };
}

export default async function StoryChatPage({ params }: StoryChatPageProps) {
  const { storyId } = await params;
  return (
    <Suspense
      fallback={
        <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
          <p className="hint" role="status">Entering story scene...</p>
        </div>
      }
    >
      <DynamicStoryChatClient storyId={storyId} />
    </Suspense>
  );
}
