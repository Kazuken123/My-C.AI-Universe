import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '@/types/character';
import type { ChatSession } from '@/types/chat';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  getCharacter: vi.fn(),
  getPersonas: vi.fn(),
  getChatSession: vi.fn(),
  getChatSessions: vi.fn(),
  createChatSession: vi.fn(),
  synthesizeMessageVoice: vi.fn(),
  selectVariant: vi.fn(),
  setActiveSessionForCharacter: vi.fn(),
  getActiveSessionForCharacter: vi.fn(),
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

vi.mock('@/context/auth-context', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    getCharacter: (...args: unknown[]) => mocks.getCharacter(...args),
    getPersonas: (...args: unknown[]) => mocks.getPersonas(...args),
    getChatSession: (...args: unknown[]) => mocks.getChatSession(...args),
    getChatSessions: (...args: unknown[]) => mocks.getChatSessions(...args),
    createChatSession: (...args: unknown[]) => mocks.createChatSession(...args),
    synthesizeMessageVoice: (...args: unknown[]) => mocks.synthesizeMessageVoice(...args),
    selectVariant: (...args: unknown[]) => mocks.selectVariant(...args),
    getGlmEndpointStatus: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock('@/lib/chat-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/chat-utils')>();
  return {
    ...actual,
    setActiveSessionForCharacter: (...args: unknown[]) =>
      mocks.setActiveSessionForCharacter(...args),
    getActiveSessionForCharacter: (...args: unknown[]) =>
      mocks.getActiveSessionForCharacter(...args),
  };
});

// Lightweight mocks for heavy child drawers/modals not under test
vi.mock('@/components/chat/chat-drawer-memories', () => ({
  ChatDrawerMemories: () => null,
}));
vi.mock('@/components/chat/chat-drawer-history', () => ({
  ChatDrawerHistory: () => null,
}));
vi.mock('@/components/chat/relationship-director-modal', () => ({
  RelationshipDirectorModal: () => null,
}));
vi.mock('@/components/characters/voice-picker-modal', () => ({
  VoicePickerModal: () => null,
}));

import { ChatView } from '@/components/chat/chat-view';

const MOCK_CHARACTER: Character = {
  id: 'char_kana',
  name: 'Kana Arima',
  tagline: 'Former child prodigy',
  greeting: '*crosses arms* You are late.',
  avatar: '/assets/avatars/kana-arima.png',
  categories: ['Anime'],
  personality: 'Sharp-tongued yet caring',
  creator: 'creator',
  interactions: 42,
  likes: 10,
  createdAt: new Date().toISOString(),
  voiceId: 'fish_voice_kana',
  voiceName: 'Kana Voice',
};

const MOCK_SESSION: ChatSession = {
  id: 'sess_persisted_1',
  characterId: 'char_kana',
  provider: 'gemini',
  personaId: 'persona_1',
  title: 'Kana Arima',
  affinity: 0,
  trust: 0,
  strain: 0,
  relationshipStage: 'Stranger / Neutral',
  relationshipMood: 'Calm',
  messages: [
    {
      id: 'msg_persisted_1',
      role: 'model',
      content: 'Kana: *glances* "What are you **doing**?!"',
      selectedVariantIndex: 0,
      variants: [
        { id: 'v0', text: 'Kana: *glances* "What are you **doing**?!"', createdAt: new Date().toISOString() },
        { id: 'v1', text: 'Kana: *sighs* "Never mind."', createdAt: new Date().toISOString() },
      ],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('ChatView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useAuth.mockReturnValue({
      user: { id: 'u1', username: 'traveler', displayName: 'Traveler', role: 'user' },
      loading: false,
    });
    mocks.getCharacter.mockResolvedValue(MOCK_CHARACTER);
    mocks.getPersonas.mockResolvedValue([
      { id: 'persona_1', name: 'Traveler', avatar: 'TR', description: '', isDefault: true },
    ]);
    mocks.getChatSession.mockResolvedValue(MOCK_SESSION);
    mocks.getChatSessions.mockResolvedValue([]);
    mocks.getActiveSessionForCharacter.mockReturnValue(null);
    mocks.synthesizeMessageVoice.mockResolvedValue(new Blob(['audio'], { type: 'audio/mpeg' }));
    mocks.selectVariant.mockResolvedValue({ success: true });

    // Stub URL.createObjectURL / revokeObjectURL without replacing the URL constructor
    URL.createObjectURL = vi.fn(() => 'blob:mock-audio');
    URL.revokeObjectURL = vi.fn();
    const playMock = vi.fn().mockResolvedValue(undefined);
    const pauseMock = vi.fn();
    vi.stubGlobal(
      'Audio',
      vi.fn(() => ({
        play: playMock,
        pause: pauseMock,
        onended: null,
        onerror: null,
      }))
    );
  });

  it('syncs active session, forwards messageId and variantIndex to Fish Audio synthesis, and supports optimistic variant swiping', async () => {
    const user = userEvent.setup();
    render(<ChatView characterId="char_kana" initialSessionId="sess_persisted_1" />);

    expect(await screen.findByText(/What are you/)).toBeInTheDocument();

    await waitFor(() => {
      expect(mocks.setActiveSessionForCharacter).toHaveBeenCalledWith('char_kana', 'sess_persisted_1');
    });

    // Click Speak button on the persisted message -> calls synthesizeMessageVoice with messageId & variantIndex
    const speakBtn = screen.getByRole('button', { name: /Speak/i });
    await user.click(speakBtn);

    await waitFor(() => {
      expect(mocks.synthesizeMessageVoice).toHaveBeenCalledWith({
        sessionId: 'sess_persisted_1',
        messageId: 'msg_persisted_1',
        variantIndex: 0,
      });
    });

    // Swipe to variant 2 optimistically via ChatSessionModel
    const nextVariantBtn = screen.getByTitle('Next Take');
    await user.click(nextVariantBtn);

    expect(await screen.findByText(/Never mind/)).toBeInTheDocument();
    expect(screen.getByText('Take 2 of 2')).toBeInTheDocument();

    // Speaking after swiping forwards the updated variantIndex (1)
    await user.click(screen.getByRole('button', { name: /Speak/i }));
    await waitFor(() => {
      expect(mocks.synthesizeMessageVoice).toHaveBeenCalledWith({
        sessionId: 'sess_persisted_1',
        messageId: 'msg_persisted_1',
        variantIndex: 1,
      });
    });
  });
});
