import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Roleplay Scene · My C.AI Universe',
  description: 'Real-time streaming roleplay chat with autonomous AI persona.',
  alternates: {
    canonical: '/chat',
  },
};

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
