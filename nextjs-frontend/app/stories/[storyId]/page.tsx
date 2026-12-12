import React from 'react';
import type { Metadata } from 'next';
import { StoryLobby } from '@/components/story/story-lobby';

interface StoryLobbyPageProps {
  params: Promise<{
    storyId: string;
  }>;
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export const metadata: Metadata = {
  title: 'Pre-Play Story Lobby · My C.AI Universe',
  description:
    'Configure starting canon arc, identity, canon strictness, opening scenario hook, and playthrough overrides before entering the ensemble story.',
};

export default async function StoryLobbyPage({ params }: StoryLobbyPageProps) {
  const { storyId } = await params;
  return <StoryLobby storyId={decodeURIComponent(storyId)} />;
}
