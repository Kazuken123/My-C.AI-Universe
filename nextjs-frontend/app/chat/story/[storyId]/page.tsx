import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicStoryChatClient } from './client-entry';

interface StoryChatPageProps {
  params: Promise<{
    storyId: string;
  }>;
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export const metadata: Metadata = {
  title: 'Ensemble Story Scene · My C.AI Universe',
  description:
    'Real-time multi-character interactive story powered by the Hybrid Two-Tier Story Director and live World State HUD.',
};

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
