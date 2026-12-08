'use client';

import React from 'react';
import { useSearchParams } from 'next/navigation';
import { ChatView } from '@/components/chat/chat-view';

export function DynamicChatClient({ characterId }: { characterId: string }) {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('session') || undefined;
  return (
    <ChatView
      key={JSON.stringify([characterId, sessionId])}
      characterId={characterId}
      initialSessionId={sessionId}
    />
  );
}
