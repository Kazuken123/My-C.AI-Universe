import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryStudio } from '@/components/story/story-studio';
import { StoryStudioFrame } from '@/components/story/studio/story-studio-frame';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Create a Story World',
    description:
      'Build an interactive fandom or original story world with custom characters, settings, and branching story arcs.',
    path: '/stories/create',
  }),
  alternates: {
    canonical: '/stories/create',
  },
};

export default function CreateStoryPage() {
  return (
    <Suspense
      fallback={
        <StoryStudioFrame>
          <div className="double-bezel-shell">
            <div className="double-bezel-core studio-card">
              <p className="hint" role="status">Loading Story Studio...</p>
            </div>
          </div>
        </StoryStudioFrame>
      }
    >
      <StoryStudio />
    </Suspense>
  );
}
