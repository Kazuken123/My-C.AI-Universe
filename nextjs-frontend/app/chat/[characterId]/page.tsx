import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicChatClient } from './client-entry';
import ChatLoading from './loading';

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
    title: 'Roleplay Scene · My C.AI Universe',
    description: 'Real-time streaming roleplay chat with autonomous AI persona.',
    robots: { index: false, follow: false },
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
