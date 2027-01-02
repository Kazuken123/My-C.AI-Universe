'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  User as UserIcon,
  Shield,
  Calendar,
  Contact2,
  Sparkles,
  MessagesSquare,
  LogOut,
  KeyRound,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { EditorSkeleton } from '@/components/ui/editor-skeleton';
import { WorkspaceHeader } from '@/components/ui/workspace-header';
import { ProfileEditor } from '@/components/profile/profile-editor';

export default function ProfilePage() {
  const router = useRouter();
  const { user, loading, logout, refreshUser } = useAuth();

  // Route protection: redirect guests to login with return path
  useEffect(() => {
    if (!loading && !user) {
      router.replace('/auth?return=/profile');
    }
  }, [loading, user, router]);

  // Loading skeleton during authentication check
  const profileBack = (
    <nav className="flex items-center gap-1.5" aria-label="Breadcrumb">
      <Link href="/">Universe</Link>
      <ChevronRight className="h-3 w-3" aria-hidden="true" />
      <span aria-current="page">Account</span>
    </nav>
  );

  if (loading || !user) return (
    <div className="content-container atlas-workspace space-y-8">
      <WorkspaceHeader title="Your profile" description="Manage your portrait, public name and roleplay identity." back={profileBack} />
      <EditorSkeleton label="Loading profile" />
    </div>
  );

  const isImageUrl = (val: string) => /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val?.trim() || '');
  const authProviderLabel =
    user.authProvider === 'google'
      ? 'Google OAuth'
      : user.authProvider === 'facebook'
        ? 'Facebook OAuth'
        : 'Email & Password';
  const memberSince = user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }) : 'Recently';

  return (
    <div className="content-container atlas-workspace space-y-8">
      <WorkspaceHeader
        title="Your profile"
        description="Manage your portrait, public name and roleplay identity."
        back={profileBack}
        actions={
          <>
            <Link href="/settings" className="btn-secondary btn-sm">
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Workspace Settings</span>
            </Link>
            <Link href="/personas" className="btn-secondary btn-sm">
              <Contact2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Manage Personas</span>
            </Link>
            <button type="button" onClick={() => logout()} className="btn-ghost btn-sm text-danger hover:text-danger" title="Sign out of active session">
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </>
        }
      />

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Dossier Overview Card */}
        <div className="lg:col-span-4 space-y-6">
          <DoubleBezel coreClassName="p-6 space-y-6">
            {/* Dossier Avatar & Name Header */}
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="relative flex h-24 w-24 items-center justify-center rounded-full border-2 border-accent/40 bg-core p-1 shadow-accent-glow overflow-hidden">
                <div className="flex h-full w-full items-center justify-center rounded-full bg-shell overflow-hidden">
                  {isImageUrl(user.avatar) ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={user.avatar}
                      alt={user.displayName}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-4xl select-none">{user.avatar || '👤'}</span>
                  )}
                </div>
              </div>

              <div>
                <h2 className="font-display text-lg font-bold text-text-primary">
                  {user.displayName}
                </h2>
                <p className="font-mono text-xs text-text-muted">
                  @{user.username}
                </p>
              </div>

              <div className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 font-mono text-xs font-semibold text-accent">
                <Shield className="h-3 w-3" />
                <span>{user.role === 'admin' ? 'Administrator' : 'Member'}</span>
              </div>
            </div>

            {/* Account Metadata Breakdown */}
            <div className="border-t border-border-hairline pt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-text-muted">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Member Since</span>
                </span>
                <span className="font-mono text-text-secondary">{memberSince}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-text-muted">
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Authentication</span>
                </span>
                <span className="font-mono text-text-secondary">
                  {authProviderLabel}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-text-muted">
                  <UserIcon className="h-3.5 w-3.5" />
                  <span>Account ID</span>
                </span>
                <span className="font-mono text-[11px] text-text-muted" title={user.id}>
                  {user.id ? `${user.id.slice(0, 10)}...` : 'N/A'}
                </span>
              </div>
            </div>

            {/* Quick Links Card Section */}
            <div className="border-t border-border-hairline pt-4 space-y-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-text-muted">
                Quick Shortcuts
              </span>

              <div className="grid grid-cols-1 gap-2 pt-1">
                <Link
                  href="/personas"
                  className="atlas-action atlas-action--secondary flex items-center justify-between rounded-lg border border-border-hairline bg-shell p-2.5 text-xs font-semibold text-text-secondary hover:border-accent/40 hover:text-text-primary hover:bg-white/5 transition-all"
                >
                  <span className="flex items-center gap-2">
                    <Contact2 className="h-3.5 w-3.5 text-accent" />
                    <span>Roleplay Personas</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                </Link>

                <Link
                  href="/create"
                  className="atlas-action atlas-action--secondary flex items-center justify-between rounded-lg border border-border-hairline bg-shell p-2.5 text-xs font-semibold text-text-secondary hover:border-accent/40 hover:text-text-primary hover:bg-white/5 transition-all"
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    <span>Character Studio</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                </Link>

                <Link
                  href="/chats"
                  className="atlas-action atlas-action--secondary flex items-center justify-between rounded-lg border border-border-hairline bg-shell p-2.5 text-xs font-semibold text-text-secondary hover:border-accent/40 hover:text-text-primary hover:bg-white/5 transition-all"
                >
                  <span className="flex items-center gap-2">
                    <MessagesSquare className="h-3.5 w-3.5 text-accent" />
                    <span>Active Storylines</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </DoubleBezel>
        </div>

        {/* Right Column: Profile Editor Form */}
        <div className="lg:col-span-8">
          <ProfileEditor user={user} onProfileUpdated={refreshUser} />
        </div>
      </div>
    </div>
  );
}
