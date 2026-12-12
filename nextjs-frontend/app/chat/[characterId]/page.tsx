import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicChatClient } from './client-entry';
import ChatLoading from './loading';

interface ChatPageProps {
  params: Promise<{
    characterId: string;
  }>;
}

export function generateStaticParams() {
  return [{ characterId: '_shell' }];
}

export function generateMetadata(): Metadata {
  return {
    title: 'Roleplay Scene · My C.AI Universe',
    description: 'Real-time streaming roleplay chat with autonomous AI persona.',
  };
}

export default async function ChatPage({ params }: ChatPageProps) {
  const { characterId } = await params;
  return (
    <Suspense fallback={<ChatLoading />}>
      <DynamicChatClient characterId={decodeURIComponent(characterId)} />
    </Suspense>
  );
}
