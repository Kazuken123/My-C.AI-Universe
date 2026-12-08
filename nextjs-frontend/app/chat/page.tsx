'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChatView } from '@/components/chat/chat-view';
import ChatLoading from '@/app/chat/[characterId]/loading';

function StaticChatEntry() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const characterId = (searchParams.get('id') || '').trim();
  const sessionId = searchParams.get('session') || undefined;

  useEffect(() => {
    if (!characterId) {
      router.replace('/');
    }
  }, [characterId, router]);

  if (!characterId) {
    return <ChatLoading />;
  }

  return (
    <ChatView
      key={JSON.stringify([characterId, sessionId])}
      characterId={characterId}
      initialSessionId={sessionId}
    />
  );
}

export default function StaticChatPage() {
  return (
    <Suspense fallback={<ChatLoading />}>
      <StaticChatEntry />
    </Suspense>
  );
}
