import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { AuthStage } from '@/components/auth/auth-stage';
import { ResetPasswordFlow } from '@/components/auth/reset-password-flow';

export const metadata: Metadata = {
  title: 'Reset Password',
  description: 'Reset your My C.AI Universe account password.',
};

export default function ResetPasswordPage() {
  return (
    <AuthStage reset>
      <Suspense fallback={<div className="auth-session-check" role="status">Loading recovery…</div>}>
        <ResetPasswordFlow />
      </Suspense>
    </AuthStage>
  );
}
