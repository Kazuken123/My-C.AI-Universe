import React from 'react';
import type { Metadata } from 'next';
import ResetPasswordClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Reset Password',
  description: 'Reset your My C.AI Universe account password.',
};

export default function ResetPasswordPage() {
  return <ResetPasswordClientPage />;
}
