import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Interactive Story Scene',
    description:
      'Play through a real-time multi-character interactive story where your choices shape the unfolding scene.',
    path: '/chat/story',
  }),
  alternates: {
    canonical: '/chat/story',
  },
};

export default function StoryChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
