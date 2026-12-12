import type { Metadata } from 'next';

export const metadata: Metadata = {
  description: 'Sign in or create an account to access your My C.AI Universe profile, personas, and saved chats.',
  alternates: { canonical: '/auth' },
  robots: {
    index: false,
    follow: false,
  },
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
