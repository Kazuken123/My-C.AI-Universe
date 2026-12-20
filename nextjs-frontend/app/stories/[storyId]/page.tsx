import React from 'react';
import type { Metadata } from 'next';
import { StoryLobby } from '@/components/story/story-lobby';
import { buildPageMetadata } from '@/lib/seo';

interface StoryLobbyPageProps {
  params: Promise<{
    storyId: string;
  }>;
}

export function generateStaticParams() {
  return [{ storyId: '_shell' }];
}

export async function generateMetadata({ params }: StoryLobbyPageProps): Promise<Metadata> {
  const { storyId: rawStoryId } = await params;
  const storyId = decodeURIComponent(rawStoryId);
  const canonical =
    storyId === '_shell' ? '/stories' : `/stories/${encodeURIComponent(storyId)}`;

  return {
    ...buildPageMetadata({
      title: 'Story Lobby',
      description:
        'Choose your role, starting chapter, and story settings before stepping into an interactive AI story world.',
      path: canonical,
      noIndex: true,
    }),
    alternates: {
      canonical,
    },
  };
}

export default async function StoryLobbyPage({ params }: StoryLobbyPageProps) {
  const { storyId } = await params;
  return <StoryLobby storyId={decodeURIComponent(storyId)} />;
}
