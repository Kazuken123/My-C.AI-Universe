import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Personas · My C.AI Universe',
  description: 'Create and manage your active roleplay personas across characters and stories.',
  alternates: {
    canonical: '/personas',
  },
};

export default function PersonasLayout({ children }: { children: React.ReactNode }) {
  return children;
}
