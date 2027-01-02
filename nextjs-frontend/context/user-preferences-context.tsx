'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { getAuthToken } from '@/lib/auth';
import { readDeviceSpecs } from '@/lib/device-specs';
import {
  ACCOUNT_PREFERENCES_STORAGE_KEY,
  DEFAULT_ACCOUNT_PREFERENCES,
  DEFAULT_DISPLAY_PREFERENCES,
  DISPLAY_PREFERENCES_STORAGE_KEY,
  detectDeviceProfile,
  getAccountPreferencesStorageKey,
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

function removeStorageKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors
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
  const { user, token: authToken, updatePreferences: saveRemotePreferences } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [deviceProfile, setDeviceProfile] = useState<DeviceProfile>(DEFAULT_DEVICE_PROFILE);
  const [displayPreferences, setDisplayPreferences] = useState<DisplayPreferences>(DEFAULT_DISPLAY_COPY);
  const [accountPreferences, setAccountPreferences] = useState<AccountPreferences>(DEFAULT_ACCOUNT_COPY);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const prevRenderQualityRef = useRef<string | null>(null);
  const lastSyncedUserIdRef = useRef<string | null>(null);
  const activeUserIdRef = useRef<string | null>(user?.id ?? null);
  const accountScopeEpochRef = useRef<number>(0);
  const mutationEpochRef = useRef<number>(0);
  const pendingRemoteWritesRef = useRef<number>(0);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const accountPrefsRef = useRef<AccountPreferences>(accountPreferences);

  const currentUserId = user?.id ?? null;
  const resolvedRenderAccountPreferences = useMemo<AccountPreferences>(() => {
    if (!hydrated) return accountPreferences;
    if (activeUserIdRef.current !== currentUserId) {
      if (!currentUserId) {
        const storedGuest = readJsonStorage<unknown>(getAccountPreferencesStorageKey(null));
        return normalizeAccountPreferences(storedGuest || DEFAULT_ACCOUNT_PREFERENCES, { isAdmin: false });
      }
      if (user?.preferences) {
        return normalizeAccountPreferences(user.preferences, { isAdmin });
      }
      const storedUser = readJsonStorage<unknown>(getAccountPreferencesStorageKey(currentUserId));
      return normalizeAccountPreferences(storedUser || DEFAULT_ACCOUNT_PREFERENCES, { isAdmin });
    }
    return accountPreferences;
  }, [hydrated, currentUserId, user?.preferences, isAdmin, accountPreferences]);

  accountPrefsRef.current = resolvedRenderAccountPreferences;

  // Initial client hydration: detect hardware specs & load device-local + scoped preferences
  useEffect(() => {
    const specs = readDeviceSpecs();
    setDeviceProfile(detectDeviceProfile(specs));

    const storedDisplay = readJsonStorage<unknown>(DISPLAY_PREFERENCES_STORAGE_KEY);
    if (storedDisplay) {
      setDisplayPreferences(normalizeDisplayPreferences(storedDisplay));
    }

    // Quarantine legacy unscoped account preferences key so prior users never leak to guests/other users
    removeStorageKey(ACCOUNT_PREFERENCES_STORAGE_KEY);

    const initialUserId = user?.id ?? null;
    activeUserIdRef.current = initialUserId;
    const storedAccount = readJsonStorage<unknown>(getAccountPreferencesStorageKey(initialUserId));
    if (storedAccount) {
      const normalized = normalizeAccountPreferences(storedAccount, { isAdmin: Boolean(initialUserId && isAdmin) });
      setAccountPreferences(normalized);
      accountPrefsRef.current = normalized;
    }

    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Sync account-scoped preferences when user signs in, switches, or logs out
  useEffect(() => {
    if (!hydrated) return;
    const nextUserId = user?.id ?? null;
    const identityChanged = activeUserIdRef.current !== nextUserId;
    if (identityChanged) {
      activeUserIdRef.current = nextUserId;
      accountScopeEpochRef.current += 1;
    }

    if (!nextUserId) {
      const storedGuest = readJsonStorage<unknown>(getAccountPreferencesStorageKey(null));
      const nextGuest = normalizeAccountPreferences(storedGuest || DEFAULT_ACCOUNT_PREFERENCES, { isAdmin: false });
      accountPrefsRef.current = nextGuest;
      setAccountPreferences(nextGuest);
      lastSyncedUserIdRef.current = null;
      setSyncStatus('local');
      setLastSyncError(null);
      return;
    }

    const scopedKey = getAccountPreferencesStorageKey(nextUserId);
    if (user?.preferences) {
      if (!identityChanged && pendingRemoteWritesRef.current > 0) {
        return;
      }
      const mergedFromServer = normalizeAccountPreferences(user.preferences, { isAdmin });
      setAccountPreferences(mergedFromServer);
      accountPrefsRef.current = mergedFromServer;
      writeJsonStorage(scopedKey, mergedFromServer);
      lastSyncedUserIdRef.current = nextUserId;
      setSyncStatus('synced');
      setLastSyncError(null);
      return;
    }

    if (identityChanged) {
      const storedForUser = readJsonStorage<unknown>(scopedKey);
      const nextUserPrefs = normalizeAccountPreferences(storedForUser || DEFAULT_ACCOUNT_PREFERENCES, { isAdmin });
      accountPrefsRef.current = nextUserPrefs;
      setAccountPreferences(nextUserPrefs);
      lastSyncedUserIdRef.current = nextUserId;
      setSyncStatus('local');
      setLastSyncError(null);
    }
  }, [hydrated, user?.id, user?.preferences, isAdmin]);

  const effectiveSettings = useMemo(
    () => resolveEffectiveDisplaySettings(displayPreferences, resolvedRenderAccountPreferences, deviceProfile),
    [displayPreferences, resolvedRenderAccountPreferences, deviceProfile]
  );

  // Apply CSS custom properties & data attributes whenever resolved settings change
  useEffect(() => {
    if (!hydrated) return;
    applyEffectiveSettingsToDom(effectiveSettings, prevRenderQualityRef);
    document.documentElement.dataset.readingWidthMode = resolvedRenderAccountPreferences.chat.readingWidth;
  }, [hydrated, effectiveSettings, resolvedRenderAccountPreferences.chat.readingWidth]);

  const updateDisplayPreferences = useCallback((patch: Partial<DisplayPreferences>) => {
    setDisplayPreferences((prev) => {
      const next = normalizeDisplayPreferences({ ...prev, ...patch });
      writeJsonStorage(DISPLAY_PREFERENCES_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const enqueueRemoteMutation = useCallback(
    (
      requestUserId: string,
      capturedToken: string | null,
      requestEpoch: number,
      requestMutationEpoch: number,
      payload: AccountPreferencesPatch,
      errorFallback: string
    ): Promise<void> => {
      pendingRemoteWritesRef.current += 1;
      const task = mutationQueueRef.current.then(async () => {
        try {
          if (accountScopeEpochRef.current !== requestEpoch || activeUserIdRef.current !== requestUserId) {
            return;
          }
          const currentStorageToken = getAuthToken();
          if (capturedToken && currentStorageToken !== capturedToken) {
            return;
          }
          await saveRemotePreferences(payload, capturedToken ? { token: capturedToken } : undefined);
          if (
            accountScopeEpochRef.current !== requestEpoch ||
            activeUserIdRef.current !== requestUserId ||
            mutationEpochRef.current !== requestMutationEpoch
          ) {
            return;
          }
          setSyncStatus('synced');
        } catch (err: unknown) {
          if (
            accountScopeEpochRef.current !== requestEpoch ||
            activeUserIdRef.current !== requestUserId ||
            mutationEpochRef.current !== requestMutationEpoch
          ) {
            return;
          }
          setSyncStatus('error');
          setLastSyncError(err instanceof Error ? err.message : errorFallback);
        } finally {
          pendingRemoteWritesRef.current = Math.max(0, pendingRemoteWritesRef.current - 1);
        }
      });
      mutationQueueRef.current = task.catch(() => {});
      return task;
    },
    [saveRemotePreferences]
  );

  const updateAccountPreferences = useCallback(
    async (patch: AccountPreferencesPatch, options?: { skipRemote?: boolean }) => {
      const capturedUserId = user?.id ?? null;
      if (activeUserIdRef.current !== capturedUserId) return;
      const capturedToken = authToken ?? getAuthToken();
      const requestEpoch = accountScopeEpochRef.current;
      const requestMutationEpoch = ++mutationEpochRef.current;
      const next = mergeAccountPreferences(accountPrefsRef.current, patch, { isAdmin });
      accountPrefsRef.current = next;
      setAccountPreferences(next);
      writeJsonStorage(getAccountPreferencesStorageKey(capturedUserId), next);

      if (!capturedUserId || options?.skipRemote) {
        setSyncStatus(capturedUserId ? 'synced' : 'local');
        setLastSyncError(null);
        return;
      }
      if (authToken && getAuthToken() !== authToken) {
        return;
      }

      setSyncStatus('saving');
      setLastSyncError(null);
      await enqueueRemoteMutation(
        capturedUserId,
        capturedToken,
        requestEpoch,
        requestMutationEpoch,
        patch,
        'Could not sync preferences to account.'
      );
    },
    [authToken, enqueueRemoteMutation, isAdmin, user?.id]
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
    const capturedUserId = user?.id ?? null;
    if (activeUserIdRef.current !== capturedUserId) return;
    const capturedToken = authToken ?? getAuthToken();
    const requestEpoch = accountScopeEpochRef.current;
    const requestMutationEpoch = ++mutationEpochRef.current;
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
    writeJsonStorage(getAccountPreferencesStorageKey(capturedUserId), defaultAccount);

    if (capturedUserId) {
      setSyncStatus('saving');
      setLastSyncError(null);
      await enqueueRemoteMutation(
        capturedUserId,
        capturedToken,
        requestEpoch,
        requestMutationEpoch,
        defaultAccount,
        'Failed to reset remote preferences.'
      );
    } else {
      setSyncStatus('local');
    }
  }, [authToken, enqueueRemoteMutation, isAdmin, user?.id]);

  const exportPreferences = useCallback(() => {
    return serializePreferencesExport({
      display: displayPreferences,
      account: resolvedRenderAccountPreferences,
    });
  }, [displayPreferences, resolvedRenderAccountPreferences]);

  const importPreferences = useCallback(
    async (jsonText: string) => {
      const capturedUserId = user?.id ?? null;
      if (activeUserIdRef.current !== capturedUserId) {
        return { displayUpdated: false, accountUpdated: false };
      }
      const capturedToken = authToken ?? getAuthToken();
      const requestEpoch = accountScopeEpochRef.current;
      const requestMutationEpoch = ++mutationEpochRef.current;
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
        writeJsonStorage(getAccountPreferencesStorageKey(capturedUserId), sanitizedAccount);
        accountUpdated = true;

        if (capturedUserId) {
          setSyncStatus('saving');
          setLastSyncError(null);
          await enqueueRemoteMutation(
            capturedUserId,
            capturedToken,
            requestEpoch,
            requestMutationEpoch,
            sanitizedAccount,
            'Imported locally, but account sync failed.'
          );
        }
      }

      return { displayUpdated, accountUpdated };
    },
    [authToken, enqueueRemoteMutation, isAdmin, user?.id]
  );

  const clearLocalUiCache = useCallback(() => {
    if (typeof window === 'undefined') return;
    const preserveKeys = new Set([
      'cai_auth_token',
      'auth_token',
      DISPLAY_PREFERENCES_STORAGE_KEY,
      getAccountPreferencesStorageKey(activeUserIdRef.current),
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
      accountPreferences: resolvedRenderAccountPreferences,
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
      resolvedRenderAccountPreferences,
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
