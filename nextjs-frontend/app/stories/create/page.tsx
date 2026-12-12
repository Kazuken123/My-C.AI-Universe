import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryStudio } from '@/components/story/story-studio';

export const metadata: Metadata = {
  title: 'Story Studio · My C.AI Universe',
  description:
    'Import a fandom/Wikipedia universe and alter canon events freely, or architect an original ensemble story world step by step.',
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
