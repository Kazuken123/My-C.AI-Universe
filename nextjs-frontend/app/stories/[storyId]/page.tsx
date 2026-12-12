import React from 'react';
import type { Metadata } from 'next';
import { StoryLobby } from '@/components/story/story-lobby';

interface StoryLobbyPageProps {
  params: {
    storyId: string;
  };
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export function generateMetadata({ params }: StoryLobbyPageProps): Metadata {
  const storyId = decodeURIComponent(params.storyId);
  const canonical =
    storyId === '_shell' ? '/stories' : `/stories/${encodeURIComponent(storyId)}`;

  return {
    title: 'Pre-Play Story Lobby · My C.AI Universe',
    description:
      'Configure starting canon arc, identity, canon strictness, opening scenario hook, and playthrough overrides before entering the ensemble story.',
    robots: { index: false, follow: false },
    alternates: {
      canonical,
    },
  };
}

export default function StoryLobbyPage({ params }: StoryLobbyPageProps) {
  return <StoryLobby storyId={decodeURIComponent(params.storyId)} />;
}
