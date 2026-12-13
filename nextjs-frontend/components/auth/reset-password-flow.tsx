'use client';

import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { PasswordInput } from './password-input';
import { StatusBanner } from '@/components/ui/status-banner';
import { getFieldA11yProps, getFormErrorId } from '@/lib/form-a11y';
import { ApiError } from '@/types/api';
import {
  Send,
  ArrowRight,
  AlertCircle,
  KeyRound,
  Loader2,
  Mail,
} from 'lucide-react';

export type ResetStep = 'request' | 'reset' | 'success';

type ResetErrorField = 'email' | 'code' | 'email-code' | 'newPassword' | 'confirmPassword';

const RESET_ERROR_ID = getFormErrorId('reset-password-flow');

export function ResetPasswordFlow() {
  const searchParams = useSearchParams();

  const paramEmail = searchParams.get('email') || '';
  const paramCode = searchParams.get('code') || '';

  // Determine initial step based on query parameters (deep-link support)
  const [step, setStep] = useState<ResetStep>(() => {
    if (paramEmail && paramCode) return 'reset';
    return 'request';
  });

  const [email, setEmail] = useState(paramEmail);
  const [code, setCode] = useState(paramCode);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<ResetErrorField | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [devPreviewCode, setDevPreviewCode] = useState<string | null>(null);

  // Sync if query params change after mount
  useEffect(() => {
    if (paramEmail && paramCode) {
      setEmail(paramEmail);
      setCode(paramCode);
      setStep('reset');
    } else if (paramEmail && !email) {
      setEmail(paramEmail);
    }
  }, [paramEmail, paramCode, email]);

  // Step 1: Request 6-digit OTP verification code
  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    setInfo(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter your email address.');
      setErrorField('email');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      setErrorField('email');
      return;
    }

    setLoading(true);

    try {
      const res = await api.forgotPassword({ email: trimmedEmail });
      setInfo(res.message || 'Verification code sent to your email.');

      if (res.previewCode) {
        setDevPreviewCode(res.previewCode);
        setCode(res.previewCode);
      }

      setStep('reset');
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message || 'Failed to send verification code. Please check your email.');
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Failed to send verification code. Please verify the email address.');
      }
      setErrorField('email');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Submit 6-digit code and new password
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    setInfo(null);

    const trimmedEmail = email.trim();
    const trimmedCode = code.trim();

    if (!trimmedEmail || !trimmedCode) {
      setError('Please enter both your email and the 6-digit verification code.');
      setErrorField(!trimmedEmail && !trimmedCode ? 'email-code' : !trimmedEmail ? 'email' : 'code');
      return;
    }

    if (!/^\d{6}$/.test(trimmedCode)) {
      setError('Verification code must be exactly 6 digits.');
      setErrorField('code');
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setError('New password must contain at least 6 characters.');
      setErrorField('newPassword');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please verify.');
      setErrorField('confirmPassword');
      return;
    }

    setLoading(true);

    try {
      await api.resetPassword({
        email: trimmedEmail,
        code: trimmedCode,
        newPassword,
      });

      setStep('success');
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message || 'Password reset failed. The code may be expired or incorrect.');
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Password reset failed. Please check the code and try again.');
      }
      setErrorField('code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-reset">
      <header aria-live="polite" aria-atomic="true">
        <h1>
          {step === 'request' && 'Reset password'}
          {step === 'reset' && 'Choose a new password'}
          {step === 'success' && 'Password updated'}
        </h1>
        <p>
          {step === 'request' && 'Enter your account email to receive a 6-digit verification code.'}
          {step === 'reset' && 'Enter the code from your email and choose a password with at least 6 characters.'}
          {step === 'success' && 'You can now sign in with your new password.'}
        </p>
      </header>

      {error && (
        <StatusBanner id={RESET_ERROR_ID} variant="error">
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </StatusBanner>
      )}

      {info && (
        <StatusBanner variant="info" unstyled className="flex items-center gap-2 text-xs">
          <Mail aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{info}</span>
        </StatusBanner>
      )}

      {devPreviewCode && step === 'reset' && (
        <p className="text-xs">
          Dev preview code <strong className="font-mono tracking-widest">{devPreviewCode}</strong>
        </p>
      )}

      {step === 'request' && (
        <form onSubmit={handleRequestCode} className="auth-form" aria-busy={loading}>
          <div className="auth-field">
            <label htmlFor="req-email">Account Email</label>
            <input
              id="req-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorField === 'email' || errorField === 'email-code') setErrorField(null);
              }}
              placeholder="you@example.com"
              required
              autoComplete="email"
              disabled={loading}
              {...getFieldA11yProps({
                invalid: Boolean(error && (errorField === 'email' || errorField === 'email-code')),
                errorId: RESET_ERROR_ID,
                describedBy: 'req-email-hint',
              })}
            />
            <small id="req-email-hint">The code expires after 15 minutes.</small>
          </div>

          <button type="submit" disabled={loading} className="btn-island">
            <span>{loading ? 'Sending Code...' : 'Send Verification Code'}</span>
            <span className="btn-island-icon" aria-hidden="true">
              {loading ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Send size={16} />}
            </span>
          </button>

          <div className="auth-form-footer">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setErrorField(null);
                setStep('reset');
              }}
              className="auth-link"
              disabled={loading}
            >
              I already have a verification code
            </button>
          </div>
        </form>
      )}

      {step === 'reset' && (
        <form onSubmit={handleResetPassword} className="auth-form" aria-busy={loading}>
          <div className="auth-field">
            <label htmlFor="reset-email">Account Email</label>
            <input
              id="reset-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorField === 'email' || errorField === 'email-code') setErrorField(null);
              }}
              placeholder="you@example.com"
              required
              autoComplete="email"
              disabled={loading}
              {...getFieldA11yProps({
                invalid: Boolean(error && (errorField === 'email' || errorField === 'email-code')),
                errorId: RESET_ERROR_ID,
              })}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="reset-code">6-Digit Verification Code</label>
            <input
              id="reset-code"
              inputMode="numeric"
              type="text"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (errorField === 'code' || errorField === 'email-code') setErrorField(null);
              }}
              placeholder="123456"
              maxLength={6}
              required
              autoComplete="one-time-code"
              disabled={loading}
              {...getFieldA11yProps({
                invalid: Boolean(error && (errorField === 'code' || errorField === 'email-code')),
                errorId: RESET_ERROR_ID,
                describedBy: 'reset-code-hint',
              })}
            />
            <small id="reset-code-hint">Check your spam folder if the code hasn&apos;t arrived.</small>
          </div>

          <div className="auth-field">
            <label htmlFor="reset-newpassword">New Password</label>
            <PasswordInput
              id="reset-newpassword"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (errorField === 'newPassword') setErrorField(null);
              }}
              placeholder="Minimum 6 characters"
              required
              autoComplete="new-password"
              disabled={loading}
              {...getFieldA11yProps({
                invalid: Boolean(error && errorField === 'newPassword'),
                errorId: RESET_ERROR_ID,
              })}
            />
          </div>

          <div className="auth-field">
            <label htmlFor="reset-confirmpassword">Confirm New Password</label>
            <PasswordInput
              id="reset-confirmpassword"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (errorField === 'confirmPassword') setErrorField(null);
              }}
              placeholder="Re-enter new password"
              required
              autoComplete="new-password"
              disabled={loading}
              {...getFieldA11yProps({
                invalid: Boolean(error && errorField === 'confirmPassword'),
                errorId: RESET_ERROR_ID,
              })}
            />
          </div>

          <button type="submit" disabled={loading} className="btn-island">
            <span>{loading ? 'Updating Password...' : 'Save New Password'}</span>
            <span className="btn-island-icon" aria-hidden="true">
              {loading ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <KeyRound size={16} />}
            </span>
          </button>

          <div className="auth-form-footer">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setErrorField(null);
                setInfo(null);
                setStep('request');
              }}
              className="auth-link"
              disabled={loading}
            >
              Need a new code? Send again
            </button>
          </div>
        </form>
      )}

      {step === 'success' && (
        <Link href="/auth?mode=signin" className="btn-island">
          <span>Sign In</span>
          <span className="btn-island-icon" aria-hidden="true">
            <ArrowRight size={16} />
          </span>
        </Link>
      )}
    </div>
  );
}
