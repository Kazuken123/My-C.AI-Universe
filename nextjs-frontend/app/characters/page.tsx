import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import { buildCollectionPageJsonLd, buildPageMetadata } from '@/lib/seo';
import { formatPageTitle } from '@/lib/page-title';

const CHARACTERS_DESCRIPTION =
  'Browse and chat with AI characters across anime, fantasy, sci-fi, and original worlds in My C.AI Universe.';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'AI Character Catalog',
    description: CHARACTERS_DESCRIPTION,
    path: '/',
  }),
  title: 'AI Character Catalog',
  alternates: {
    canonical: '/',
  },
};

const charactersCollectionJsonLd = buildCollectionPageJsonLd({
  name: formatPageTitle('AI Character Catalog'),
  description: CHARACTERS_DESCRIPTION,
  path: '/',
});

export default function CharactersPage() {
  return (
    <>
      <JsonLd data={charactersCollectionJsonLd} />
      <CharacterCatalog />
    </>
  );
}
