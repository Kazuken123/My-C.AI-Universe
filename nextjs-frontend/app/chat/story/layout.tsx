import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Ensemble Story Scene · My C.AI Universe',
  description:
    'Real-time multi-character interactive story powered by the Hybrid Two-Tier Story Director and live World State HUD.',
  alternates: {
    canonical: '/chat/story',
  },
};

export default function StoryChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
