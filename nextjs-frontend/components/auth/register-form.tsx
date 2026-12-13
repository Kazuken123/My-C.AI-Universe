'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { PasswordInput } from './password-input';
import { StatusBanner } from '@/components/ui/status-banner';
import { getFieldA11yProps, getFormErrorId } from '@/lib/form-a11y';
import { ApiError } from '@/types/api';
import { ArrowRight, AlertCircle, Loader2 } from 'lucide-react';
import { USERNAME_MAX_LENGTH, validateUsername } from '../../../shared/domain/username.js';

export interface RegisterFormProps {
  returnUrl?: string;
  onSwitchToSignIn?: () => void;
  onAuthSuccess?: (targetUrl: string) => void;
  onSubmittingChange?: (submitting: boolean) => void;
}

const STARTER_AVATARS = [
  { id: 'robin', label: 'Robin', url: '/assets/avatars/robin.png' },
  { id: 'frieren', label: 'Frieren', url: '/assets/avatars/frieren.png' },
  { id: 'gojo', label: 'Gojo', url: '/assets/avatars/satoru-gojo.png' },
  { id: 'kana', label: 'Kana', url: '/assets/avatars/kana-arima.png' },
];

type RegisterErrorField = 'displayName' | 'email' | 'username' | 'password' | 'confirmPassword';

const REGISTER_ERROR_ID = getFormErrorId('register-form');

export function RegisterForm({
  returnUrl = '/',
  onSwitchToSignIn,
  onAuthSuccess,
  onSubmittingChange,
}: RegisterFormProps) {
  const router = useRouter();
  const { register } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [avatar, setAvatar] = useState('/assets/avatars/robin.png');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<RegisterErrorField | null>(null);

  const validate = (): { message: string; field: RegisterErrorField } | null => {
    const trimmedUser = username.trim();

    if (!trimmedUser) {
      return { message: 'Please choose a username.', field: 'username' };
    }

    const usernameCheck = validateUsername(trimmedUser);
    if (!usernameCheck.valid) {
      return { message: `${usernameCheck.message}.`, field: 'username' };
    }

    const lowerUser = usernameCheck.username;
    const RESERVED_NAMES = new Set(['admin', 'community', 'system', 'administrator', 'moderator', 'root', 'support', 'kazuken', 'guest', 'you', 'universe']);
    if (RESERVED_NAMES.has(lowerUser)) {
      return { message: 'This username is reserved. Please choose another.', field: 'username' };
    }

    if (displayName && displayName.trim().length > 50) {
      return { message: 'Display name must not exceed 50 characters.', field: 'displayName' };
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return { message: 'Please enter a valid email address.', field: 'email' };
    }

    if (!password) {
      return { message: 'Please enter a password.', field: 'password' };
    }

    if (password.length < 6) {
      return { message: 'Password must contain at least 6 characters.', field: 'password' };
    }

    if (password !== confirmPassword) {
      return { message: 'Passwords do not match.', field: 'confirmPassword' };
    }

    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);

    const validationError = validate();
    if (validationError) {
      setError(validationError.message);
      setErrorField(validationError.field);
      return;
    }

    setLoading(true);
    onSubmittingChange?.(true);
    let succeeded = false;

    try {
      const trimmedUser = username.trim();
      await register({
        username: trimmedUser,
        password,
        displayName: displayName.trim() || trimmedUser,
        email: email.trim() || undefined,
        avatar: avatar || undefined,
      });

      succeeded = true;
      if (onAuthSuccess) {
        onAuthSuccess(returnUrl || '/');
      } else {
        router.push(returnUrl || '/');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message || 'Registration failed. Username may already exist.');
        if (
          err.field === 'displayName' ||
          err.field === 'email' ||
          err.field === 'username' ||
          err.field === 'password'
        ) {
          setErrorField(err.field);
        } else {
          setErrorField('username');
        }
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Registration failed. Please check your information and try again.');
      }
    } finally {
      if (!succeeded) {
        setLoading(false);
      }
      onSubmittingChange?.(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="auth-form" aria-busy={loading} autoComplete="on">
      {error && (
        <StatusBanner id={REGISTER_ERROR_ID} variant="error">
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </StatusBanner>
      )}

      <div className="auth-field">
        <span id="register-starter-avatar-label">Starter avatar</span>
        <div className="auth-avatar-options" role="group" aria-labelledby="register-starter-avatar-label">
          {STARTER_AVATARS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="auth-avatar"
              aria-label={item.label}
              aria-pressed={avatar === item.url}
              data-tooltip={item.label}
              disabled={loading}
              onClick={() => setAvatar(item.url)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.url} alt="" width={44} height={44} />
            </button>
          ))}
        </div>
      </div>

      <div className="auth-field-row">
        <div className="auth-field">
          <label htmlFor="register-displayname">Display Name <small>(optional)</small></label>
          <input
            id="register-displayname"
            type="text"
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (errorField === 'displayName') setErrorField(null);
            }}
            placeholder="Nova"
            maxLength={50}
            autoComplete="name"
            disabled={loading}
            {...getFieldA11yProps({
              invalid: Boolean(error && errorField === 'displayName'),
              errorId: REGISTER_ERROR_ID,
            })}
          />
        </div>

        <div className="auth-field">
          <label htmlFor="register-username">Username</label>
          <input
            id="register-username"
            type="text"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (errorField === 'username') setErrorField(null);
            }}
            placeholder="nova_pilot"
            required
            maxLength={USERNAME_MAX_LENGTH}
            autoComplete="username"
            disabled={loading}
            {...getFieldA11yProps({
              invalid: Boolean(error && errorField === 'username'),
              errorId: REGISTER_ERROR_ID,
            })}
          />
        </div>
      </div>

      <div className="auth-field">
        <label htmlFor="register-email">Email <small>(optional, for password recovery)</small></label>
        <input
          id="register-email"
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errorField === 'email') setErrorField(null);
          }}
          placeholder="you@example.com"
          autoComplete="email"
          disabled={loading}
          {...getFieldA11yProps({
            invalid: Boolean(error && errorField === 'email'),
            errorId: REGISTER_ERROR_ID,
          })}
        />
      </div>

      <div className="auth-field-row">
        <div className="auth-field">
          <label htmlFor="register-password">Password</label>
          <PasswordInput
            id="register-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errorField === 'password') setErrorField(null);
            }}
            placeholder="6+ characters"
            required
            autoComplete="new-password"
            disabled={loading}
            {...getFieldA11yProps({
              invalid: Boolean(error && errorField === 'password'),
              errorId: REGISTER_ERROR_ID,
            })}
          />
        </div>

        <div className="auth-field">
          <label htmlFor="register-confirm-password">Confirm password</label>
          <PasswordInput
            id="register-confirm-password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (errorField === 'confirmPassword') setErrorField(null);
            }}
            placeholder="Repeat password"
            required
            autoComplete="new-password"
            disabled={loading}
            {...getFieldA11yProps({
              invalid: Boolean(error && errorField === 'confirmPassword'),
              errorId: REGISTER_ERROR_ID,
            })}
          />
        </div>
      </div>

      <button type="submit" disabled={loading} className="btn-island">
        <span>{loading ? 'Creating Account...' : 'Create Account'}</span>
        <span className="btn-island-icon" aria-hidden="true">
          {loading ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <ArrowRight size={16} />}
        </span>
      </button>

      {onSwitchToSignIn && (
        <div className="auth-form-footer">
          Already have an account?{' '}
          <button type="button" className="auth-link" onClick={onSwitchToSignIn} disabled={loading}>
            Sign in
          </button>
        </div>
      )}
    </form>
  );
}
