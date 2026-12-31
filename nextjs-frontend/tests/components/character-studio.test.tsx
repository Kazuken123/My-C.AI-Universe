import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  searchParamsGet: vi.fn(),
  useAuth: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, back: mocks.back }),
  useSearchParams: () => ({ get: mocks.searchParamsGet }),
}));

vi.mock('@/context/auth-context', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/components/characters/voice-picker-modal', () => ({
  VoicePickerModal: ({
    isOpen,
    onClose,
    onSelectVoice,
    title,
  }: {
    isOpen: boolean;
    onClose: () => void;
    onSelectVoice: (voiceId: string, voiceName: string) => void;
    title?: string;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title || 'Voice Picker'}>
        <h2>{title}</h2>
        <button
          type="button"
          onClick={() => {
            onSelectVoice('voice_fish_01', 'Kana Studio Voice');
            onClose();
          }}
        >
          Pick Kana Voice
        </button>
      </div>
    ) : null,
}));

vi.mock('@/lib/api', () => ({
  api: {
    getCharacter: vi.fn(),
    createCharacter: vi.fn(),
    updateCharacter: vi.fn(),
  },
}));

import { CharacterStudio } from '@/components/characters/character-studio';

describe('CharacterStudio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchParamsGet.mockReturnValue(null);
    mocks.useAuth.mockReturnValue({
      user: { id: 'u1', username: 'creator', displayName: 'Creator' },
      loading: false,
    });
  });

  it('opens VoicePickerModal when clicking Browse Default Voices and applies the chosen voice', async () => {
    const user = userEvent.setup();
    render(<CharacterStudio />);

    expect(screen.getByText('Default Browser Speech')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Browse Default Voices/i }));

    const dialog = screen.getByRole('dialog', { name: 'Set Author Default Voice' });
    expect(dialog).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pick Kana Voice' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getAllByText('Kana Studio Voice').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/ID: voice_fish_01/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Change Default Voice/i })).toBeInTheDocument();
  });
});
