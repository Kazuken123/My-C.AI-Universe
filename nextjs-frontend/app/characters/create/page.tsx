import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { CharacterStudio } from '@/components/characters/character-studio';
import StudioLoading from './loading';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Create an AI Character',
    description:
      'Design custom AI characters with unique personalities, backstories, and opening greetings for interactive roleplay.',
    path: '/create',
  }),
  alternates: {
    canonical: '/create',
  },
};


export default function CreateCharacterPage() {
  return (
    <Suspense fallback={<StudioLoading />}>
      <CharacterStudio />
    </Suspense>
  );
}
