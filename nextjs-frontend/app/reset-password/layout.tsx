import type { Metadata } from 'next';

export const metadata: Metadata = {
  description: 'Request a password reset or choose a new password for your My C.AI Universe account.',
  alternates: { canonical: '/reset-password' },
  robots: {
    index: false,
    follow: false,
  },
};

export default function ResetPasswordLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
