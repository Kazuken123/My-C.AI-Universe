import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoriesRouterEntry } from '@/components/story/stories-router-entry';
import { storyLobbyHref } from '@/lib/routes';
import { fetchPublicStoriesServer } from '@/lib/server-catalog';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Story Worlds · My C.AI Universe',
  description:
    'Explore Wiki Universes with custom canon overrides and Original Story worlds powered by an autonomous ensemble Story Director.',
  alternates: {
    canonical: '/stories',
  },
};

interface StoriesPageProps {
  searchParams?: {
    id?: string | string[];
  };
}

export default async function StoriesPage({ searchParams }: StoriesPageProps) {
  const rawId = Array.isArray(searchParams?.id) ? searchParams?.id[0] : searchParams?.id;
  const storyId = typeof rawId === 'string' ? rawId.trim() : '';
  if (storyId) {
    redirect(storyLobbyHref(storyId, 'web'));
  }

  const { items, error } = await fetchPublicStoriesServer();
  return (
    <Suspense fallback={<StoryCatalog initialStories={items} initialError={error} />}>
      <StoriesRouterEntry initialStories={items} initialError={error} />
    </Suspense>
  );
}
