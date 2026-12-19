import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Admin Console',
    description: 'Administrative controls and workspace management for My C.AI Universe.',
    path: '/admin',
    noIndex: true,
  }),
  title: 'Admin Console',
  alternates: {
    canonical: '/admin',
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
