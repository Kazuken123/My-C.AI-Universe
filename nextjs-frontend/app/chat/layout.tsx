import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'AI Character Chat',
    description:
      'Enjoy real-time interactive roleplay chat with expressive AI characters in My C.AI Universe.',
    path: '/chat',
  }),
  alternates: {
    canonical: '/chat',
  },
};

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
