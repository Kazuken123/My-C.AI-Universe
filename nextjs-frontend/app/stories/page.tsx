import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { StoryCatalog } from '@/components/story/story-catalog';
import { StoriesRouterEntry } from '@/components/story/stories-router-entry';
import { JsonLd } from '@/components/seo/json-ld';
import { buildCollectionPageJsonLd, buildPageMetadata } from '@/lib/seo';

const STORIES_DESCRIPTION =
  'Step into interactive fandom and original story worlds with multi-character AI roleplay and branching choices.';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Interactive Story Worlds',
    description: STORIES_DESCRIPTION,
    path: '/stories',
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

export default function StoriesPage() {
  return (
    <>
      <JsonLd data={storiesCollectionJsonLd} />
      <Suspense fallback={<StoryCatalog />}>
        <StoriesRouterEntry />
      </Suspense>
    </>
  );
}
