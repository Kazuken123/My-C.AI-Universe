import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { fetchPublicCharactersServer } from '@/lib/server-catalog';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Character Catalog · My C.AI Universe',
  description: 'Explore autonomous canon characters and personas in My C.AI Universe.',
  alternates: {
    canonical: '/',
  },
};

export default async function CharactersPage() {
  const { items, error } = await fetchPublicCharactersServer();
  return <CharacterCatalog initialCharacters={items} initialError={error} />;
}
