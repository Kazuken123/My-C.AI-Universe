import React from 'react';
import type { Metadata } from 'next';
import { CharacterProfile } from '@/components/characters/character-profile';

interface CharacterProfilePageProps {
  params: {
    characterId: string;
  };
}

export function generateStaticParams() {
  return [{ characterId: '_shell' }];
}

export const metadata: Metadata = {
  title: 'Character Profile · My C.AI Universe',
  description:
    'Explore character personality, opening greeting, lore background, and start an interactive roleplay conversation.',
};

export default function CharacterProfilePage({ params }: CharacterProfilePageProps) {
  return <CharacterProfile characterId={decodeURIComponent(params.characterId)} />;
}
