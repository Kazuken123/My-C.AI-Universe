import React from 'react';
import type { Metadata } from 'next';
import StaticChatClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Roleplay Scene',
  description: 'Real-time streaming roleplay chat with autonomous AI persona.',
};

export default function StaticChatPage() {
  return <StaticChatClientPage />;
}
