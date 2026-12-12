import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Personas · My C.AI Universe',
  description: 'Create and manage your custom roleplay personas across My C.AI Universe.',
  alternates: { canonical: '/personas' },
  robots: {
    index: false,
    follow: false,
  },
};

export default function PersonasLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
