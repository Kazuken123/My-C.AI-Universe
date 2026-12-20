import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CharacterStudio } from '@/components/characters/character-studio';

const mockPush = vi.fn();
const mockBack = vi.fn();
const mockSearchVoiceModels = vi.fn();
const mockCreateCharacter = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('@/context/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'creator', displayName: 'Creator', role: 'user' },
    loading: false,
  }),
}));

vi.mock('@/lib/api', () => ({
  api: {
    searchVoiceModels: (...args: unknown[]) => mockSearchVoiceModels(...args),
    createCharacter: (...args: unknown[]) => mockCreateCharacter(...args),
    getCharacter: vi.fn(),
  },
}));

describe('CharacterStudio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchVoiceModels.mockResolvedValue({
      unconfigured: false,
      items: [
        {
          id: 'voice_kana_01',
          title: 'Kana Seiyuu',
          description: 'Expressive anime voice',
          author: 'Studio',
          coverImage: null,
          tags: ['ja', 'anime'],
          sampleAudio: null,
        },
      ],
    });
  });

  it('VOICE-02: opens VoicePickerModal from Browse Default Voices trigger and applies chosen voice', async () => {
    const user = userEvent.setup();
    render(<CharacterStudio />);

    expect(screen.getByText('Default Browser Speech')).toBeInTheDocument();

    const browseButton = screen.getByRole('button', { name: /browse default voices/i });
    await user.click(browseButton);

    expect(screen.getByText('Set Author Default Voice')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Kana Seiyuu')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /use voice/i }));

    await waitFor(() => {
      expect(screen.getByText(/Fish Audio S2\.1 · ID: voice_kana_01/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /change default voice/i })).toBeInTheDocument();
    });

    // Clear resets back to Default Browser Speech
    await user.click(screen.getByRole('button', { name: /clear/i }));
    expect(screen.getByText('Default Browser Speech')).toBeInTheDocument();
  });
});
