'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { AvatarUploader } from '@/components/profile/avatar-uploader';
import { cn } from '@/lib/utils';
import {
  getShortcutMode,
  setShortcutMode,
  type ShortcutMode,
} from '@/lib/keyboard-shortcuts';
import type { UserPersona } from '@/types/persona';

const AVATAR_PRESETS = ['👤', '🚀', '🌟', '🛡️', '⚔️', '🎭', '🧙', '🐺'];

const SHORTCUT_MODE_OPTIONS: Array<{
  value: ShortcutMode;
  label: string;
  description: string;
}> = [
  { value: 'single', label: 'Single key', description: '1–4, [, /' },
  { value: 'modifier', label: 'Alt + Key', description: 'Requires Alt' },
  { value: 'off', label: 'Off', description: 'Disabled' },
];

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function SettingsModal({ isOpen, onClose, onSaved }: SettingsModalProps) {
  const pathname = usePathname();
  const { user, updateProfile, refreshUser } = useAuth();

  const [activeTab, setActiveTab] = useState<'account' | 'persona'>('account');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [avatar, setAvatar] = useState('👤');

  const [activePersona, setActivePersona] = useState<UserPersona | null>(null);
  const [personaName, setPersonaName] = useState('');
  const [personaAvatar, setPersonaAvatar] = useState('TR');
  const [personaDesc, setPersonaDesc] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [alertType, setAlertType] = useState<'error' | 'success'>('error');
  const [shortcutMode, setShortcutModeState] = useState<ShortcutMode>('single');

  const handleShortcutModeChange = (mode: ShortcutMode) => {
    setShortcutModeState(mode);
    setShortcutMode(mode);
  };

  useEffect(() => {
    if (!isOpen) return;
    setAlertMsg(null);
    setActiveTab('account');
    setShortcutModeState(getShortcutMode());

    if (!user) return;
    setDisplayName(user.displayName || user.username || '');
    setUsername(user.username || '');
    setAvatar(user.avatar || '👤');

    let cancelled = false;
    api.getPersonas()
      .then((list) => {
        if (cancelled) return;
        const found = Array.isArray(list) && list.length > 0
          ? (list.find((p) => p.isDefault) || list[0])
          : null;
        setActivePersona(found);
        if (found) {
          setPersonaName(found.name || '');
          setPersonaAvatar(found.avatar || 'TR');
          setPersonaDesc(found.description || '');
        } else {
          const defName = user.displayName || 'Traveler';
          setPersonaName(defName);
          setPersonaAvatar(defName.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase() || 'TR');
          setPersonaDesc(`Roleplay persona for @${user.username}.`);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlertMsg(null);

    const cleanDisplayName = displayName.trim();
    const cleanUsername = username.trim().toLowerCase();
    const cleanAvatar = avatar.trim() || '👤';
    const cleanPersonaName = personaName.trim();
    const cleanPersonaAvatar = (personaAvatar.trim() || 'TR').toUpperCase();
    const cleanPersonaDesc = personaDesc.trim();

    if (!cleanDisplayName) {
      setActiveTab('account');
      setAlertType('error');
      setAlertMsg('Display name is required.');
      return;
    }
    if (!cleanUsername || !/^[a-zA-Z0-9_]{3,25}$/.test(cleanUsername)) {
      setActiveTab('account');
      setAlertType('error');
      setAlertMsg('Username must be 3–25 characters (letters, numbers, underscores).');
      return;
    }
    if (!cleanPersonaName) {
      setActiveTab('persona');
      setAlertType('error');
      setAlertMsg('Persona name is required.');
      return;
    }

    setIsSaving(true);
    try {
      await updateProfile({
        displayName: cleanDisplayName,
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
      onSaved?.();
      onClose();
    } catch (err) {
      setAlertType('error');
      setAlertMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      id="globalSettingsModal"
      className="settings-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="settings-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settingsModalTitle"
      >
        <header className="settings-modal-header">
          <div className="settings-modal-title-group">
            <span className="settings-modal-icon" aria-hidden="true">
              <i className="ph-light ph-gear" />
            </span>
            <div>
              <h2 className="settings-modal-title" id="settingsModalTitle">Settings</h2>
              <p className="settings-modal-subtitle">Account identity, persona &amp; keyboard preferences</p>
            </div>
          </div>
          <button
            type="button"
            className="settings-modal-close"
            id="settingsModalCloseBtn"
            aria-label="Close Settings"
            onClick={onClose}
          >
            <i className="ph-light ph-x" />
          </button>
        </header>

        {!user ? (
          <div className="settings-modal-body">
            <div className="settings-modal-guest">
              <span className="settings-modal-icon" aria-hidden="true" style={{ width: 44, height: 44, fontSize: '1.35rem' }}>
                <i className="ph-light ph-user-circle" />
              </span>
              <p>Sign in to customize your display name, avatar, username handle, and active roleplay persona.</p>
              <Link
                href={`/auth?mode=signin&return=${encodeURIComponent(pathname || '/')}`}
                className="btn-island"
                onClick={onClose}
              >
                <span>Sign In / Register</span>
                <span className="btn-island-icon" aria-hidden="true">
                  <i className="ph-light ph-arrow-right" />
                </span>
              </Link>
            </div>

            <div className="settings-modal-shortcuts" role="group" aria-labelledby="guestShortcutsLabel">
              <div className="settings-modal-field">
                <label id="guestShortcutsLabel">Keyboard Shortcuts</label>
                <div className="settings-modal-shortcuts-group">
                  {SHORTCUT_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={shortcutMode === opt.value}
                      className={cn(
                        'settings-modal-shortcut-btn',
                        shortcutMode === opt.value && 'active'
                      )}
                      onClick={() => handleShortcutModeChange(opt.value)}
                    >
                      <span>{opt.label}</span>
                      <span className="settings-modal-shortcut-sub">{opt.description}</span>
                    </button>
                  ))}
                </div>
                <span className="settings-modal-hint">
                  Controls navigation keys (1–4, [, /). Saved automatically on this device.
                </span>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="settings-modal-tabs" role="tablist" aria-label="Settings sections">
              <button
                type="button"
                className={cn('settings-modal-tab', activeTab === 'account' && 'active')}
                role="tab"
                aria-selected={activeTab === 'account'}
                onClick={() => setActiveTab('account')}
              >
                <i className="ph-light ph-user" />
                <span>Account</span>
              </button>
              <button
                type="button"
                className={cn('settings-modal-tab', activeTab === 'persona' && 'active')}
                role="tab"
                aria-selected={activeTab === 'persona'}
                onClick={() => setActiveTab('persona')}
              >
                <i className="ph-light ph-identification-card" />
                <span>Active Persona</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <div className="settings-modal-body">
                {alertMsg && (
                  <div className={cn('settings-modal-alert', alertType)} role="alert">
                    {alertMsg}
                  </div>
                )}

                {activeTab === 'account' ? (
                  <div className="settings-modal-panel">
                    <div className="settings-modal-field" style={{ marginBottom: 14 }}>
                      <label htmlFor="settingsAvatarInput">Account Avatar</label>
                      <AvatarUploader
                        currentAvatar={avatar}
                        onAvatarChange={setAvatar}
                        disabled={isSaving}
                      />
                      <div className="settings-modal-presets">
                        {AVATAR_PRESETS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            className="settings-modal-preset-btn"
                            onClick={() => setAvatar(emoji)}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="settings-modal-grid">
                      <div className="settings-modal-field">
                        <label htmlFor="settingsDisplayName">Display Name</label>
                        <input
                          id="settingsDisplayName"
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="e.g. Commander Shepard"
                          maxLength={50}
                          required
                        />
                        <span className="settings-modal-hint">How characters address you in dialogue.</span>
                      </div>

                      <div className="settings-modal-field">
                        <label htmlFor="settingsUsername">Username Handle</label>
                        <input
                          id="settingsUsername"
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="e.g. nova_pilot"
                          maxLength={25}
                          required
                        />
                        <span className="settings-modal-hint">3–25 letters, numbers, or underscores.</span>
                      </div>
                    </div>

                    <div className="settings-modal-shortcuts" role="group" aria-labelledby="accountShortcutsLabel">
                      <div className="settings-modal-field">
                        <label id="accountShortcutsLabel">Keyboard Shortcuts</label>
                        <div className="settings-modal-shortcuts-group">
                          {SHORTCUT_MODE_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={shortcutMode === opt.value}
                              className={cn(
                                'settings-modal-shortcut-btn',
                                shortcutMode === opt.value && 'active'
                              )}
                              onClick={() => handleShortcutModeChange(opt.value)}
                            >
                              <span>{opt.label}</span>
                              <span className="settings-modal-shortcut-sub">{opt.description}</span>
                            </button>
                          ))}
                        </div>
                        <span className="settings-modal-hint">
                          Controls navigation keys (1–4, [, /). Saved automatically on this device.
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="settings-modal-panel">
                    <div className="settings-modal-grid" style={{ marginBottom: 12 }}>
                      <div className="settings-modal-field">
                        <label htmlFor="settingsPersonaName">Persona Name</label>
                        <input
                          id="settingsPersonaName"
                          type="text"
                          value={personaName}
                          onChange={(e) => setPersonaName(e.target.value)}
                          placeholder="e.g. Galactic Commander"
                          maxLength={50}
                          required
                        />
                      </div>

                      <div className="settings-modal-field">
                        <label htmlFor="settingsPersonaAvatar">Persona Glyph</label>
                        <input
                          id="settingsPersonaAvatar"
                          type="text"
                          value={personaAvatar}
                          onChange={(e) => setPersonaAvatar(e.target.value)}
                          placeholder="GC"
                          maxLength={4}
                          style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}
                        />
                        <span className="settings-modal-hint">Monogram or emoji shown on your badge.</span>
                      </div>
                    </div>

                    <div className="settings-modal-field">
                      <label htmlFor="settingsPersonaDesc">Backstory &amp; Roleplay Traits</label>
                      <textarea
                        id="settingsPersonaDesc"
                        rows={4}
                        value={personaDesc}
                        onChange={(e) => setPersonaDesc(e.target.value)}
                        placeholder="Describe who you are in roleplay scenes so AI characters adapt naturally."
                      />
                    </div>
                  </div>
                )}
              </div>

              <footer className="settings-modal-footer">
                <div className="settings-modal-footer-links">
                  <Link href="/personas" className="settings-modal-link" onClick={onClose}>
                    <i className="ph-light ph-identification-card" />
                    <span>All Personas</span>
                  </Link>
                  <Link href="/profile" className="settings-modal-link" onClick={onClose}>
                    <i className="ph-light ph-arrow-square-out" />
                    <span>Full Page</span>
                  </Link>
                </div>
                <div className="settings-modal-footer-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '8px 14px', borderRadius: 9, fontSize: '0.82rem' }}
                    onClick={onClose}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-island"
                    disabled={isSaving}
                    style={{ padding: '7px 14px', fontSize: '0.82rem', opacity: isSaving ? 0.6 : 1 }}
                  >
                    <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
                    <span className="btn-island-icon" aria-hidden="true">
                      <i className="ph-light ph-check" />
                    </span>
                  </button>
                </div>
              </footer>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
