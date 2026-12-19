import type { Metadata } from 'next';
import { APP_TITLE_TEMPLATE } from '@/lib/page-title';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'AI Character Chat',
    description:
      'Enjoy real-time interactive roleplay chat with expressive AI characters in My C.AI Universe.',
    path: '/chat',
  }),
  title: {
    default: 'AI Character Chat',
    template: APP_TITLE_TEMPLATE,
  },
  alternates: {
    canonical: '/chat',
  },
};

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
