import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Your Profile',
    description: 'Manage your My C.AI Universe account profile, portrait, and roleplay identity.',
    path: '/profile',
    noIndex: true,
  }),
  title: 'Your Profile',
  alternates: { canonical: '/profile' },
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return children;
}
