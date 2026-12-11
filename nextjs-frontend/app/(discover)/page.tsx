import React from 'react';
import { CharacterCatalog } from '@/components/characters/character-catalog';
import { fetchPublicCharactersServer } from '@/lib/server-catalog';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const { items, error } = await fetchPublicCharactersServer();
  return <CharacterCatalog initialCharacters={items} initialError={error} />;
}
