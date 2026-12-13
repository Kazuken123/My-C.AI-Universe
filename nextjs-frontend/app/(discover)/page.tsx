import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { fetchPublicCharactersServer } from '@/lib/server-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  buildCollectionPageJsonLd,
  buildPageMetadata,
} from '@/lib/seo';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: DEFAULT_TITLE,
    useExactTitle: true,
    description: DEFAULT_DESCRIPTION,
    path: '/',
  }),
  alternates: {
    canonical: '/',
  },
};

const homeCollectionJsonLd = buildCollectionPageJsonLd({
  name: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: '/',
});

export default async function HomePage() {
  const { items, error } = await fetchPublicCharactersServer();
  return (
    <>
      <JsonLd data={homeCollectionJsonLd} />
      <CharacterCatalog initialCharacters={items} initialError={error} />
    </>
  );
}
