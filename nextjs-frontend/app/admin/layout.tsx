import type { Metadata } from 'next';

export const metadata: Metadata = {
  description: 'Administrative security, user, character, and system controls for My C.AI Universe.',
  alternates: {
    canonical: '/admin',
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
