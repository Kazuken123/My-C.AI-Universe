import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoriesRouterEntry } from '@/components/story/stories-router-entry';

export const metadata: Metadata = {
  title: 'Story Worlds · My C.AI Universe',
  description:
    'Explore Wiki Universes with custom canon overrides and Original Story worlds powered by an autonomous ensemble Story Director.',
  alternates: {
    canonical: '/stories',
  },
};

export default function StoriesPage() {
  return (
    <Suspense fallback={<StoryCatalog />}>
      <StoriesRouterEntry />
    </Suspense>
  );
}
