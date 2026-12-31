import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Sign In',
    description:
      'Sign in or create an account to save your AI character chats, story worlds, and custom personas.',
    path: '/auth',
    noIndex: true,
  }),
  title: 'Sign In',
  alternates: { canonical: '/auth' },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return children;
}
