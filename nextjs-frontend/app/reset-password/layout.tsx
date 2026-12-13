import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Reset Password',
    description: 'Reset your My C.AI Universe account password.',
    path: '/reset-password',
    noIndex: true,
  }),
  title: 'Reset Password',
  alternates: { canonical: '/reset-password' },
};

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
