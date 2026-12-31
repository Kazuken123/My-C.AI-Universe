import React from 'react';
import type { Metadata } from 'next';
import { StoriesRouterEntry } from '@/components/story/stories-router-entry';
import { JsonLd } from '@/components/seo/json-ld';
import { buildCollectionPageJsonLd, buildPageMetadata } from '@/lib/seo';
import { formatPageTitle } from '@/lib/page-title';

const STORIES_DESCRIPTION =
  'Step into interactive fandom and original story worlds with multi-character AI roleplay and branching choices.';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Interactive Story Worlds',
    description: STORIES_DESCRIPTION,
    path: '/stories',
    noIndex: true,
  }),
  title: 'Interactive Story Worlds',
  alternates: {
    canonical: '/stories',
  },
};

const storiesCollectionJsonLd = buildCollectionPageJsonLd({
  name: formatPageTitle('Interactive Story Worlds'),
  description: STORIES_DESCRIPTION,
  path: '/stories',
});

export default function StoriesPage() {
  return (
    <>
      <JsonLd data={storiesCollectionJsonLd} />
      <StoriesRouterEntry />
    </>
  );
}
