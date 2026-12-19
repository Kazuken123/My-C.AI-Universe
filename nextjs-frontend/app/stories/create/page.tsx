import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryStudio } from '@/components/story/story-studio';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Create a Story World',
    description:
      'Build an interactive fandom or original story world with custom characters, settings, and branching story arcs.',
    path: '/stories/create',
  }),
  title: 'Create a Story World',
  alternates: {
    canonical: '/stories/create',
  },
};

export default function CreateStoryPage() {
  return (
    <Suspense
      fallback={
        <div className="content-container story-studio-page atlas-workspace">
          <div className="double-bezel-shell">
            <div className="double-bezel-core studio-card">
              <p className="hint" role="status">Loading Story Studio...</p>
            </div>
          </div>
        </div>
      }
    >
      <StoryStudio />
    </Suspense>
  );
}
