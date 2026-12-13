import { Suspense } from 'react';
import '@/app/auth.css';
import { AuthStage } from '@/components/auth/auth-stage';
import { ResetPasswordFlow } from '@/components/auth/reset-password-flow';

export default function ResetPasswordPage() {
  return (
    <AuthStage reset>
      <Suspense fallback={<div className="auth-session-check" role="status">Loading recovery…</div>}>
        <ResetPasswordFlow />
      </Suspense>
    </AuthStage>
  );
}
