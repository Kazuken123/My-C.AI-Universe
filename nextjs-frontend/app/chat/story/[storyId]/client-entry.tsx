'use client';

import React from 'react';
import { useSearchParams } from 'next/navigation';
import { StoryChatView } from '@/components/story/story-chat-view';

export function DynamicStoryChatClient({ storyId }: { storyId: string }) {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('session') || null;
  return (
    <StoryChatView
      key={JSON.stringify([storyId, sessionId])}
      storyId={decodeURIComponent(storyId)}
      initialSessionId={sessionId}
    />
  );
}
