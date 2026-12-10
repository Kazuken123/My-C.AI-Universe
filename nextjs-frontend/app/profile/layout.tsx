import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Profile · My C.AI Universe',
  description: 'Manage your My C.AI Universe account settings, handle, and roleplay profile.',
  alternates: {
    canonical: '/profile',
  },
};

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return children;
}
