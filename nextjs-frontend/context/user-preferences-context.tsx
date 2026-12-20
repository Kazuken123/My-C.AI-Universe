'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { readDeviceSpecs } from '@/lib/device-specs';
import {
  ACCOUNT_PREFERENCES_STORAGE_KEY,
  DEFAULT_ACCOUNT_PREFERENCES,
  DEFAULT_DISPLAY_PREFERENCES,
  DISPLAY_PREFERENCES_STORAGE_KEY,
  detectDeviceProfile,
  mergeAccountPreferences,
  normalizeAccountPreferences,
  normalizeDisplayPreferences,
  parsePreferencesImport,
  resolveEffectiveDisplaySettings,
  serializePreferencesExport,
  type AccountPreferences,
  type AccountPreferencesPatch,
  type DeviceProfile,
  type DisplayPreferences,
  type EffectiveDisplaySettings,
} from '../../shared/domain/user-preferences.js';

export const DISPLAY_QUALITY_CHANGE_EVENT = 'cai:display-quality-change';

export type SyncStatus = 'local' | 'saving' | 'synced' | 'error';

const DEFAULT_DEVICE_PROFILE: DeviceProfile = detectDeviceProfile();
const DEFAULT_DISPLAY_COPY: DisplayPreferences = { ...DEFAULT_DISPLAY_PREFERENCES };
const DEFAULT_ACCOUNT_COPY: AccountPreferences = normalizeAccountPreferences(DEFAULT_ACCOUNT_PREFERENCES, {
  isAdmin: true,
});
const DEFAULT_EFFECTIVE: EffectiveDisplaySettings = resolveEffectiveDisplaySettings(
  DEFAULT_DISPLAY_COPY,
  DEFAULT_ACCOUNT_COPY,
  DEFAULT_DEVICE_PROFILE
);

export interface UserPreferencesContextValue {
  deviceProfile: DeviceProfile;
  displayPreferences: DisplayPreferences;
  accountPreferences: AccountPreferences;
  effectiveSettings: EffectiveDisplaySettings;
  syncStatus: SyncStatus;
  lastSyncError: string | null;
  hydrated: boolean;
  updateDisplayPreferences: (patch: Partial<DisplayPreferences>) => void;
  updateAccountPreferences: (patch: AccountPreferencesPatch, options?: { skipRemote?: boolean }) => Promise<void>;
  redetectHardware: (applyAuto?: boolean) => DeviceProfile;
  resetAllPreferences: () => Promise<void>;
  exportPreferences: () => string;
  importPreferences: (jsonText: string) => Promise<{ displayUpdated: boolean; accountUpdated: boolean }>;
  clearLocalUiCache: () => void;
}

const SAFE_DEFAULT_CONTEXT: UserPreferencesContextValue = {
  deviceProfile: DEFAULT_DEVICE_PROFILE,
  displayPreferences: DEFAULT_DISPLAY_COPY,
  accountPreferences: DEFAULT_ACCOUNT_COPY,
  effectiveSettings: DEFAULT_EFFECTIVE,
  syncStatus: 'local',
  lastSyncError: null,
  hydrated: false,
  updateDisplayPreferences: () => {},
  updateAccountPreferences: async () => {},
  redetectHardware: () => DEFAULT_DEVICE_PROFILE,
  resetAllPreferences: async () => {},
  exportPreferences: () => serializePreferencesExport({ display: DEFAULT_DISPLAY_COPY, account: DEFAULT_ACCOUNT_COPY }),
  importPreferences: async () => ({ displayUpdated: false, accountUpdated: false }),
  clearLocalUiCache: () => {},
};

const UserPreferencesContext = createContext<UserPreferencesContextValue>(SAFE_DEFAULT_CONTEXT);

function readJsonStorage<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function applyEffectiveSettingsToDom(
  effective: EffectiveDisplaySettings,
  prevRenderQualityRef: React.MutableRefObject<string | null>
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--atlas-root-font-size', `${effective.rootFontSizePx}px`);
  root.style.setProperty('--atlas-container-max', effective.containerMaxWidth);
  root.style.setProperty('--atlas-sidebar-width', `${effective.sidebarWidthPx}px`);
  root.style.setProperty('--atlas-card-min-width', `${effective.cardMinWidthPx}px`);
  root.style.setProperty('--atlas-reading-width', `${effective.readingWidthRem}rem`);
  root.style.setProperty('--atlas-chat-font-size', `${effective.chatFontSizeRem}rem`);
  root.style.setProperty('--atlas-chat-line-height', String(effective.chatLineHeight));
  root.style.setProperty('--atlas-chat-prose-font', effective.chatProseFont);

  root.dataset.renderQuality = effective.renderQuality;
  root.dataset.surfaceEffects = effective.surfaceEffects;
  root.dataset.uiDensity = effective.interfaceDensity;
  root.dataset.chatStyle = effective.chatStyle;
  root.dataset.showExpressions = effective.showExpressionBadges ? 'true' : 'false';
  root.dataset.viewportLayout = effective.viewportLayout;

  if (prevRenderQualityRef.current !== effective.renderQuality) {
    prevRenderQualityRef.current = effective.renderQuality;
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(DISPLAY_QUALITY_CHANGE_EVENT, {
          detail: { renderQuality: effective.renderQuality },
        })
      );
    }
  }
}

export function UserPreferencesProvider({ children }: { children: React.ReactNode }) {
  const { user, updatePreferences: saveRemotePreferences } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [deviceProfile, setDeviceProfile] = useState<DeviceProfile>(DEFAULT_DEVICE_PROFILE);
  const [displayPreferences, setDisplayPreferences] = useState<DisplayPreferences>(DEFAULT_DISPLAY_COPY);
  const [accountPreferences, setAccountPreferences] = useState<AccountPreferences>(DEFAULT_ACCOUNT_COPY);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const prevRenderQualityRef = useRef<string | null>(null);
  const lastSyncedUserIdRef = useRef<string | null>(null);
  const accountPrefsRef = useRef<AccountPreferences>(accountPreferences);
  accountPrefsRef.current = accountPreferences;

  // Initial client hydration: detect hardware specs & load local preferences
  useEffect(() => {
    const specs = readDeviceSpecs();
    setDeviceProfile(detectDeviceProfile(specs));

    const storedDisplay = readJsonStorage<unknown>(DISPLAY_PREFERENCES_STORAGE_KEY);
    if (storedDisplay) {
      setDisplayPreferences(normalizeDisplayPreferences(storedDisplay));
    }

    const storedAccount = readJsonStorage<unknown>(ACCOUNT_PREFERENCES_STORAGE_KEY);
    if (storedAccount) {
      const normalized = normalizeAccountPreferences(storedAccount, { isAdmin: true });
      setAccountPreferences(normalized);
      accountPrefsRef.current = normalized;
    }

    setHydrated(true);
  }, []);

  // Re-detect display specs when window moves across monitors or resizes (debounced 180ms)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setDeviceProfile(detectDeviceProfile(readDeviceSpecs()));
      }, 180);
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Sync account-scoped preferences when user signs in (device-local display prefs stay untouched)
  useEffect(() => {
    if (!hydrated) return;
    if (!user?.id) {
      lastSyncedUserIdRef.current = null;
      setSyncStatus('local');
      setLastSyncError(null);
      return;
    }

    if (user.preferences) {
      const mergedFromServer = normalizeAccountPreferences(user.preferences, { isAdmin });
      setAccountPreferences(mergedFromServer);
      accountPrefsRef.current = mergedFromServer;
      writeJsonStorage(ACCOUNT_PREFERENCES_STORAGE_KEY, mergedFromServer);
      if (lastSyncedUserIdRef.current !== user.id) {
        lastSyncedUserIdRef.current = user.id;
      }
      setSyncStatus('synced');
      setLastSyncError(null);
    }
  }, [hydrated, user?.id, user?.preferences, isAdmin]);

  const effectiveSettings = useMemo(
    () => resolveEffectiveDisplaySettings(displayPreferences, accountPreferences, deviceProfile),
    [displayPreferences, accountPreferences, deviceProfile]
  );

  // Apply CSS custom properties & data attributes whenever resolved settings change
  useEffect(() => {
    if (!hydrated) return;
    applyEffectiveSettingsToDom(effectiveSettings, prevRenderQualityRef);
  }, [hydrated, effectiveSettings]);

  const updateDisplayPreferences = useCallback((patch: Partial<DisplayPreferences>) => {
    setDisplayPreferences((prev) => {
      const next = normalizeDisplayPreferences({ ...prev, ...patch });
      writeJsonStorage(DISPLAY_PREFERENCES_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const updateAccountPreferences = useCallback(
    async (patch: AccountPreferencesPatch, options?: { skipRemote?: boolean }) => {
      const next = mergeAccountPreferences(accountPrefsRef.current, patch, { isAdmin });
      accountPrefsRef.current = next;
      setAccountPreferences(next);
      writeJsonStorage(ACCOUNT_PREFERENCES_STORAGE_KEY, next);

      if (!user?.id || options?.skipRemote) {
        setSyncStatus(user?.id ? 'synced' : 'local');
        setLastSyncError(null);
        return;
      }

      setSyncStatus('saving');
      setLastSyncError(null);
      try {
        await saveRemotePreferences(patch);
        setSyncStatus('synced');
      } catch (err: unknown) {
        setSyncStatus('error');
        setLastSyncError(err instanceof Error ? err.message : 'Could not sync preferences to account.');
      }
    },
    [isAdmin, saveRemotePreferences, user?.id]
  );

  const redetectHardware = useCallback((applyAuto = false): DeviceProfile => {
    const profile = detectDeviceProfile(readDeviceSpecs({ freshGpu: true }));
    setDeviceProfile(profile);
    if (applyAuto) {
      const autoDisplay = normalizeDisplayPreferences({
        ...DEFAULT_DISPLAY_PREFERENCES,
        interfaceDensity: profile.recommended.interfaceDensity,
      });
      setDisplayPreferences(autoDisplay);
      writeJsonStorage(DISPLAY_PREFERENCES_STORAGE_KEY, autoDisplay);
    }
    return profile;
  }, []);

  const resetAllPreferences = useCallback(async () => {
    const profile = detectDeviceProfile(readDeviceSpecs({ freshGpu: true }));
    setDeviceProfile(profile);
    const defaultDisplay = normalizeDisplayPreferences({
      ...DEFAULT_DISPLAY_PREFERENCES,
      interfaceDensity: profile.recommended.interfaceDensity,
    });
    setDisplayPreferences(defaultDisplay);
    writeJsonStorage(DISPLAY_PREFERENCES_STORAGE_KEY, defaultDisplay);

    const defaultAccount = normalizeAccountPreferences(DEFAULT_ACCOUNT_PREFERENCES, { isAdmin });
    accountPrefsRef.current = defaultAccount;
    setAccountPreferences(defaultAccount);
    writeJsonStorage(ACCOUNT_PREFERENCES_STORAGE_KEY, defaultAccount);

    if (user?.id) {
      setSyncStatus('saving');
      setLastSyncError(null);
      try {
        await saveRemotePreferences(defaultAccount);
        setSyncStatus('synced');
      } catch (err: unknown) {
        setSyncStatus('error');
        setLastSyncError(err instanceof Error ? err.message : 'Failed to reset remote preferences.');
      }
    } else {
      setSyncStatus('local');
    }
  }, [isAdmin, saveRemotePreferences, user?.id]);

  const exportPreferences = useCallback(() => {
    return serializePreferencesExport({
      display: displayPreferences,
      account: accountPreferences,
    });
  }, [displayPreferences, accountPreferences]);

  const importPreferences = useCallback(
    async (jsonText: string) => {
      const imported = parsePreferencesImport(jsonText);
      let displayUpdated = false;
      let accountUpdated = false;

      if (imported.display) {
        setDisplayPreferences(imported.display);
        writeJsonStorage(DISPLAY_PREFERENCES_STORAGE_KEY, imported.display);
        displayUpdated = true;
      }

      if (imported.account) {
        const sanitizedAccount = normalizeAccountPreferences(imported.account, { isAdmin });
        accountPrefsRef.current = sanitizedAccount;
        setAccountPreferences(sanitizedAccount);
        writeJsonStorage(ACCOUNT_PREFERENCES_STORAGE_KEY, sanitizedAccount);
        accountUpdated = true;

        if (user?.id) {
          setSyncStatus('saving');
          setLastSyncError(null);
          try {
            await saveRemotePreferences(sanitizedAccount);
            setSyncStatus('synced');
          } catch (err: unknown) {
            setSyncStatus('error');
            setLastSyncError(err instanceof Error ? err.message : 'Imported locally, but account sync failed.');
          }
        }
      }

      return { displayUpdated, accountUpdated };
    },
    [isAdmin, saveRemotePreferences, user?.id]
  );

  const clearLocalUiCache = useCallback(() => {
    if (typeof window === 'undefined') return;
    const preserveKeys = new Set([
      'cai_auth_token',
      'auth_token',
      DISPLAY_PREFERENCES_STORAGE_KEY,
      ACCOUNT_PREFERENCES_STORAGE_KEY,
    ]);
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && !preserveKeys.has(key) && (key.startsWith('cai_') || key.startsWith('ambient_motion'))) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const value = useMemo<UserPreferencesContextValue>(
    () => ({
      deviceProfile,
      displayPreferences,
      accountPreferences,
      effectiveSettings,
      syncStatus,
      lastSyncError,
      hydrated,
      updateDisplayPreferences,
      updateAccountPreferences,
      redetectHardware,
      resetAllPreferences,
      exportPreferences,
      importPreferences,
      clearLocalUiCache,
    }),
    [
      deviceProfile,
      displayPreferences,
      accountPreferences,
      effectiveSettings,
      syncStatus,
      lastSyncError,
      hydrated,
      updateDisplayPreferences,
      updateAccountPreferences,
      redetectHardware,
      resetAllPreferences,
      exportPreferences,
      importPreferences,
      clearLocalUiCache,
    ]
  );

  return (
    <UserPreferencesContext.Provider value={value}>
      {children}
    </UserPreferencesContext.Provider>
  );
}

export function useUserPreferences(): UserPreferencesContextValue {
  return useContext(UserPreferencesContext);
}
