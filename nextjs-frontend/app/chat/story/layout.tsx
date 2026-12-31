import type { Metadata } from 'next';
import { APP_TITLE_TEMPLATE } from '@/lib/page-title';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Interactive Story Scene',
    description:
      'Play through a real-time multi-character interactive story where your choices shape the unfolding scene.',
    path: '/chat/story',
  }),
  title: {
    default: 'Interactive Story Scene',
    template: APP_TITLE_TEMPLATE,
  },
  alternates: {
    canonical: '/chat/story',
  },
};

export default function StoryChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
