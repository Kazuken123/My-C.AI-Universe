import React from 'react';
import type { Metadata } from 'next';
import { CharacterStudio } from '@/components/characters/character-studio';

export const metadata: Metadata = {
  title: 'Character Studio · My C.AI Universe',
  description: 'Design and synthesize autonomous roleplay characters with relational SQL persistence.',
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
