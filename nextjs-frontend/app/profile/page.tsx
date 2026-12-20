import React from 'react';
import type { Metadata } from 'next';
import ProfileClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Profile',
  description: 'Manage your account profile, display name, and studio settings.',
};

export default function ProfilePage() {
  return <ProfileClientPage />;
}
