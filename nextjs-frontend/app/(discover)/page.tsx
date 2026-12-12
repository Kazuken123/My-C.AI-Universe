import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { fetchPublicCharactersServer } from '@/lib/server-catalog';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
  },
};

export default async function HomePage() {
  const { items, error } = await fetchPublicCharactersServer();
  return <CharacterCatalog initialCharacters={items} initialError={error} />;
}
