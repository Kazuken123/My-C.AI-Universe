import React from 'react';
import type { Metadata } from 'next';
import StaticStoryChatClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Ensemble Story Scene',
  description:
    'Real-time multi-character interactive story powered by the Hybrid Two-Tier Story Director and live World State HUD.',
};

export default function StaticStoryChatPage() {
  return <StaticStoryChatClientPage />;
}
