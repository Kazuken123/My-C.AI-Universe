import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSessionSummary } from '@/types/chat';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  getChatSessions: vi.fn(),
  deleteChatSession: vi.fn(),
  clearActiveSessionForCharacter: vi.fn(),
  clearActiveSessionForStory: vi.fn(),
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
    getChatSessions: (...args: unknown[]) => mocks.getChatSessions(...args),
    deleteChatSession: (...args: unknown[]) => mocks.deleteChatSession(...args),
  },
}));

vi.mock('@/lib/chat-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/chat-utils')>();
  return {
    ...actual,
    clearActiveSessionForCharacter: (...args: unknown[]) =>
      mocks.clearActiveSessionForCharacter(...args),
    clearActiveSessionForStory: (...args: unknown[]) =>
      mocks.clearActiveSessionForStory(...args),
  };
});

import { SavedChatsList } from '@/components/chat/saved-chats-list';

const NOW = new Date().toISOString();

function makeSession(overrides: Partial<ChatSessionSummary>): ChatSessionSummary {
  return {
    id: 'sess_1',
    characterId: 'char_kana',
    characterName: 'Kana Arima',
    characterAvatar: '/assets/avatars/kana-arima.png',
    characterTagline: 'Actress',
    provider: 'gemini',
    affinity: 0,
    trust: 0,
    strain: 0,
    relationshipStage: 'Stranger / Neutral',
    relationshipMood: 'Calm',
    title: 'Kana Arima',
    lastMessage: 'Hello there!',
    messageCount: 4,
    updatedAt: NOW,
    createdAt: NOW,
    ...overrides,
  };
}

describe('SavedChatsList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useAuth.mockReturnValue({
      user: { id: 'u1', username: 'traveler', displayName: 'Traveler' },
      loading: false,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('prompts guests to sign in', () => {
    mocks.useAuth.mockReturnValue({ user: null, loading: false });
    render(<SavedChatsList />);
    expect(screen.getByText('Sign in to see your saved chats')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/auth?return=%2Fchats'
    );
  });

  it('deduplicates multiple sessions per character and promotes older thread on delete without refetching', async () => {
    const user = userEvent.setup();
    const sessions: ChatSessionSummary[] = [
      makeSession({
        id: 'sess_newest',
        characterId: 'char_kana',
        characterName: 'Kana Arima',
        lastMessage: 'Newest Kana message',
      }),
      makeSession({
        id: 'sess_older',
        characterId: 'char_kana',
        characterName: 'Kana Arima',
        lastMessage: 'Older Kana message',
      }),
      makeSession({
        id: 'sess_gojo',
        characterId: 'char_gojo',
        characterName: 'Satoru Gojo',
        lastMessage: 'Domain expansion',
      }),
    ];

    mocks.getChatSessions.mockResolvedValueOnce(sessions);
    mocks.deleteChatSession.mockResolvedValueOnce({ success: true });

    render(<SavedChatsList />);

    // Renders 2 deduplicated cards (Kana with 2 threads, Gojo with 1 thread)
    expect(await screen.findByText('Newest Kana message')).toBeInTheDocument();
    expect(screen.getByText('Domain expansion')).toBeInTheDocument();
    expect(screen.queryByText('Older Kana message')).not.toBeInTheDocument();
    expect(screen.getByText(/2 threads/)).toBeInTheDocument();

    // Delete Kana's newest thread
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete chat' });
    await user.click(deleteButtons[0]);

    await waitFor(() => {
      expect(mocks.deleteChatSession).toHaveBeenCalledWith('sess_newest');
    });

    // Older Kana thread is promoted immediately without an extra getChatSessions call
    expect(await screen.findByText('Older Kana message')).toBeInTheDocument();
    expect(screen.queryByText('Newest Kana message')).not.toBeInTheDocument();
    expect(mocks.getChatSessions).toHaveBeenCalledTimes(1);
    expect(mocks.clearActiveSessionForCharacter).toHaveBeenCalledWith('char_kana', 'sess_newest');
  });

  it('shows retry state when loading fails', async () => {
    const user = userEvent.setup();
    mocks.getChatSessions
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce([]);

    render(<SavedChatsList />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Saved chats are unavailable');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No saved chats yet')).toBeInTheDocument();
  });
});
