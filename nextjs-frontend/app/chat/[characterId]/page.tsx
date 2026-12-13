import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { DynamicChatClient } from './client-entry';
import ChatLoading from './loading';
import { buildPageMetadata } from '@/lib/seo';

interface ChatPageProps {
  params: Promise<{
    characterId: string;
  }>;
}

export function generateStaticParams() {
  return [{ characterId: '_shell' }];
}

export async function generateMetadata({ params }: ChatPageProps): Promise<Metadata> {
  const { characterId: rawCharacterId } = await params;
  const characterId = decodeURIComponent(rawCharacterId);
  const canonical =
    characterId === '_shell' ? '/chat' : `/chat/${encodeURIComponent(characterId)}`;

  return {
    ...buildPageMetadata({
      title: 'AI Character Chat',
      description:
        'Enjoy real-time interactive roleplay chat with expressive AI characters in My C.AI Universe.',
      path: canonical,
      noIndex: true,
    }),
    alternates: {
      canonical,
    },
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
