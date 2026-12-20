import React from 'react';
import type { Metadata } from 'next';
import StaticStoryChatClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Ensemble Story Scene',
  description:
    'Play through a real-time multi-character interactive story where your choices shape the unfolding scene.',
};

export default function StaticStoryChatPage() {
  return <StaticStoryChatClientPage />;
}
