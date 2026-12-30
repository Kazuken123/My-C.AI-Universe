'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { api } from '@/lib/api';
import { getAuthToken, removeAuthToken, TOKEN_STORAGE_KEY } from '@/lib/auth';
import { hydrateAuthSession } from '@/lib/client-resilience';
import type { AccountPreferencesPatch } from '../../shared/domain/user-preferences.js';
import type { AuthResponse, User, LoginCredentials, RegisterPayload, SocialAuthPayload, UpdateProfilePayload } from '@/types/auth';

export interface AuthContextType {
  user: User | null;
  token: string | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<User>;
  socialAuth: (payload: SocialAuthPayload) => Promise<AuthResponse>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<User | null>;
  updateProfile: (payload: UpdateProfilePayload) => Promise<User>;
  updatePreferences: (preferences: AccountPreferencesPatch, options?: { token?: string | null }) => Promise<User>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const sessionEpochRef = useRef(0);
  const refreshRequestRef = useRef(0);
  const preferencesEpochRef = useRef(0);
  const preferencesCommitVersionRef = useRef(0);
  const pendingPrefWritesRef = useRef(0);
  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const refreshUser = useCallback(async (): Promise<User | null> => {
    const epoch = sessionEpochRef.current;
    const refreshId = ++refreshRequestRef.current;
    const prefEpochAtStart = preferencesEpochRef.current;
    const commitVersionAtStart = preferencesCommitVersionRef.current;
    const candidateToken = getAuthToken();
    let clearedByThisRefresh = false;
    const isCandidateStillCurrent = () => {
      const currentStorageToken = getAuthToken();
      return !candidateToken ? !currentStorageToken : currentStorageToken === candidateToken;
    };
    return hydrateAuthSession<User>({
      getAuthToken: () => candidateToken,
      removeAuthToken: () => {
        if (
          sessionEpochRef.current === epoch &&
          refreshRequestRef.current === refreshId &&
          isCandidateStillCurrent()
        ) {
          clearedByThisRefresh = true;
          removeAuthToken();
          setUser(null);
          setTokenState(null);
        }
      },
      getMe: (currentToken) => api.getMe(currentToken),
      setUser: (nextUser) => {
        if (sessionEpochRef.current !== epoch || refreshRequestRef.current !== refreshId) return;
        if (!nextUser) {
          if (!clearedByThisRefresh && !isCandidateStillCurrent()) return;
          setUser(null);
          return;
        }
        if (!isCandidateStillCurrent()) return;
        if (candidateToken && tokenRef.current && candidateToken !== tokenRef.current) {
          sessionEpochRef.current += 1;
          preferencesEpochRef.current += 1;
        }
        setTokenState(candidateToken);
        setUser((prev) => {
          if (
            prev &&
            prev.id === nextUser.id &&
            (preferencesEpochRef.current !== prefEpochAtStart ||
              preferencesCommitVersionRef.current !== commitVersionAtStart ||
              pendingPrefWritesRef.current > 0)
          ) {
            return { ...nextUser, preferences: prev.preferences };
          }
          if (prev && prev.id !== nextUser.id) {
            sessionEpochRef.current += 1;
            preferencesEpochRef.current += 1;
          }
          return nextUser;
        });
      },
      setToken: (nextToken) => {
        if (
          sessionEpochRef.current === epoch &&
          refreshRequestRef.current === refreshId &&
          nextToken === null &&
          (clearedByThisRefresh || isCandidateStillCurrent())
        ) {
          setTokenState(null);
        }
      },
      setLoading: (nextLoading) => {
        if (sessionEpochRef.current === epoch && refreshRequestRef.current === refreshId) {
          setLoading(nextLoading);
        }
      },
    });
  }, []);

  const login = useCallback(async (credentials: LoginCredentials): Promise<User> => {
    const epoch = ++sessionEpochRef.current;
    preferencesEpochRef.current += 1;
    const res = await api.login(credentials, {
      shouldCommitToken: () => sessionEpochRef.current === epoch,
    });
    if (sessionEpochRef.current === epoch) {
      setTokenState(res.token);
      setUser(res.user);
    }
    return res.user;
  }, []);

  const register = useCallback(async (payload: RegisterPayload): Promise<User> => {
    const epoch = ++sessionEpochRef.current;
    preferencesEpochRef.current += 1;
    const res = await api.register(payload, {
      shouldCommitToken: () => sessionEpochRef.current === epoch,
    });
    if (sessionEpochRef.current === epoch) {
      setTokenState(res.token);
      setUser(res.user);
    }
    return res.user;
  }, []);

  const socialAuth = useCallback(async (payload: SocialAuthPayload): Promise<AuthResponse> => {
    const epoch = ++sessionEpochRef.current;
    preferencesEpochRef.current += 1;
    const res = await api.socialAuth(payload, {
      shouldCommitToken: () => sessionEpochRef.current === epoch,
    });
    if (sessionEpochRef.current === epoch) {
      setTokenState(res.token);
      setUser(res.user);
    }
    return res;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    const outgoingToken = getAuthToken() || token;
    ++sessionEpochRef.current;
    preferencesEpochRef.current += 1;
    removeAuthToken();
    setUser(null);
    setTokenState(null);
    try {
      await api.logout({ token: outgoingToken, persistToken: false });
    } catch {
      // Disregard network errors on sign-out
    }
  }, [token]);

  const updateProfile = useCallback(async (payload: UpdateProfilePayload): Promise<User> => {
    const epoch = sessionEpochRef.current;
    const prefEpoch = preferencesEpochRef.current;
    const commitVersionAtStart = preferencesCommitVersionRef.current;
    const expectedToken = tokenRef.current ?? getAuthToken();
    const currentStorageToken = getAuthToken();
    if (expectedToken && currentStorageToken !== expectedToken) {
      throw new Error('Session token changed in another tab.');
    }
    const res = await api.updateProfile(payload, expectedToken ? { token: expectedToken } : {});
    if (
      sessionEpochRef.current === epoch &&
      (!expectedToken || getAuthToken() === expectedToken)
    ) {
      setUser((prev) => {
        if (
          res.user &&
          prev &&
          prev.id === res.user.id &&
          (preferencesEpochRef.current !== prefEpoch ||
            preferencesCommitVersionRef.current !== commitVersionAtStart ||
            pendingPrefWritesRef.current > 0)
        ) {
          return { ...res.user, preferences: prev.preferences };
        }
        return res.user;
      });
    }
    return res.user;
  }, []);

  const updatePreferences = useCallback(async (
    preferences: AccountPreferencesPatch,
    options?: { token?: string | null }
  ): Promise<User> => {
    const epoch = sessionEpochRef.current;
    const prefEpoch = ++preferencesEpochRef.current;
    const expectedToken = options?.token !== undefined ? options.token : (tokenRef.current ?? getAuthToken());
    const currentStorageToken = getAuthToken();
    if (expectedToken && currentStorageToken && currentStorageToken !== expectedToken) {
      throw new Error('Session token changed in another tab.');
    }
    pendingPrefWritesRef.current += 1;
    try {
      const res = await api.updatePreferences(preferences, expectedToken ? { token: expectedToken } : {});
      if (
        sessionEpochRef.current === epoch &&
        preferencesEpochRef.current === prefEpoch &&
        (!expectedToken || getAuthToken() === expectedToken)
      ) {
        preferencesCommitVersionRef.current += 1;
        setUser(res.user);
      }
      return res.user;
    } finally {
      pendingPrefWritesRef.current = Math.max(0, pendingPrefWritesRef.current - 1);
    }
  }, []);

  // Initial session hydration
  useEffect(() => {
    refreshUser().finally(() => {
      setLoading(false);
    });
  }, [refreshUser]);

  // Synchronize across browser tabs
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === TOKEN_STORAGE_KEY) {
        ++sessionEpochRef.current;
        preferencesEpochRef.current += 1;
        setUser(null);
        setTokenState(e.newValue || null);
        refreshUser();
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [refreshUser]);

  const value: AuthContextType = {
    user,
    token,
    loading,
    isAuthenticated: Boolean(user && token),
    login,
    register,
    socialAuth,
    logout,
    refreshUser,
    updateProfile,
    updatePreferences,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
