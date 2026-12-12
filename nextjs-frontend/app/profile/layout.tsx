import type { Metadata } from 'next';

export const metadata: Metadata = {
  description: 'Manage your account portrait, display name, and roleplay identity.',
  alternates: { canonical: '/profile' },
  robots: {
    index: false,
    follow: false,
  },
};

export default function ProfileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
