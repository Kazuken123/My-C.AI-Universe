import React from 'react';
import type { Metadata } from 'next';
import { StoryLobby } from '@/components/story/story-lobby';
import { buildPageMetadata } from '@/lib/seo';

interface StoryLobbyPageProps {
  params: {
    storyId: string;
  };
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export const metadata: Metadata = buildPageMetadata({
  title: 'Story Lobby',
  description:
    'Choose your role, starting chapter, and story settings before stepping into an interactive AI story world.',
  path: '/stories',
});

export default function StoryLobbyPage({ params }: StoryLobbyPageProps) {
  return <StoryLobby storyId={decodeURIComponent(params.storyId)} />;
}
