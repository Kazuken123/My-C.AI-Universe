import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Settings',
    description: 'Configure display resolution scaling, chat reading styles, Story & AI defaults, audio playback, and account identity.',
    path: '/settings',
    noIndex: true,
  }),
  title: 'Settings',
  alternates: { canonical: '/settings' },
};

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
