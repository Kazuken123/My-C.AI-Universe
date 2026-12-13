import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { fetchPublicCharactersServer } from '@/lib/server-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import { buildCollectionPageJsonLd, buildPageMetadata } from '@/lib/seo';

export const dynamic = 'force-dynamic';

const CHARACTERS_DESCRIPTION =
  'Browse and chat with AI characters across anime, fantasy, sci-fi, and original worlds in My C.AI Universe.';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'AI Character Catalog',
    description: CHARACTERS_DESCRIPTION,
    path: '/',
  }),
  alternates: {
    canonical: '/',
  },
};

const charactersCollectionJsonLd = buildCollectionPageJsonLd({
  name: 'AI Character Catalog · My C.AI Universe',
  description: CHARACTERS_DESCRIPTION,
  path: '/',
});

export default async function CharactersPage() {
  const { items, error } = await fetchPublicCharactersServer();
  return (
    <>
      <JsonLd data={charactersCollectionJsonLd} />
      <CharacterCatalog initialCharacters={items} initialError={error} />
    </>
  );
}
