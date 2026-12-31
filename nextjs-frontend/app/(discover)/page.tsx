import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { JsonLd } from '@/components/seo/json-ld';
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  buildCollectionPageJsonLd,
  buildPageMetadata,
} from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: DEFAULT_TITLE,
    useExactTitle: true,
    description: DEFAULT_DESCRIPTION,
    path: '/',
  }),
  title: {
    absolute: DEFAULT_TITLE,
  },
  alternates: {
    canonical: '/',
  },
};

const homeCollectionJsonLd = buildCollectionPageJsonLd({
  name: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: '/',
});

export default function HomePage() {
  return (
    <>
      <JsonLd data={homeCollectionJsonLd} />
      <CharacterCatalog />
    </>
  );
}
