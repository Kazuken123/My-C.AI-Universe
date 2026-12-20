'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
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
  updatePreferences: (preferences: AccountPreferencesPatch) => Promise<User>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshUser = useCallback(async (): Promise<User | null> => {
    return hydrateAuthSession<User>({
      getAuthToken,
      removeAuthToken,
      getMe: (currentToken) => api.getMe(currentToken),
      setUser,
      setToken: setTokenState,
      setLoading,
    });
  }, []);

  const login = useCallback(async (credentials: LoginCredentials): Promise<User> => {
    const res = await api.login(credentials);
    setTokenState(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(async (payload: RegisterPayload): Promise<User> => {
    const res = await api.register(payload);
    setTokenState(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const socialAuth = useCallback(async (payload: SocialAuthPayload): Promise<AuthResponse> => {
    const res = await api.socialAuth(payload);
    setTokenState(res.token);
    setUser(res.user);
    return res;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.logout();
    } catch {
      // Disregard network errors on sign-out
    } finally {
      removeAuthToken();
      setUser(null);
      setTokenState(null);
    }
  }, []);

  const updateProfile = useCallback(async (payload: UpdateProfilePayload): Promise<User> => {
    const res = await api.updateProfile(payload);
    setUser(res.user);
    return res.user;
  }, []);

  const updatePreferences = useCallback(async (preferences: AccountPreferencesPatch): Promise<User> => {
    const res = await api.updatePreferences(preferences);
    setUser(res.user);
    return res.user;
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
