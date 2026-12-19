import React from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { StoriesRouterEntry } from '@/components/story/stories-router-entry';
import { storyLobbyHref } from '@/lib/routes';
import { fetchPublicStoriesServer } from '@/lib/server-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import { buildCollectionPageJsonLd, buildPageMetadata } from '@/lib/seo';

export const dynamic = 'force-dynamic';

const STORIES_DESCRIPTION =
  'Step into interactive fandom and original story worlds with multi-character AI roleplay and branching choices.';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Interactive Story Worlds',
    description: STORIES_DESCRIPTION,
    path: '/stories',
    noIndex: true,
  }),
  alternates: {
    canonical: '/stories',
  },
};

const storiesCollectionJsonLd = buildCollectionPageJsonLd({
  name: 'Interactive Story Worlds · My C.AI Universe',
  description: STORIES_DESCRIPTION,
  path: '/stories',
});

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
    <>
      <JsonLd data={storiesCollectionJsonLd} />
      <StoriesRouterEntry initialStories={items} initialError={error} />
    </>
  );
}
