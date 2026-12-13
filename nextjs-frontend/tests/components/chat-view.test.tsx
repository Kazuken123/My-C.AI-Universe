import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '@/components/chat/chat-view';
import { ApiError } from '@/types/api';
import { api } from '@/lib/api';
import { getActiveSessionForCharacter } from '@/lib/chat-utils';
import type { Character } from '@/types/character';
import type { ChatSession } from '@/types/chat';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/context/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u1', username: 'pilot', displayName: 'Pilot', role: 'user' },
    loading: false,
  }),
}));

const mockCharacter: Character = {
  id: 'char_kana',
  name: 'Kana Arima',
  tagline: 'Child prodigy actress',
  personality: 'Sharp-tongued yet deeply dedicated',
  greeting: '*crosses arms* You are late.',
  avatar: '/favicon.svg',
  voiceId: 'voice_kana_01',
  voiceName: 'Kana Seiyuu',
  categories: ['Anime'],
  creator: '@studio',
  interactions: 42,
  likes: 10,
  createdAt: '2026-01-01T00:00:00Z',
};

function createSessionFixture(): ChatSession {
  return {
    id: 'sess_persisted_1',
    characterId: 'char_kana',
    title: 'Kana Arima',
    provider: 'gemini',
    personaId: 'persona_default',
    messages: [
      {
        id: 'msg_ai_1',
        role: 'model',
        content: 'Take one dialogue.',
        selectedVariantIndex: 0,
        variants: [
          { id: 'v0', text: 'Take one dialogue.', createdAt: '2026-01-01T00:00:00Z' },
          { id: 'v1', text: 'Take two alternate dialogue.', createdAt: '2026-01-01T00:00:01Z' },
        ],
        isPinned: false,
        rating: 0,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    affinity: 10,
    trust: 10,
    strain: 0,
    relationshipStage: 'Acquaintance',
    relationshipMood: 'Calm',
    createdAt: '2026-01-01T00:00:00Z',
  };
}

describe('ChatView', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', { writable: true, value: vi.fn(() => 'blob:mock-audio') });
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-audio');
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: vi.fn() });
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }
  });

  it('syncs active session, performs 0ms optimistic take swiping, and forwards messageId & variantIndex on autoTTS', async () => {
    const user = userEvent.setup();
    const sessionFixture = createSessionFixture();

    vi.spyOn(api, 'getCharacter').mockResolvedValue(mockCharacter);
    vi.spyOn(api, 'getPersonas').mockResolvedValue([]);
    vi.spyOn(api, 'getChatSessions').mockResolvedValue([
      {
        id: sessionFixture.id,
        characterId: 'char_kana',
        characterName: 'Kana Arima',
        characterAvatar: '/favicon.svg',
        characterTagline: 'Child prodigy actress',
        title: 'Kana Arima',
        provider: 'gemini',
        affinity: 10,
        trust: 10,
        strain: 0,
        relationshipStage: 'Acquaintance',
        relationshipMood: 'Calm',
        messageCount: 1,
        lastMessage: 'Take one dialogue.',
        updatedAt: '2026-01-01T00:00:00Z',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'getChatSession').mockResolvedValue(sessionFixture);
    vi.spyOn(api, 'updateChatMessage').mockResolvedValue({
      sessionId: sessionFixture.id,
      message: sessionFixture.messages[0],
    });

    const synthSpy = vi
      .spyOn(api, 'synthesizeMessageVoice')
      .mockResolvedValue(new Blob(['audio-bytes'], { type: 'audio/mpeg' }));

    const playMock = vi.fn().mockResolvedValue(undefined);
    const pauseMock = vi.fn();
    vi.stubGlobal(
      'Audio',
      vi.fn().mockImplementation(() => ({
        play: playMock,
        pause: pauseMock,
        onended: null,
        onerror: null,
      }))
    );

    vi.spyOn(api, 'sendChatMessageStream').mockImplementation(async (_payload, onToken, onDone) => {
      onToken('Kana: "Hello there!"');
      await onDone?.({
        done: true,
        sessionId: 'sess_persisted_1',
        response: 'Kana: "Hello there!"',
        aiMessage: {
          id: 'msg_ai_2',
          role: 'model',
          content: 'Kana: "Hello there!"',
          selectedVariantIndex: 1,
          variants: [
            { id: 'v_a', text: 'Alt 0', createdAt: '2026-01-01T00:00:02Z' },
            { id: 'v_b', text: 'Kana: "Hello there!"', createdAt: '2026-01-01T00:00:03Z' },
          ],
          isPinned: false,
          rating: 0,
          createdAt: '2026-01-01T00:00:03Z',
        },
      });
    });

    render(<ChatView characterId="char_kana" />);

    await waitFor(() => {
      expect(screen.getByText('Take one dialogue.')).toBeInTheDocument();
    });

    // Active session synced to storage
    expect(getActiveSessionForCharacter('char_kana')).toBe('sess_persisted_1');

    // Optimistic variant swipe switches rendered content immediately
    const nextVariantButton = screen.getByTitle('Next Take');
    await user.click(nextVariantButton);
    expect(screen.getByText('Take two alternate dialogue.')).toBeInTheDocument();

    // Enable autoTTS and send a message
    const ttsButton = screen.getByTitle(/narration: off/i);
    await user.click(ttsButton);

    const input = screen.getByPlaceholderText(/message kana arima|send a message|type|write/i);
    await user.type(input, 'Hi Kana!{Enter}');

    await waitFor(() => {
      expect(synthSpy).toHaveBeenCalledWith({
        sessionId: 'sess_persisted_1',
        messageId: 'msg_ai_2',
        variantIndex: 1,
      });
    });
  });

  it('VOICE-01: synthesizeMessageVoice extracts nested error.message via ApiError.fromResponse', async () => {
    const { UniverseClient, ApiError: SharedApiError } = await import('../../../shared/client/universe-client.js');
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: 'No spoken dialogue found in message (only actions/silent notes)',
            code: 400,
            field: 'text',
          },
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }
      )
    );
    const client = new UniverseClient({ baseUrl: 'http://127.0.0.1:3000', fetchImpl: mockFetch });

    await expect(
      client.synthesizeMessageVoice({ sessionId: 'sess_1', messageId: 'msg_1', variantIndex: 0 })
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof SharedApiError &&
        err.message === 'No spoken dialogue found in message (only actions/silent notes)' &&
        err.status === 400 &&
        err.field === 'text'
      );
    });
  });
});
