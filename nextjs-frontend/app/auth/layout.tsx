import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Sign In · My C.AI Universe',
  description: 'Sign in or create an account to save characters, personas, and roleplay histories.',
  alternates: {
    canonical: '/auth',
  },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return children;
}
