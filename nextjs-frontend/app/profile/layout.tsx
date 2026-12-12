import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Your Profile · My C.AI Universe',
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
