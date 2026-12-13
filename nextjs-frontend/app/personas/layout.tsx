import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Roleplay Personas',
    description:
      'Create and customize your roleplay personas to define how AI characters know and interact with you.',
    path: '/personas',
    noIndex: true,
  }),
  title: 'Roleplay Personas',
  alternates: { canonical: '/personas' },
};

export default function PersonasLayout({ children }: { children: React.ReactNode }) {
  return children;
}
