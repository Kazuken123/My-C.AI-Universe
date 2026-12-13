'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import '@/app/auth.css';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { AvatarUploader } from '@/components/profile/avatar-uploader';
import { sanitizeReturnUrl } from '../../../shared/domain/ui-helpers.js';
import { USERNAME_MAX_LENGTH, validateUsername } from '../../../shared/domain/username.js';
import type { UserPersona } from '@/types/persona';

export function ProfileSetupView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading, refreshUser } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [avatar, setAvatar] = useState('👤');

  const [activePersona, setActivePersona] = useState<UserPersona | null>(null);
  const [personaName, setPersonaName] = useState('');
  const [personaAvatar, setPersonaAvatar] = useState('AD');
  const [personaDescription, setPersonaDescription] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/auth?mode=signin&return=/profile-setup');
      return;
    }

    const baseDisplay = user.displayName || user.username || '';
    setDisplayName(baseDisplay);
    setUsername(user.username || '');
    setAvatar(user.avatar || '👤');

    let cancelled = false;
    api
      .getPersonas()
      .then((list) => {
        if (cancelled) return;
        const personas = Array.isArray(list) ? list : [];
        const chosen = personas.find((p) => p.isDefault) || personas[0] || null;
        setActivePersona(chosen);
        if (chosen) {
          setPersonaName(chosen.name || '');
          setPersonaAvatar(chosen.avatar || 'AD');
          setPersonaDescription(chosen.description || '');
        } else {
          const fallbackName = baseDisplay || 'Adventurer';
          const glyph = fallbackName.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase() || 'AD';
          setPersonaName(fallbackName);
          setPersonaAvatar(glyph);
          setPersonaDescription(`Roleplay persona for @${user.username}.`);
        }
      })
      .catch(() => {
        // Non-fatal: user can still fill fields cleanly
      });

    return () => {
      cancelled = true;
    };
  }, [loading, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanDisplay = displayName.trim();
    const cleanUsername = username.trim().toLowerCase();
    const cleanAvatar = avatar.trim() || '👤';
    const cleanPersonaName = personaName.trim();
    const cleanPersonaAvatar = personaAvatar.trim().toUpperCase() || 'AD';
    const cleanPersonaDesc = personaDescription.trim();

    if (!cleanDisplay) {
      setErrorMsg('Display name is required.');
      return;
    }
    const usernameCheck = validateUsername(cleanUsername);
    if (!usernameCheck.valid) {
      setErrorMsg(`${usernameCheck.message}.`);
      return;
    }
    if (!cleanPersonaName) {
      setErrorMsg('Persona name is required.');
      return;
    }

    setSaving(true);
    try {
      await api.updateProfile({
        displayName: cleanDisplay,
        username: cleanUsername,
        avatar: cleanAvatar,
      });

      if (activePersona?.id) {
        await api.updatePersona(activePersona.id, {
          name: cleanPersonaName,
          avatar: cleanPersonaAvatar,
          description: cleanPersonaDesc,
          isDefault: true,
        });
      } else {
        await api.createPersona({
          name: cleanPersonaName,
          avatar: cleanPersonaAvatar,
          description: cleanPersonaDesc,
          isDefault: true,
        });
      }

      await refreshUser();
      setSuccessMsg('Profile and persona saved! Redirecting…');
      const returnTarget = sanitizeReturnUrl(searchParams.get('return'));
      setTimeout(() => {
        router.push(returnTarget);
      }, 300);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile and persona.');
      setSaving(false);
    }
  };

  if (loading || !user) {
    return (
      <div className="w-full max-w-md mx-auto animate-pulse flex flex-col gap-5">
        <div className="h-9 w-32 bg-white/5 rounded-full" />
        <div className="h-[520px] w-full rounded-2xl bg-white/5 border border-border-hairline" />
      </div>
    );
  }

  return (
    <div className="auth-page-wrapper">
      <div className="auth-page-container">
        <div className="auth-top-nav">
          <Link href="/" className="auth-back-link">
            <ArrowLeft className="h-4 w-4" />
            <span>Workspace</span>
          </Link>
          <Link href="/" className="auth-brand-badge">
            <span className="brand-mark" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/favicon.svg" alt="C.AI Universe" className="brand-mark-img" width={22} height={22} />
            </span>
            <span className="brand-title">C.AI Universe</span>
          </Link>
        </div>

        <DoubleBezel className="auth-card-shell" coreClassName="auth-card-core p-6 sm:p-8 space-y-5">
          <header className="auth-card-header">
            <h1 className="auth-card-title">Configure Profile &amp; Persona</h1>
            <p className="auth-card-sub">
              Set up your display name, username handle, and active roleplay persona so AI characters recognize you.
            </p>
          </header>

          {errorMsg && (
            <div className="auth-alert error flex items-center gap-2" role="alert">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="auth-alert success flex items-center gap-2" role="status">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="auth-form space-y-4">
            <div className="text-xs font-mono font-bold uppercase tracking-wider text-accent border-b border-border-hairline pb-1.5">
              Account Identity
            </div>

            <AvatarUploader currentAvatar={avatar} onAvatarChange={setAvatar} disabled={saving} />

            <div className="form-group">
              <label className="form-label" htmlFor="setupDisplayName">
                Display Name
              </label>
              <input
                id="setupDisplayName"
                className="form-input"
                type="text"
                maxLength={50}
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your public display name"
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="setupUsername">
                Username Handle
              </label>
              <input
                id="setupUsername"
                className="form-input"
                type="text"
                maxLength={USERNAME_MAX_LENGTH}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="lowercase_handle"
              />
            </div>

            <div className="text-xs font-mono font-bold uppercase tracking-wider text-accent border-b border-border-hairline pb-1.5 pt-2">
              Active Roleplay Persona
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="form-group sm:col-span-2">
                <label className="form-label" htmlFor="setupPersonaName">
                  Persona Name
                </label>
                <input
                  id="setupPersonaName"
                  className="form-input"
                  type="text"
                  maxLength={50}
                  required
                  value={personaName}
                  onChange={(e) => setPersonaName(e.target.value)}
                  placeholder="How characters address you"
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="setupPersonaAvatar">
                  Monogram / Emoji
                </label>
                <input
                  id="setupPersonaAvatar"
                  className="form-input text-center"
                  type="text"
                  maxLength={4}
                  value={personaAvatar}
                  onChange={(e) => setPersonaAvatar(e.target.value)}
                  placeholder="AD"
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="setupPersonaDesc">
                Persona Background &amp; Traits
              </label>
              <textarea
                id="setupPersonaDesc"
                className="form-input min-h-[88px] resize-y"
                maxLength={1000}
                value={personaDescription}
                onChange={(e) => setPersonaDescription(e.target.value)}
                placeholder="Describe who you are in scenes and how characters know you."
              />
            </div>

            <button
              id="btnSaveSetup"
              type="submit"
              disabled={saving}
              className="btn-auth-submit w-full inline-flex items-center justify-center gap-2"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Saving setup…</span>
                </>
              ) : (
                <>
                  <span>Save &amp; Continue</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </DoubleBezel>
      </div>
    </div>
  );
}
