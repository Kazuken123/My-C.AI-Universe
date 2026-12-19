import React from 'react';
import type { Metadata } from 'next';
import AuthClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Sign In',
  description: 'Sign in or create an account to save roleplay sessions, personas, and stories.',
};

export default function AuthPage() {
  return <AuthClientPage />;
}
