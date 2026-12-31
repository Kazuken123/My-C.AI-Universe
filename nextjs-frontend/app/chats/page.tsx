import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { SavedChatsList } from '@/components/chat/saved-chats-list';
import { SavedChatsSkeleton } from '@/components/chat/saved-chats-skeleton';
import { SavedChatsFrame } from '@/components/chat/saved-chats-frame';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Saved Chats',
    description: 'Manage and resume your saved AI character conversations and story sessions.',
    path: '/chats',
    noIndex: true,
  }),
  title: 'Saved Chats',
  alternates: { canonical: '/chats' },
};

export default function ChatsPage() {
  return (
    <SavedChatsFrame>
      <Suspense fallback={<SavedChatsSkeleton />}>
        <SavedChatsList />
      </Suspense>
    </SavedChatsFrame>
  );
}
