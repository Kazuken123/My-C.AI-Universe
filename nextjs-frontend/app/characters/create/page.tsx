import React from 'react';
import type { Metadata } from 'next';
import { CharacterStudio } from '@/components/characters/character-studio';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Create an AI Character',
    description:
      'Design custom AI characters with unique personalities, backstories, and opening greetings for interactive roleplay.',
    path: '/create',
  }),
  title: 'Create an AI Character',
  alternates: {
    canonical: '/create',
  },
};

export default function CreateCharacterPage() {
  return (
    <div className="content-container atlas-workspace space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-text-primary">
          Character Studio
        </h1>
        <p className="text-sm text-text-secondary mt-1">
          Create a character, shape their voice, and write your first scene.
        </p>
      </div>
      <CharacterStudio />
    </div>
  );
}
