import type { Metadata } from 'next';

export const metadata: Metadata = {
  description: 'Real-time streaming roleplay chat with autonomous AI persona.',
  alternates: {
    canonical: '/chat',
  },
};

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
