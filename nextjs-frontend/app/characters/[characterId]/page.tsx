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

export function generateMetadata({ params }: CharacterProfilePageProps): Metadata {
  const characterId = decodeURIComponent(params.characterId);
  const canonical =
    characterId === '_shell' ? '/characters' : `/characters/${encodeURIComponent(characterId)}`;

  return {
    title: 'Character Profile · My C.AI Universe',
    description:
      'Explore character personality, opening greeting, lore background, and start an interactive roleplay conversation.',
    alternates: {
      canonical,
    },
  };
}

export default function CharacterProfilePage({ params }: CharacterProfilePageProps) {
  return <CharacterProfile characterId={decodeURIComponent(params.characterId)} />;
}
