import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicChatClient } from './client-entry';
import ChatLoading from './loading';
import { buildPageMetadata } from '@/lib/seo';

interface ChatPageProps {
  params: {
    characterId: string;
  };
}

export function generateStaticParams() {
  return [{ characterId: '_shell' }];
}

export function generateMetadata(): Metadata {
  return buildPageMetadata({
    title: 'AI Character Chat',
    description:
      'Enjoy real-time interactive roleplay chat with expressive AI characters in My C.AI Universe.',
    path: '/chat',
  });
}

export default function ChatPage({ params }: ChatPageProps) {
  return (
    <Suspense fallback={<ChatLoading />}>
      <DynamicChatClient characterId={decodeURIComponent(params.characterId)} />
    </Suspense>
  );
}
