'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { api } from '@/lib/api';
import { SETTINGS_TABS_HORIZONTAL_MEDIA_QUERY } from '@/lib/tabs-navigation';
import { playUiCue } from '@/lib/sound-effects';
import { AvatarUploader } from '@/components/profile/avatar-uploader';
import { Tabs, TabList, Tab, TabPanel } from '@/components/ui/tabs';
import { WorkspaceHeader } from '@/components/ui/workspace-header';
import { SettingsDisplayPanel } from '@/components/settings/settings-display-panel';
import { SettingsChatPanel } from '@/components/settings/settings-chat-panel';
import { SettingsStoryPanel } from '@/components/settings/settings-story-panel';
import {
  getShortcutMode,
  setShortcutMode,
  type ShortcutMode,
} from '@/lib/keyboard-shortcuts';
import { USERNAME_MAX_LENGTH, validateUsername } from '../../../shared/domain/username.js';
import { SPEECH_RATE_OPTIONS } from '../../../shared/domain/user-preferences.js';
import type { UserPersona } from '@/types/persona';

export type SettingsTabId =
  | 'account'
  | 'personas'
  | 'display'
  | 'chat'
  | 'story'
  | 'audio'
  | 'shortcuts';

const SHORTCUT_MODE_OPTIONS: Array<{
  value: ShortcutMode;
  label: string;
  description: string;
}> = [
  { value: 'single', label: 'Single key', description: '1–4, [, /' },
  { value: 'modifier', label: 'Alt + Key', description: 'Requires Alt' },
  { value: 'off', label: 'Off', description: 'Disabled' },
];

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: SettingsTabId; label: string; icon: string }>;
}> = [
  {
    label: 'Identity',
    items: [
      { id: 'account', label: 'Account', icon: 'ph-light ph-user' },
      { id: 'personas', label: 'Personas', icon: 'ph-light ph-identification-card' },
    ],
  },
  {
    label: 'Experience',
    items: [
      { id: 'display', label: 'Display & Resolution', icon: 'ph-light ph-monitor' },
      { id: 'chat', label: 'Chat & Reading', icon: 'ph-light ph-chats-circle' },
      { id: 'story', label: 'Story & AI', icon: 'ph-light ph-sparkle' },
      { id: 'audio', label: 'Voice & Audio', icon: 'ph-light ph-speaker-high' },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'shortcuts', label: 'Shortcuts & Data', icon: 'ph-light ph-keyboard' },
    ],
  },
];

const KEYBINDING_ROWS = [
  { label: 'Discover', keys: '1' },
  { label: 'Character Studio', keys: '2' },
  { label: 'Saved Chats', keys: '3' },
  { label: 'Personas', keys: '4' },
  { label: 'Toggle Sidebar', keys: '[' },
  { label: 'Focus Search', keys: '/' },
  { label: 'Toggle Sidebar (Alt)', keys: 'Ctrl + B' },
];

function isValidTab(val: string | null): val is SettingsTabId {
  return (
    val === 'account' ||
    val === 'personas' ||
    val === 'display' ||
    val === 'chat' ||
    val === 'story' ||
    val === 'audio' ||
    val === 'shortcuts'
  );
}

export interface SettingsWorkspaceProps {
  mode: 'modal' | 'page';
  isOpen?: boolean;
  initialTab?: SettingsTabId;
  onClose?: () => void;
  onSaved?: () => void;
}

type SaveScope = 'account' | 'persona' | 'preferences';
type PersonaDraft = Pick<UserPersona, 'name' | 'avatar' | 'description'>;

function personaDraftFrom(persona: UserPersona): PersonaDraft {
  return { name: persona.name || '', avatar: persona.avatar || 'TR', description: persona.description || '' };
}

export function SettingsWorkspace(props: SettingsWorkspaceProps) {
  const auth = useAuth();
  const key = JSON.stringify([auth.user?.id ?? null, props.isOpen ?? true]);
  return <AccountSettingsWorkspace key={key} {...props} auth={auth} />;
}

function AccountSettingsWorkspace({
  auth,
  mode,
  isOpen = true,
  initialTab,
  onClose,
  onSaved,
}: SettingsWorkspaceProps & { auth: ReturnType<typeof useAuth> }) {
  const pathname = usePathname();
  const { user, logout, updateProfile } = auth;
  const {
    deviceProfile,
    accountPreferences,
    effectiveSettings,
    syncStatus,
    lastSyncError,
    updateAccountPreferences,
    resetAllPreferences,
    exportPreferences,
    importPreferences,
    clearLocalUiCache,
  } = useUserPreferences();

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab || (user ? 'account' : 'display'));

  // Account draft fields
  const [accountBaseline, setAccountBaseline] = useState(() => ({
    displayName: user?.displayName || user?.username || '',
    username: user?.username || '',
    avatar: user?.avatar || '👤',
  }));
  const [displayName, setDisplayName] = useState(accountBaseline.displayName);
  const [username, setUsername] = useState(accountBaseline.username);
  const [avatar, setAvatar] = useState(accountBaseline.avatar);
  const accountDirty = displayName !== accountBaseline.displayName ||
    username !== accountBaseline.username || avatar !== accountBaseline.avatar;

  // Personas state
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [activePersona, setActivePersona] = useState<UserPersona | null>(null);
  const [personaName, setPersonaName] = useState('');
  const [personaAvatar, setPersonaAvatar] = useState('TR');
  const [personaDesc, setPersonaDesc] = useState('');
  const [showNewPersonaForm, setShowNewPersonaForm] = useState(false);
  const [newPersonaName, setNewPersonaName] = useState('');
  const [newPersonaGlyph, setNewPersonaGlyph] = useState('OC');
  const [newPersonaDesc, setNewPersonaDesc] = useState('');
  const [personaLoadFailed, setPersonaLoadFailed] = useState(false);
  const [personaBaseline, setPersonaBaseline] = useState<PersonaDraft | null>(null);
  const personaDirty = personaBaseline !== null && (
    personaName !== personaBaseline.name || personaAvatar !== personaBaseline.avatar ||
    personaDesc !== personaBaseline.description
  );

  // Story global user note draft (saved explicitly via Save Changes)
  const [globalNoteEdit, setGlobalNoteDraft] = useState<{ value: string } | null>(null);
  const globalNoteBaseline = accountPreferences.storyDefaults.globalUserNote || '';
  const globalNoteDraft = globalNoteEdit?.value ?? globalNoteBaseline;
  const globalNoteDirty = globalNoteDraft !== globalNoteBaseline;

  // Shortcuts & Data state
  const [shortcutMode, setShortcutModeState] = useState<ShortcutMode>('single');
  const [busyScopes, setBusyScopes] = useState<SaveScope[]>([]);
  const personaBusy = busyScopes.includes('persona');
  const preferencesBusy = busyScopes.includes('preferences');
  const isSaving = activeTab === 'personas' ? personaBusy
    : activeTab === 'story' ? preferencesBusy
    : busyScopes.includes('account');
  const canSave = activeTab === 'account' ? Boolean(user) && accountDirty
    : activeTab === 'personas' ? personaDirty
    : activeTab === 'story' && globalNoteDirty;
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [alertType, setAlertType] = useState<'error' | 'success'>('error');
  const [voicePreviewing, setVoicePreviewing] = useState(false);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  // Keep the guard local to the keyed account workspace. Layout cleanup invalidates
  // requests at the same commit that replaces the account's drafts.
  const activeUserId = user?.id ?? null;
  const accountEpochRef = useRef(0);
  const sequencesRef = useRef({ account: 0, persona: 0, preferences: 0 });
  const pendingRef = useRef(new Set<SaveScope>());
  const selectedTabRef = useRef(activeTab);
  const dirtyScopesRef = useRef({ account: false, persona: false, preferences: false });
  dirtyScopesRef.current = {
    account: accountDirty,
    persona: personaDirty,
    preferences: globalNoteDirty,
  };

  useLayoutEffect(() => {
    const pending = pendingRef.current;
    return () => {
      accountEpochRef.current += 1;
      pending.clear();
    };
  }, []);

  function beginRequest(scope: SaveScope) {
    if (pendingRef.current.has(scope)) return null;
    pendingRef.current.add(scope);
    const epoch = accountEpochRef.current;
    const sequence = ++sequencesRef.current[scope];
    const tab = selectedTabRef.current;
    const isCurrent = () => accountEpochRef.current === epoch && sequencesRef.current[scope] === sequence;
    return {
      isCurrent,
      canShowStatus: () => isCurrent() && selectedTabRef.current === tab,
      finish() {
        if (isCurrent()) pendingRef.current.delete(scope);
      },
    };
  }

  function applyPersona(persona: UserPersona | null, draft: PersonaDraft) {
    setActivePersona(persona);
    setPersonaBaseline(draft);
    setPersonaName(draft.name);
    setPersonaAvatar(draft.avatar);
    setPersonaDesc(draft.description);
  }

  const loadPersonas = async () => {
    if (!activeUserId || !user) return;
    const request = beginRequest('persona');
    if (!request) return;
    setPersonaLoadFailed(false);
    try {
      const list = await api.getPersonas();
      if (!request.isCurrent()) return;
      const safeList = Array.isArray(list) ? list : [];
      setPersonas(safeList);
      const found = safeList.find((p) => p.isDefault) ?? safeList[0] ?? null;
      const name = user.displayName || 'Traveler';
      applyPersona(found, found ? personaDraftFrom(found) : {
        name,
        avatar: name.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase() || 'TR',
        description: `Roleplay persona for @${user.username}.`,
      });
    } catch {
      if (request.isCurrent()) setPersonaLoadFailed(true);
    } finally {
      request.finish();
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setShortcutModeState(getShortcutMode());

    const paramTab = mode === 'page' ? new URLSearchParams(window.location.search).get('tab') : null;
    const tab = isValidTab(paramTab) ? paramTab : initialTab || (user ? 'account' : 'display');
    selectedTabRef.current = tab;
    setActiveTab(tab);
    void loadPersonas();
    // The workspace remounts when the account or open state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, initialTab]);

  const handleShortcutModeChange = (nextMode: ShortcutMode) => {
    setShortcutModeState(nextMode);
    setShortcutMode(nextMode);
  };

  async function runAction(
    scope: SaveScope,
    action: (isCurrent: () => boolean) => Promise<string>,
    fallback: string,
    save = false,
  ) {
    const request = beginRequest(scope);
    if (!request) return;
    setBusyScopes((previous) => [...previous, scope]);
    setAlertMsg(null);
    try {
      const message = await action(request.isCurrent);
      if (!request.canShowStatus()) return;
      setAlertType('success');
      setAlertMsg(message);
      if (save && accountPreferences.audio.soundEffects) {
        playUiCue('save', accountPreferences.audio.voiceVolume);
      }
      if (scope !== 'preferences') onSaved?.();
      const liveDirty = dirtyScopesRef.current;
      const hasOtherUnsavedDrafts =
        (scope !== 'account' && liveDirty.account) ||
        (scope !== 'persona' && liveDirty.persona) ||
        (scope !== 'preferences' && liveDirty.preferences);
      if (save && mode === 'modal' && !hasOtherUnsavedDrafts) onClose?.();
    } catch (err: unknown) {
      if (!request.canShowStatus()) return;
      setAlertType('error');
      setAlertMsg(err instanceof Error ? err.message : fallback);
    } finally {
      if (request.isCurrent()) {
        request.finish();
        setBusyScopes((previous) => previous.filter((busy) => busy !== scope));
      }
    }
  }

  function activateSavedPersona(persona: UserPersona) {
    const active = { ...persona, isDefault: true };
    setPersonas((previous) => {
      const others = previous.map((item) => item.id === active.id ? active : { ...item, isDefault: false });
      return others.some((item) => item.id === active.id) ? others : [...others, active];
    });
    return active;
  }

  const handleSelectDefaultPersona = (persona: UserPersona) => {
    if (!activeUserId || (persona.id === activePersona?.id && persona.isDefault)) return;
    return runAction('persona', async (isCurrent) => {
      await api.setDefaultPersona(persona.id);
      if (isCurrent()) applyPersona(activateSavedPersona(persona), personaDraftFrom(persona));
      return `Switched active persona to ${persona.name}.`;
    }, 'Failed to switch persona.');
  };

  const handleCreateQuickPersona = () => {
    if (!activeUserId || !personaBaseline) return;
    const cleanName = newPersonaName.trim();
    if (!cleanName) {
      setAlertType('error');
      setAlertMsg('New persona name is required.');
      return;
    }
    return runAction('persona', async (isCurrent) => {
      const created = await api.createPersona({
        name: cleanName,
        avatar: (newPersonaGlyph.trim() || cleanName.slice(0, 2)).toUpperCase().slice(0, 4),
        description: newPersonaDesc.trim(),
        isDefault: true,
      });
      if (isCurrent()) {
        applyPersona(activateSavedPersona(created), personaDraftFrom(created));
        setNewPersonaName('');
        setNewPersonaGlyph('OC');
        setNewPersonaDesc('');
        setShowNewPersonaForm(false);
      }
      return `Created and activated persona "${created.name}".`;
    }, 'Failed to create persona.');
  };

  const handleSaveAccount = () => {
    if (!activeUserId || !accountDirty) return;
    const payload = {
      displayName: displayName.trim(),
      username: username.trim().toLowerCase(),
      avatar: avatar.trim() || '👤',
    };
    const usernameCheck = validateUsername(payload.username);
    if (!payload.displayName || !usernameCheck.valid) {
      setAlertType('error');
      setAlertMsg(!usernameCheck.valid ? `${usernameCheck.message}.` : 'Display name is required.');
      return;
    }
    return runAction('account', async (isCurrent) => {
      await updateProfile(payload);
      if (isCurrent()) setAccountBaseline({ displayName, username, avatar });
      return 'Account profile saved.';
    }, 'Failed to save account profile.', true);
  };

  const handleSavePersona = () => {
    if (!activeUserId || !personaDirty) return;
    const payload = {
      name: personaName.trim(),
      avatar: (personaAvatar.trim() || 'TR').toUpperCase(),
      description: personaDesc.trim(),
      isDefault: true,
    };
    if (!payload.name) {
      setAlertType('error');
      setAlertMsg('Persona name is required.');
      return;
    }
    return runAction('persona', async (isCurrent) => {
      const saved = activePersona
        ? await api.updatePersona(activePersona.id, payload)
        : await api.createPersona(payload);
      if (isCurrent()) {
        setActivePersona(activateSavedPersona(saved));
        setPersonaBaseline({ name: personaName, avatar: personaAvatar, description: personaDesc });
      }
      return 'Persona saved.';
    }, 'Failed to save persona.', true);
  };

  const handleSaveGlobalNote = () => {
    if (!globalNoteDirty) return;
    return runAction('preferences', async (isCurrent) => {
      await updateAccountPreferences({ storyDefaults: { globalUserNote: globalNoteDraft } });
      if (isCurrent()) setGlobalNoteDraft((current) => current === globalNoteEdit ? null : current);
      return 'Global user note saved.';
    }, 'Failed to save global user note.', true);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (activeTab === 'account') return handleSaveAccount();
    if (activeTab === 'personas') return handleSavePersona();
    if (activeTab === 'story') return handleSaveGlobalNote();
  };

  const handleTestVoice = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setAlertType('error');
      setAlertMsg('Speech synthesis is not available in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      'Signal lock confirmed. Audio volume and speech pacing are calibrated for your universe.'
    );
    utterance.volume = accountPreferences.audio.voiceVolume;
    utterance.rate = accountPreferences.audio.speechRate;
    setVoicePreviewing(true);
    const done = () => setVoicePreviewing(false);
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  };

  const handleExportJson = () => {
    try {
      const json = exportPreferences();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cai-universe-settings-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setAlertType('success');
      setAlertMsg('Exported settings JSON file.');
    } catch {
      setAlertType('error');
      setAlertMsg('Could not export settings.');
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    return runAction('preferences', async (isCurrent) => {
      const contents = await file.text();
      if (!isCurrent()) return '';
      const result = await importPreferences(contents);
      if (isCurrent() && result.accountUpdated) {
        setGlobalNoteDraft((current) => current === globalNoteEdit ? null : current);
      }
      const parts = [
        result.displayUpdated ? 'display settings' : null,
        result.accountUpdated ? 'chat/story/audio preferences' : null,
      ].filter(Boolean);
      return `Imported ${parts.join(' and ')} successfully.`;
    }, 'Invalid settings file.');
  };

  const handleResetAll = () => runAction('preferences', async (isCurrent) => {
    await resetAllPreferences();
    if (isCurrent()) setGlobalNoteDraft((current) => current === globalNoteEdit ? null : current);
    return 'Reset all preferences to auto-detected defaults.';
  }, 'Failed to reset preferences.');

  const handleClearCache = () => {
    clearLocalUiCache();
    setAlertType('success');
    setAlertMsg('Cleared cached UI preferences (session & saved settings preserved).');
  };

  const syncLabel =
    syncStatus === 'saving'
      ? 'Syncing...'
      : syncStatus === 'synced'
        ? 'Synced to account'
        : syncStatus === 'error'
          ? 'Sync error'
          : 'Saved on device';

  const authProviderLabel =
    user?.authProvider === 'google'
      ? 'Google OAuth'
      : user?.authProvider === 'facebook'
        ? 'Facebook OAuth'
        : 'Email & Password';

  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Recently';

  const headerMeta = (
    <div className="settings-header-meta">
      <span className="settings-spec-chip" title={deviceProfile.summary}>
        <i className="ph-light ph-desktop" aria-hidden="true" />
        <span>{deviceProfile.resolutionLabel} · {effectiveSettings.uiScalePercent}% · {effectiveSettings.renderQuality}</span>
      </span>
      <span className="settings-sync-pill" data-status={syncStatus} title={lastSyncError || undefined}>{syncLabel}</span>
      {mode === 'modal' && onClose && (
        <button type="button" className="settings-modal-close" id="settingsModalCloseBtn" aria-label="Close Settings" onClick={onClose}>
          <i className="ph-light ph-x" aria-hidden="true" />
        </button>
      )}
    </div>
  );
  const settingsDescription = 'Identity, adaptive display scaling, chat reader, AI defaults & audio';

  return (
    <div className="settings-workspace">
      {mode === 'page' ? (
        <WorkspaceHeader variant="inset" title="Settings" titleId="settingsModalTitle" description={settingsDescription} actions={headerMeta} />
      ) : (
        <header className="settings-modal-header">
          <div className="settings-modal-title-group">
            <span className="settings-modal-icon" aria-hidden="true">
              <i className="ph-light ph-gear" aria-hidden="true" />
            </span>
            <div>
              <h2 className="settings-modal-title" id="settingsModalTitle">Settings</h2>
              <p className="settings-modal-subtitle">{settingsDescription}</p>
            </div>
          </div>
          {headerMeta}
        </header>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(next) => {
          selectedTabRef.current = next;
          setActiveTab(next);
          setAlertMsg(null);
        }}
        idPrefix={`settings-${mode}`}
      >
        <form
          onSubmit={handleSubmit}
          noValidate
          style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}
        >
          <div className="settings-hub-grid">
            <TabList
              orientation="vertical"
              responsiveHorizontalQuery={SETTINGS_TABS_HORIZONTAL_MEDIA_QUERY}
              className="settings-nav-rail"
              aria-label="Settings sections"
            >
              {NAV_GROUPS.map((group) => (
                <React.Fragment key={group.label}>
                  <span className="settings-nav-group-label">{group.label}</span>
                  {group.items.map((item) => (
                    <Tab
                      key={item.id}
                      value={item.id}
                      className={`settings-nav-tab${activeTab === item.id ? ' active' : ''}`}
                    >
                      <i className={item.icon} aria-hidden="true" />
                      <span>{item.label}</span>
                    </Tab>
                  ))}
                </React.Fragment>
              ))}

              <div className="settings-nav-spacer" />

              <div className="settings-nav-device-card">
                <span className="settings-nav-device-title">Detected Display</span>
                <span className="settings-nav-device-line">
                  {deviceProfile.physicalWidth} × {deviceProfile.physicalHeight} px
                </span>
                <span className="settings-nav-device-line">
                  DPR {deviceProfile.specs.devicePixelRatio}× · {effectiveSettings.viewportLayout}
                </span>
              </div>
            </TabList>

            <div className="settings-content-pane">
              {alertMsg && (
                <div
                  className={`settings-modal-alert ${alertType}`}
                  role={alertType === 'error' ? 'alert' : 'status'}
                >
                  {alertMsg}
                </div>
              )}

              {/* ACCOUNT TAB */}
              <TabPanel value="account" className="settings-modal-panel">
                {!user ? (
                  <div className="settings-modal-guest">
                    <span className="settings-modal-icon" aria-hidden="true" style={{ width: 48, height: 48, fontSize: '1.45rem' }}>
                      <i className="ph-light ph-user-circle" aria-hidden="true" />
                    </span>
                    <p>
                      Sign in to sync your display name, avatar, username handle, personas, and roleplay defaults across
                      devices. Display, Chat, Story, Audio, and Shortcut settings already save automatically on this
                      device.
                    </p>
                    <Link
                      href={`/auth?mode=signin&return=${encodeURIComponent(pathname || '/')}`}
                      className="btn-island"
                      onClick={onClose}
                    >
                      <span>Sign In / Register</span>
                      <span className="btn-island-icon" aria-hidden="true">
                        <i className="ph-light ph-arrow-right" aria-hidden="true" />
                      </span>
                    </Link>
                  </div>
                ) : (
                  <div className="settings-section">
                    <div className="settings-section-head">
                      <div>
                        <h3>Account Identity</h3>
                        <p>Public profile portrait, callsign, handle, and session metadata.</p>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm whitespace-nowrap shrink-0"
                        style={{ color: '#fca5a5', borderColor: 'rgba(248, 113, 113, 0.35)' }}
                        onClick={() => {
                          logout();
                          onClose?.();
                        }}
                      >
                        <i className="ph-light ph-sign-out" aria-hidden="true" />
                        <span>Sign Out</span>
                      </button>
                    </div>

                    <div className="settings-card">
                      <span className="settings-card-title">Account Avatar</span>
                      <AvatarUploader
                        currentAvatar={avatar}
                        onAvatarChange={setAvatar}
                        disabled={isSaving}
                      />
                    </div>

                    <div className="settings-card">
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
                            maxLength={USERNAME_MAX_LENGTH}
                            required
                          />
                          <span className="settings-modal-hint">
                            3–{USERNAME_MAX_LENGTH} letters, numbers, underscores, dashes, or dots.
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="settings-card">
                      <span className="settings-card-title">Account Details</span>
                      <div className="settings-telemetry-grid">
                        <div className="settings-telemetry-item">
                          <span className="settings-telemetry-label">Role</span>
                          <span className="settings-telemetry-value">
                            {user.role === 'admin' ? 'Administrator' : 'Member'}
                          </span>
                        </div>
                        <div className="settings-telemetry-item">
                          <span className="settings-telemetry-label">Authentication</span>
                          <span className="settings-telemetry-value">{authProviderLabel}</span>
                        </div>
                        <div className="settings-telemetry-item">
                          <span className="settings-telemetry-label">Member Since</span>
                          <span className="settings-telemetry-value">{memberSince}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </TabPanel>

              {/* PERSONAS TAB */}
              <TabPanel value="personas" className="settings-modal-panel">
                {!user ? (
                  <div className="settings-modal-guest">
                    <span className="settings-modal-icon" aria-hidden="true" style={{ width: 48, height: 48, fontSize: '1.45rem' }}>
                      <i className="ph-light ph-identification-card" aria-hidden="true" />
                    </span>
                    <p>Sign in to create and switch between roleplay personas across characters and stories.</p>
                    <Link
                      href={`/auth?mode=signin&return=${encodeURIComponent(pathname || '/')}`}
                      className="btn-island"
                      onClick={onClose}
                    >
                      <span>Sign In / Register</span>
                      <span className="btn-island-icon" aria-hidden="true">
                        <i className="ph-light ph-arrow-right" aria-hidden="true" />
                      </span>
                    </Link>
                  </div>
                ) : (
                  <div className="settings-section">
                    <div className="settings-section-head">
                      <div>
                        <h3>Roleplay Personas</h3>
                        <p>Choose your active persona and edit how AI characters perceive you.</p>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={personaBusy || !personaBaseline}
                        onClick={() => setShowNewPersonaForm((v) => !v)}
                      >
                        <i className={showNewPersonaForm ? 'ph-light ph-x' : 'ph-light ph-plus'} aria-hidden="true" />
                        <span>{showNewPersonaForm ? 'Cancel New' : 'New Persona'}</span>
                      </button>
                    </div>

                    {personaLoadFailed && (
                      <div className="settings-action-row">
                        <span role="alert">Could not load personas.</span>
                        <button type="button" className="btn-secondary btn-sm" onClick={loadPersonas}>
                          Retry
                        </button>
                      </div>
                    )}

                    {showNewPersonaForm && (
                      <div className="settings-card">
                        <span className="settings-card-title">Quick Create Persona</span>
                        <div className="settings-modal-grid">
                          <div className="settings-modal-field">
                            <label htmlFor="settingsNewPersonaName">Name</label>
                            <input
                              id="settingsNewPersonaName"
                              disabled={personaBusy}
                              type="text"
                              value={newPersonaName}
                              onChange={(e) => setNewPersonaName(e.target.value)}
                              maxLength={50}
                              placeholder="e.g. Midnight Detective"
                            />
                          </div>
                          <div className="settings-modal-field">
                            <label htmlFor="settingsNewPersonaGlyph">Glyph</label>
                            <input
                              id="settingsNewPersonaGlyph"
                              disabled={personaBusy}
                              type="text"
                              value={newPersonaGlyph}
                              onChange={(e) => setNewPersonaGlyph(e.target.value)}
                              maxLength={4}
                              style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}
                            />
                          </div>
                        </div>
                        <div className="settings-modal-field">
                          <label htmlFor="settingsNewPersonaDesc">Traits &amp; Backstory</label>
                          <textarea
                            id="settingsNewPersonaDesc"
                            disabled={personaBusy}
                            rows={3}
                            value={newPersonaDesc}
                            onChange={(e) => setNewPersonaDesc(e.target.value)}
                            placeholder="Appearance, tone, quirks, or secrets characters should know."
                          />
                        </div>
                        <div className="settings-action-row">
                          <button
                            type="button"
                            className="btn-island btn-sm"
                            disabled={personaBusy || !personaBaseline}
                            onClick={handleCreateQuickPersona}
                          >
                            Create &amp; Set Active
                          </button>
                        </div>
                      </div>
                    )}

                    {personas.length > 0 && (
                      <div className="settings-card">
                        <span className="settings-card-title">Switch Active Persona</span>
                        <div className="settings-persona-grid">
                          {personas.map((persona) => {
                            const selected = activePersona?.id === persona.id;
                            return (
                              <button
                                key={persona.id}
                                type="button"
                                className={`settings-persona-card${selected ? ' active' : ''}`}
                                disabled={personaBusy}
                                onClick={() => handleSelectDefaultPersona(persona)}
                              >
                                <span className="settings-persona-glyph">{persona.avatar || 'TR'}</span>
                                <span style={{ minWidth: 0, flex: 1 }}>
                                  <strong style={{ display: 'block', fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {persona.name}
                                  </strong>
                                  <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                                    {persona.isDefault ? 'Default active' : 'Click to activate'}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="settings-card">
                      <span className="settings-card-title">Edit Active Persona</span>
                      <div className="settings-modal-grid">
                        <div className="settings-modal-field">
                          <label htmlFor="settingsPersonaName">Persona Name</label>
                          <input
                            id="settingsPersonaName"
                            disabled={!personaBaseline || personaBusy}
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
                            disabled={!personaBaseline || personaBusy}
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
                          disabled={!personaBaseline || personaBusy}
                          rows={4}
                          value={personaDesc}
                          onChange={(e) => setPersonaDesc(e.target.value)}
                          placeholder="Describe who you are in roleplay scenes so AI characters adapt naturally."
                        />
                        <span className="settings-modal-hint" style={{ textAlign: 'right' }}>
                          {personaDesc.length} chars
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </TabPanel>

              {/* DISPLAY & HIGH-RES TAB */}
              <TabPanel value="display" className="settings-modal-panel">
                <SettingsDisplayPanel />
              </TabPanel>

              {/* CHAT & READING TAB */}
              <TabPanel value="chat" className="settings-modal-panel">
                <SettingsChatPanel />
              </TabPanel>

              {/* STORY & AI DEFAULTS TAB */}
              <TabPanel value="story" className="settings-modal-panel">
                <SettingsStoryPanel
                  globalNoteDraft={globalNoteDraft}
                  onGlobalNoteDraftChange={(value) => setGlobalNoteDraft({ value })}
                />
              </TabPanel>

              {/* VOICE & AUDIO TAB */}
              <TabPanel value="audio" className="settings-modal-panel">
                <div className="settings-section">
                  <div className="settings-section-head">
                    <div>
                      <h3>Voice &amp; Audio</h3>
                      <p>Configure default narration playback, volume, pacing, and subtle UI sound cues.</p>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={voicePreviewing}
                      onClick={handleTestVoice}
                    >
                      <i className="ph-light ph-play" aria-hidden="true" />
                      <span>{voicePreviewing ? 'Playing...' : 'Test Voice Sample'}</span>
                    </button>
                  </div>

                  <div className="settings-card">
                    <div className="settings-toggle-row">
                      <div className="settings-toggle-copy">
                        <strong>Auto-Play Character Voice</strong>
                        <span>Automatically narrate new character replies when entering a chat.</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label="Auto-play character voice"
                        aria-checked={accountPreferences.audio.autoTTS}
                        className="settings-switch"
                        onClick={() =>
                          updateAccountPreferences({
                            audio: { autoTTS: !accountPreferences.audio.autoTTS },
                          })
                        }
                      >
                        <span className="settings-switch-thumb" />
                      </button>
                    </div>

                    <div className="settings-toggle-row">
                      <div className="settings-toggle-copy">
                        <strong>Subtle UI Sound Effects</strong>
                        <span>Play gentle synthesized chimes when sending messages, receiving replies, or saving.</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label="Subtle UI sound effects"
                        aria-checked={accountPreferences.audio.soundEffects}
                        className="settings-switch"
                        onClick={() => {
                          const next = !accountPreferences.audio.soundEffects;
                          updateAccountPreferences({ audio: { soundEffects: next } });
                          if (next) playUiCue('save', accountPreferences.audio.voiceVolume);
                        }}
                      >
                        <span className="settings-switch-thumb" />
                      </button>
                    </div>
                  </div>

                  <div className="settings-card">
                    <span className="settings-card-title">Voice Playback Volume</span>
                    <div className="settings-slider-wrap">
                      <input
                        id="settingsVoiceVolume"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        className="settings-slider"
                        aria-label="Voice playback volume"
                        value={accountPreferences.audio.voiceVolume}
                        onChange={(e) =>
                          updateAccountPreferences({
                            audio: { voiceVolume: Number(e.target.value) },
                          })
                        }
                      />
                      <span className="settings-slider-value">
                        {Math.round(accountPreferences.audio.voiceVolume * 100)}%
                      </span>
                    </div>
                  </div>

                  <div className="settings-card">
                    <span className="settings-card-title">Speech Rate</span>
                    <div className="settings-option-grid" role="group" aria-label="Speech rate">
                      {SPEECH_RATE_OPTIONS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          className="settings-option-card"
                          aria-pressed={accountPreferences.audio.speechRate === rate}
                          onClick={() => updateAccountPreferences({ audio: { speechRate: rate } })}
                        >
                          <span>{rate}×</span>
                          <span className="settings-option-sub">
                            {rate === 0.8
                              ? 'Slow'
                              : rate === 0.9
                                ? 'Relaxed'
                                : rate === 1
                                  ? 'Natural pace'
                                  : rate === 1.1
                                    ? 'Brisk'
                                    : 'Fast'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </TabPanel>

              {/* SHORTCUTS & DATA TAB */}
              <TabPanel value="shortcuts" className="settings-modal-panel">
                <div className="settings-section">
                  <div className="settings-section-head">
                    <div>
                      <h3>Keyboard Shortcuts &amp; Data</h3>
                      <p>Control navigation keys, export/import your configuration, or reset defaults.</p>
                    </div>
                  </div>

                  <div className="settings-card" role="group" aria-labelledby="shortcutsModeHeading">
                    <span id="shortcutsModeHeading" className="settings-card-title">
                      Keyboard Shortcuts Mode
                    </span>
                    <div className="settings-option-grid settings-option-grid--3">
                      {SHORTCUT_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={shortcutMode === opt.value}
                          className="settings-option-card"
                          onClick={() => handleShortcutModeChange(opt.value)}
                        >
                          <span>{opt.label}</span>
                          <span className="settings-option-sub">{opt.description}</span>
                        </button>
                      ))}
                    </div>

                    <div className="settings-kbd-grid" style={{ marginTop: 4 }}>
                      {KEYBINDING_ROWS.map((row) => (
                        <div key={row.label} className="settings-kbd-row">
                          <span>{row.label}</span>
                          <kbd>{row.keys}</kbd>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="settings-card">
                    <span className="settings-card-title">Backup &amp; Portability</span>
                    <p className="settings-card-desc">
                      Export both device display preferences and account roleplay settings as JSON to back up or move
                      to another workstation.
                    </p>
                    <div className="settings-action-row">
                      <button type="button" className="btn-secondary btn-sm" onClick={handleExportJson}>
                        <i className="ph-light ph-download-simple" aria-hidden="true" />
                        <span>Export Settings JSON</span>
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => importFileInputRef.current?.click()}
                      >
                        <i className="ph-light ph-upload-simple" aria-hidden="true" />
                        <span>Import Settings JSON</span>
                      </button>
                      <input
                        ref={importFileInputRef}
                        type="file"
                        accept="application/json,.json"
                        className="sr-only"
                        aria-label="Import settings JSON file"
                        onChange={handleImportFile}
                      />
                    </div>
                  </div>

                  <div className="settings-card settings-danger-card">
                    <span className="settings-card-title">Reset &amp; Cache</span>
                    <p className="settings-card-desc">
                      Clear temporary UI state or snap every display, chat, story, and audio control back to
                      auto-detected defaults.
                    </p>
                    <div className="settings-action-row">
                      <button type="button" className="btn-secondary btn-sm" onClick={handleClearCache}>
                        <i className="ph-light ph-broom" aria-hidden="true" />
                        <span>Clear Local UI Cache</span>
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        style={{ color: '#fca5a5', borderColor: 'rgba(248, 113, 113, 0.4)' }}
                        disabled={preferencesBusy}
                        onClick={handleResetAll}
                      >
                        <i className="ph-light ph-arrow-counter-clockwise" aria-hidden="true" />
                        <span>Reset All to Auto Defaults</span>
                      </button>
                    </div>
                  </div>
                </div>
              </TabPanel>
            </div>
          </div>

          <footer className="settings-modal-footer">
            <div className="settings-modal-footer-links">
              <Link href="/personas" className="settings-modal-link" onClick={onClose}>
                <i className="ph-light ph-identification-card" aria-hidden="true" />
                <span>All Personas</span>
              </Link>
              <Link href="/profile" className="settings-modal-link" onClick={onClose}>
                <i className="ph-light ph-user" aria-hidden="true" />
                <span>Profile</span>
              </Link>
              {mode === 'modal' && (
                <Link href="/settings" className="settings-modal-link" onClick={onClose}>
                  <i className="ph-light ph-arrow-square-out" aria-hidden="true" />
                  <span>Full Page</span>
                </Link>
              )}
              <span className="settings-modal-hint">Display &amp; toggles apply immediately</span>
            </div>

            <div className="settings-modal-footer-actions">
              {mode === 'modal' && onClose && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '8px 14px', borderRadius: 9, fontSize: '0.82rem' }}
                  onClick={onClose}
                >
                  Close
                </button>
              )}
              <button
                type="submit"
                className="btn-island"
                disabled={isSaving || !canSave}
                style={{ padding: '7px 14px', fontSize: '0.82rem', opacity: isSaving || !canSave ? 0.6 : 1 }}
              >
                <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
                <span className="btn-island-icon" aria-hidden="true">
                  <i className="ph-light ph-check" aria-hidden="true" />
                </span>
              </button>
            </div>
          </footer>
        </form>
      </Tabs>
    </div>
  );
}
