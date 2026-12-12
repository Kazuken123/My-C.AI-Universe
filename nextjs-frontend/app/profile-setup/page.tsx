import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { ProfileSetupView } from '@/components/profile/profile-setup-view';

export const metadata: Metadata = {
  title: 'Profile & Persona Setup · My C.AI Universe',
  description: 'Set up your display name, username handle, and active roleplay persona.',
  alternates: { canonical: '/profile-setup' },
  robots: {
    index: false,
    follow: false,
  },
};

export default function ProfileSetupPage() {
  return (
    <Suspense fallback={<div className="w-full max-w-md mx-auto p-6 text-text-muted">Loading setup…</div>}>
      <ProfileSetupView />
    </Suspense>
  );
}
