import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Reset Password · My C.AI Universe',
  description: 'Reset your My C.AI Universe account password securely.',
  alternates: {
    canonical: '/reset-password',
  },
};

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
