import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { ProfileSetupView } from '@/components/profile/profile-setup-view';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Profile & Persona Setup',
    description: 'Set up your display name, username handle, and active roleplay persona.',
    path: '/profile-setup',
    noIndex: true,
  }),
  title: 'Profile & Persona Setup',
  alternates: { canonical: '/profile-setup' },
};

export default function ProfileSetupPage() {
  return (
    <Suspense fallback={<div className="w-full max-w-md mx-auto p-6 text-text-muted">Loading setup…</div>}>
      <ProfileSetupView />
    </Suspense>
  );
}
