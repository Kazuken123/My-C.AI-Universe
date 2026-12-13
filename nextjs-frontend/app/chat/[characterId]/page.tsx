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

export function generateMetadata({ params }: ChatPageProps): Metadata {
  const characterId = decodeURIComponent(params.characterId);
  const canonical =
    characterId === '_shell' ? '/chat' : `/chat/${encodeURIComponent(characterId)}`;

  return {
    ...buildPageMetadata({
      title: 'Roleplay Scene',
      description:
        'Enjoy real-time interactive roleplay chat with expressive AI characters in My C.AI Universe.',
      path: canonical,
      noIndex: true,
    }),
    title: 'Roleplay Scene',
    alternates: {
      canonical,
    },
  };
}

export default function ChatPage({ params }: ChatPageProps) {
  return (
    <Suspense fallback={<ChatLoading />}>
      <DynamicChatClient characterId={decodeURIComponent(params.characterId)} />
    </Suspense>
  );
}
