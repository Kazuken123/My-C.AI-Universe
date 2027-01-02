'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/hooks/use-auth';
import { PasswordInput } from './password-input';
import { StatusBanner } from '@/components/ui/status-banner';
import { getFieldA11yProps, getFormErrorId } from '@/lib/form-a11y';
import { ApiError } from '@/types/api';
import { ArrowRight, AlertCircle, Loader2 } from 'lucide-react';

export interface LoginFormProps {
  returnUrl?: string;
  onSwitchToSignUp?: () => void;
  onAuthSuccess?: (targetUrl: string) => void;
  onSubmittingChange?: (submitting: boolean) => void;
}

const LOGIN_ERROR_ID = getFormErrorId('login-form');

export function LoginForm({
  returnUrl = '/',
  onSwitchToSignUp,
  onAuthSuccess,
  onSubmittingChange,
}: LoginFormProps) {
  const router = useRouter();
  const { login } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<'username' | 'password' | 'both' | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    setErrorField(null);

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError('Please enter your username.');
      setErrorField('username');
      return;
    }

    if (!password) {
      setError('Please enter your password.');
      setErrorField('password');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    onSubmittingChange?.(true);
    let succeeded = false;

    try {
      await login({
        username: trimmedUsername,
        password,
      });

      succeeded = true;
      if (onAuthSuccess) {
        onAuthSuccess(returnUrl || '/');
      } else {
        router.push(returnUrl || '/');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message || 'Invalid username or password.');
        setErrorField(err.field === 'username' || err.field === 'password' ? err.field : 'both');
      } else if (err instanceof Error) {
        setError(err.message);
        setErrorField('both');
      } else {
        setError('Authentication failed. Please verify your credentials.');
        setErrorField('both');
      }
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
      onSubmittingChange?.(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="auth-form" aria-busy={loading} autoComplete="on">
      {error && (
        <StatusBanner id={LOGIN_ERROR_ID} variant="error">
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </StatusBanner>
      )}

      <div className="auth-field">
        <label htmlFor="login-username">Username</label>
        <input
          id="login-username"
          type="text"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            if (errorField === 'username' || errorField === 'both') setErrorField(null);
          }}
          placeholder="Enter your username"
          required
          autoComplete="username"
          disabled={loading}
          {...getFieldA11yProps({
            invalid: Boolean(error && (errorField === 'username' || errorField === 'both')),
            errorId: LOGIN_ERROR_ID,
          })}
        />
      </div>

      <div className="auth-field">
        <div className="flex items-center justify-between">
          <label htmlFor="login-password">Password</label>
          <Link href="/reset-password" className="auth-link">
            Forgot password?
          </Link>
        </div>
        <PasswordInput
          id="login-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errorField === 'password' || errorField === 'both') setErrorField(null);
          }}
          placeholder="Enter your password"
          required
          autoComplete="current-password"
          disabled={loading}
          {...getFieldA11yProps({
            invalid: Boolean(error && (errorField === 'password' || errorField === 'both')),
            errorId: LOGIN_ERROR_ID,
          })}
        />
      </div>

      <button type="submit" disabled={loading} className="btn-island">
        <span>{loading ? 'Signing In...' : 'Sign In'}</span>
        <span className="btn-island-icon" aria-hidden="true">
          {loading ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <ArrowRight size={16} />}
        </span>
      </button>

      {onSwitchToSignUp && (
        <div className="auth-form-footer">
          Don&apos;t have an account?{' '}
          <button type="button" className="auth-link" onClick={onSwitchToSignUp} disabled={loading}>
            Create an account
          </button>
        </div>
      )}
    </form>
  );
}
