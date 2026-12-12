import React from 'react';
import type { Metadata } from 'next';
import { CharacterCatalog } from '@/components/characters/character-catalog';

export const metadata: Metadata = {
  title: 'Discover Characters',
  description:
    'Discover interactive AI characters and roleplay worlds in My C.AI Universe.',
  alternates: {
    canonical: '/',
  },
};

export default function HomePage() {
  return <CharacterCatalog />;
}
