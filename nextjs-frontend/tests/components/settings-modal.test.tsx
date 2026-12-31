import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  usePathname: vi.fn(),
  useAuth: vi.fn(),
  updateProfile: vi.fn(),
  refreshUser: vi.fn(),
  getPersonas: vi.fn(),
  updatePersona: vi.fn(),
  createPersona: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.usePathname(),
}));

vi.mock('@/context/auth-context', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    getPersonas: (...args: unknown[]) => mocks.getPersonas(...args),
    updatePersona: (...args: unknown[]) => mocks.updatePersona(...args),
    createPersona: (...args: unknown[]) => mocks.createPersona(...args),
  },
}));

vi.mock('@/components/profile/avatar-uploader', () => ({
  AvatarUploader: ({
    currentAvatar,
    onAvatarChange,
  }: {
    currentAvatar: string;
    onAvatarChange: (url: string) => void;
  }) => (
    <div data-testid="avatar-uploader">
      <span>{currentAvatar}</span>
      <button type="button" onClick={() => onAvatarChange('/assets/avatars/avatar_new.jpg')}>
        Mock Upload Avatar
      </button>
    </div>
  ),
}));

import { SettingsModal } from '@/components/layout/settings-modal';

describe('SettingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usePathname.mockReturnValue('/');
    mocks.updateProfile.mockResolvedValue(undefined);
    mocks.refreshUser.mockResolvedValue(undefined);
    mocks.updatePersona.mockResolvedValue({});
    mocks.createPersona.mockResolvedValue({});
    mocks.useAuth.mockReturnValue({
      user: {
        id: 'u1',
        username: 'nova_pilot',
        displayName: 'Nova Pilot',
        avatar: '🚀',
      },
      updateProfile: mocks.updateProfile,
      refreshUser: mocks.refreshUser,
    });
    mocks.getPersonas.mockResolvedValue([
      {
        id: 'persona_1',
        name: 'Commander',
        avatar: 'CM',
        description: 'Starfleet lead',
        isDefault: true,
      },
    ]);
  });

  it('returns null when closed and renders accessible dialog when open', () => {
    const { rerender } = render(<SettingsModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(<SettingsModal isOpen={true} onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
  });

  it('closes on Escape/cancel and switches tabs, validates, and saves account + active persona', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSaved = vi.fn();

    render(<SettingsModal isOpen={true} onClose={onClose} onSaved={onSaved} />);

    // Wait for personas to load
    await waitFor(() => {
      expect(mocks.getPersonas).toHaveBeenCalledTimes(1);
    });

    // Native <dialog> cancel event (dispatched by browser on Escape) closes modal
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    // Switch to Active Persona tab and update persona name
    await user.click(screen.getByRole('tab', { name: /Active Persona/i }));
    const personaNameInput = screen.getByLabelText('Persona Name');
    await user.clear(personaNameInput);
    await user.type(personaNameInput, 'Admiral Nova');

    // Switch back to Account tab and update display name
    await user.click(screen.getByRole('tab', { name: /Account/i }));
    const displayNameInput = screen.getByLabelText('Display Name');
    await user.clear(displayNameInput);
    await user.type(displayNameInput, 'Captain Nova');

    await user.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith({
        displayName: 'Captain Nova',
        username: 'nova_pilot',
        avatar: '🚀',
      });
      expect(mocks.updatePersona).toHaveBeenCalledWith('persona_1', {
        name: 'Admiral Nova',
        avatar: 'CM',
        description: 'Starfleet lead',
        isDefault: true,
      });
      expect(mocks.refreshUser).toHaveBeenCalledTimes(1);
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
