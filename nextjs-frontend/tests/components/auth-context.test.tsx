import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider, useAuth } from '@/context/auth-context';
import { TOKEN_STORAGE_KEY } from '@/lib/auth';
import { api } from '@/lib/api';
import { ApiError } from '@/types/api';

function createValidJwt(sub = 'u1'): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ sub, exp: Date.now() + 3_600_000 }));
  return `${header}.${payload}.sig`;
}

function AuthConsumer() {
  const { user, loading, isAuthenticated, login, logout, updateProfile } = useAuth();
  if (loading) return <div>Loading auth...</div>;
  return (
    <div>
      <div data-testid="auth-status">{isAuthenticated ? `Signed in: ${user?.displayName}` : 'Guest'}</div>
      <button
        type="button"
        onClick={() => login({ username: 'nova', password: 'Password123!' })}
      >
        Do Login
      </button>
      <button type="button" onClick={() => logout()}>
        Do Logout
      </button>
      <button type="button" onClick={() => updateProfile({ displayName: 'Nova Updated' })}>
        Do Update
      </button>
    </div>
  );
}

const baseUser = {
  id: 'u1',
  username: 'nova',
  displayName: 'Nova Pilot',
  avatar: '🚀',
  role: 'user' as const,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.cookie = 'cai_auth_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  it('hydrates an authenticated user from stored token and supports updateProfile & logout', async () => {
    const user = userEvent.setup();
    const token = createValidJwt();
    localStorage.setItem(TOKEN_STORAGE_KEY, token);

    vi.spyOn(api, 'getMe').mockResolvedValue({
      authenticated: true,
      user: { ...baseUser },
    });
    vi.spyOn(api, 'updateProfile').mockResolvedValue({
      user: { ...baseUser, displayName: 'Nova Updated' },
      message: 'Profile updated',
    });
    vi.spyOn(api, 'logout').mockResolvedValue({ authenticated: false, message: 'Logged out' });

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Signed in: Nova Pilot');
    });

    await user.click(screen.getByRole('button', { name: 'Do Update' }));
    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Signed in: Nova Updated');
    });

    await user.click(screen.getByRole('button', { name: 'Do Logout' }));
    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Guest');
    });
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('clears stale tokens when getMe fails and allows signing in', async () => {
    const user = userEvent.setup();
    localStorage.setItem(TOKEN_STORAGE_KEY, createValidJwt());
    vi.spyOn(api, 'getMe').mockRejectedValue(new ApiError('Unauthorized', 401));
    vi.spyOn(api, 'login').mockResolvedValue({
      token: createValidJwt(),
      user: { ...baseUser, id: 'u2', displayName: 'Nova Reauthed' },
    });

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Guest');
    });
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Do Login' }));
    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Signed in: Nova Reauthed');
    });
  });

  it('synchronizes session state across tabs via storage events', async () => {
    const getMeSpy = vi.spyOn(api, 'getMe').mockResolvedValue({
      authenticated: true,
      user: { ...baseUser, username: 'synced', displayName: 'Synced User' },
    });

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Guest');
    });

    const token = createValidJwt();
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: TOKEN_STORAGE_KEY, newValue: token }));
    });

    await waitFor(() => {
      expect(getMeSpy).toHaveBeenCalledWith(token);
      expect(screen.getByTestId('auth-status')).toHaveTextContent('Signed in: Synced User');
    });
  });

  it('throws when useAuth is called outside AuthProvider', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<AuthConsumer />)).toThrow(/useAuth must be used within an AuthProvider/i);
    consoleError.mockRestore();
  });
});
