'use client';

import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthStage, WorkspaceLink } from '@/components/auth/auth-stage';
import { useAuth } from '@/hooks/use-auth';
import { useCosmosTransition } from '@/components/layout/cosmos-backdrop';
import { Tabs, TabList, Tab, TabPanel } from '@/components/ui/tabs';
import { LoginForm } from '@/components/auth/login-form';
import { RegisterForm } from '@/components/auth/register-form';
import { ApiError } from '@/types/api';
import {
  createNextGoogleOAuthSession,
  formatGoogleAuthError,
  type GoogleOAuthSession,
} from '@/lib/google-auth';
import { ArrowRight, LogOut, Loader2 } from 'lucide-react';
import { StatusBanner } from '@/components/ui/status-banner';
import { sanitizeReturnUrl } from '../../../shared/domain/ui-helpers.js';

function AuthPageSkeleton() {
  return (
    <div className="auth-session-check" role="status">Loading account…</div>
  );
}

function isSafeImageUrl(val?: string | null): boolean {
  if (!val) return false;
  return /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val.trim());
}

function AuthContent() {
  const { beginAuthExitTransition, onSubmittingChange, exiting } = useCosmosTransition();
  const [leavingForm, setLeavingForm] = useState(false);
  const onAuthSuccess = useCallback((targetUrl: string) => {
    setLeavingForm(true);
    beginAuthExitTransition(targetUrl);
  }, [beginAuthExitTransition]);
  const searchParams = useSearchParams();
  const { user, isAuthenticated, loading, socialAuth, logout } = useAuth();

  const modeParam = searchParams.get('mode');
  const returnUrl = sanitizeReturnUrl(searchParams.get('return'));

  const [activeTab, setActiveTab] = useState<'signin' | 'signup'>(modeParam === 'signup' ? 'signup' : 'signin');
  const [socialNotice, setSocialNotice] = useState<string | null>(null);
  const [socialError, setSocialError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState<boolean>(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const googleSessionRef = useRef<GoogleOAuthSession | null>(null);
  const googleInitPromiseRef = useRef<Promise<GoogleOAuthSession> | null>(null);

  useEffect(() => {
    if (modeParam === 'signup') {
      setActiveTab('signup');
    } else if (modeParam === 'signin') {
      setActiveTab('signin');
    }
  }, [modeParam]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showTemporarySocialNotice = (msg: string) => {
    setSocialError(null);
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
    }
    setSocialNotice(msg);
    noticeTimerRef.current = setTimeout(() => {
      setSocialNotice(null);
      noticeTimerRef.current = null;
    }, 4000);
  };

  const handleGoogleToken = useCallback(
    async (token: string) => {
      setSocialError(null);
      setSocialNotice(null);
      setGoogleLoading(true);
      onSubmittingChange(true);
      try {
        await socialAuth({
          provider: 'google',
          token,
        });
        onAuthSuccess(returnUrl || '/');
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          setSocialError(err.message || 'Google sign-in failed.');
        } else {
          setSocialError(formatGoogleAuthError(err));
        }
        setGoogleLoading(false);
      } finally {
        onSubmittingChange(false);
      }
    },
    [returnUrl, onAuthSuccess, onSubmittingChange, socialAuth]
  );

  const handleGoogleTokenRef = useRef(handleGoogleToken);
  handleGoogleTokenRef.current = handleGoogleToken;

  const ensureGoogleSession = useCallback(
    async (enableOneTap: boolean): Promise<GoogleOAuthSession> => {
      if (googleSessionRef.current) return googleSessionRef.current;
      if (googleInitPromiseRef.current) return googleInitPromiseRef.current;

      const initPromise = createNextGoogleOAuthSession({
        enableOneTap,
        onToken: (token) => handleGoogleTokenRef.current(token),
        onError: (msg) => {
          setGoogleLoading(false);
          setSocialError(msg);
        },
      });
      googleInitPromiseRef.current = initPromise;

      try {
        const session = await initPromise;
        googleSessionRef.current = session;
        return session;
      } catch (err) {
        googleInitPromiseRef.current = null;
        throw err;
      }
    },
    []
  );

  useEffect(() => {
    if (loading || isAuthenticated) return;
    ensureGoogleSession(true).catch(() => {
      // Passive One Tap preload failure stays silent until explicit user click
    });
  }, [loading, isAuthenticated, ensureGoogleSession]);

  const handleGoogleAuth = async () => {
    setSocialError(null);
    setSocialNotice(null);
    if (googleSessionRef.current) {
      try {
        googleSessionRef.current.triggerSignIn();
      } catch (err: unknown) {
        setSocialError(formatGoogleAuthError(err));
      }
      return;
    }
    setGoogleLoading(true);
    try {
      const session = await ensureGoogleSession(false);
      setGoogleLoading(false);
      session.triggerSignIn();
    } catch (err: unknown) {
      setGoogleLoading(false);
      setSocialError(formatGoogleAuthError(err));
    }
  };

  const handleFacebookAuth = () => {
    showTemporarySocialNotice('Facebook OAuth requires an active Facebook App ID configuration.');
  };

  const signingIn = activeTab === 'signin';
  const formProps = { returnUrl, onAuthSuccess, onSubmittingChange };

  return (
    <AuthStage>
      {exiting && leavingForm && <span className="atlas-sr-only" role="status">Signed in. Opening workspace.</span>}
      {loading ? (
        <div className="auth-session-check" role="status">
          <Loader2 size={20} className="motion-safe:animate-spin" aria-hidden="true" />
          Checking your session…
        </div>
      ) : isAuthenticated && user && !(exiting && leavingForm) ? (
        <div className="auth-session">
          <header>
            <h1>You are signed in</h1>
            <p>Pick up where you left off.</p>
          </header>
          <div className="auth-profile">
            <div className="auth-profile-avatar" aria-hidden="true">
              {isSafeImageUrl(user.avatar) ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={user.avatar} alt="" width={56} height={56} />
              ) : user.avatar || user.displayName?.[0] || user.username[0]}
            </div>
            <div className="auth-profile-details">
              <strong>{user.displayName || user.username}</strong>
              <span>@{user.username}</span>
              {user.email && <span>{user.email}</span>}
            </div>
            <span className="auth-role">{user.role}</span>
          </div>
          <WorkspaceLink href={returnUrl || '/'} className="btn-island">
            Enter Studio
            <span className="btn-island-icon" aria-hidden="true"><ArrowRight size={16} /></span>
          </WorkspaceLink>
          <button type="button" onClick={() => logout()} className="auth-sign-out">
            <LogOut size={15} aria-hidden="true" />Sign Out
          </button>
        </div>
      ) : (
        <Tabs value={activeTab} onValueChange={value => { if (!exiting) setActiveTab(value); }} idPrefix="auth-mode">
          <div className="auth-gateway" data-mode={activeTab}>
            <header>
              <h1>{signingIn ? 'Welcome back' : 'Create your account'}</h1>
              <p>{signingIn ? 'Sign in to return to your stories and chats.' : 'Save your personas, chats and stories in one place.'}</p>
            </header>
            <TabList className="auth-tabs" aria-label="Authentication Mode">
              <span className="auth-tab-thumb" aria-hidden="true" />
              <Tab value="signin" className="auth-tab">Sign In</Tab>
              <Tab value="signup" className="auth-tab">Create Account</Tab>
            </TabList>
            <div className="auth-social">
              <button
                type="button" onClick={handleGoogleAuth} disabled={googleLoading || exiting}
                aria-label={googleLoading ? 'Connecting with Google' : 'Continue with Google'}
              >
                {googleLoading ? (
                  <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" />
                ) : (
                  <svg aria-hidden="true" className="h-4 w-4 shrink-0" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.27 21.36 7.34 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.27 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                    />
                  </svg>
                )}
                {googleLoading ? 'Connecting…' : 'Google'}
              </button>
              <button type="button" onClick={handleFacebookAuth} disabled={exiting} aria-label="Continue with Facebook">
                <svg aria-hidden="true" className="h-4 w-4 shrink-0 fill-[#1877F2]" viewBox="0 0 24 24">
                  <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                </svg>
                Facebook
              </button>
            </div>
            {socialError && <StatusBanner variant="error">{socialError}</StatusBanner>}
            {socialNotice && <StatusBanner variant="info">{socialNotice}</StatusBanner>}
            <div className="auth-divider">or use your username</div>
            <TabPanel value="signin">
              <LoginForm {...formProps} onSwitchToSignUp={() => setActiveTab('signup')} />
            </TabPanel>
            <TabPanel value="signup">
              <RegisterForm {...formProps} onSwitchToSignIn={() => setActiveTab('signin')} />
            </TabPanel>
          </div>
        </Tabs>
      )}
    </AuthStage>
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={<AuthStage><AuthPageSkeleton /></AuthStage>}>
      <AuthContent />
    </Suspense>
  );
}
