import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SavedChatsList } from '@/components/chat/saved-chats-list';
import { getActiveSessionForCharacter, setActiveSessionForCharacter } from '@/lib/chat-utils';
import type { ChatSessionSummary } from '@/types/chat';

const mockUseAuth = vi.fn();
const mockGetChatSessions = vi.fn();
const mockDeleteChatSession = vi.fn();

vi.mock('@/context/auth-context', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    getChatSessions: (...args: unknown[]) => mockGetChatSessions(...args),
    deleteChatSession: (...args: unknown[]) => mockDeleteChatSession(...args),
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

const sampleSessions: ChatSessionSummary[] = [
  {
    id: 'sess_newest',
    characterId: 'char_kana',
    characterName: 'Kana Arima',
    characterAvatar: '/favicon.svg',
    characterTagline: 'Child prodigy actress',
    title: 'Kana Arima',
    provider: 'gemini',
    affinity: 20,
    trust: 20,
    strain: 0,
    relationshipStage: 'Acquaintance',
    relationshipMood: 'Warm',
    lastMessage: '*smiles* Latest conversation message',
    messageCount: 12,
    createdAt: new Date(Date.now() - 10_000).toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'sess_older',
    characterId: 'char_kana',
    characterName: 'Kana Arima',
    characterAvatar: '/favicon.svg',
    characterTagline: 'Child prodigy actress',
    title: 'Kana Arima',
    provider: 'gemini',
    affinity: 5,
    trust: 5,
    strain: 0,
    relationshipStage: 'Stranger / Neutral',
    relationshipMood: 'Calm',
    lastMessage: 'Earlier rehearsal thread',
    messageCount: 4,
    createdAt: new Date(Date.now() - 3700_000).toISOString(),
    updatedAt: new Date(Date.now() - 3600_000).toISOString(),
  },
  {
    id: 'sess_gojo',
    characterId: 'char_gojo',
    characterName: 'Satoru Gojo',
    characterAvatar: '/favicon.svg',
    characterTagline: 'The strongest sorcerer',
    title: 'Satoru Gojo',
    provider: 'gemini',
    affinity: 15,
    trust: 15,
    strain: 0,
    relationshipStage: 'Acquaintance',
    relationshipMood: 'Playful',
    lastMessage: 'Domain expansion.',
    messageCount: 7,
    createdAt: new Date(Date.now() - 7300_000).toISOString(),
    updatedAt: new Date(Date.now() - 7200_000).toISOString(),
  },
];

describe('SavedChatsList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockUseAuth.mockReturnValue({
      user: { id: 'u1', username: 'tester', displayName: 'Tester', role: 'user' },
      loading: false,
    });
  });

  it('prompts unauthenticated visitors to sign in', () => {
    mockUseAuth.mockReturnValue({ user: null, loading: false });
    render(<SavedChatsList />);

    expect(screen.getByRole('heading', { name: /sign in to see your saved chats/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/auth?return=%2Fchats');
  });

  it('EBAP-01: deduplicates sessions per character and promotes older thread on delete without refetching', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockGetChatSessions.mockResolvedValueOnce(sampleSessions);
    mockDeleteChatSession.mockResolvedValueOnce({ success: true });
    setActiveSessionForCharacter('char_kana', 'sess_newest');

    render(<SavedChatsList />);

    await waitFor(() => {
      expect(screen.getByText('Kana Arima')).toBeInTheDocument();
    });

    // Only one card per character, with thread count badge
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByText(/2 threads/i)).toBeInTheDocument();
    expect(screen.getByText(/Latest conversation message/i)).toBeInTheDocument();

    // Delete the newest Kana session
    const deleteButtons = screen.getAllByRole('button', { name: /delete chat/i });
    await user.click(deleteButtons[0]);

    await waitFor(() => {
      expect(mockDeleteChatSession).toHaveBeenCalledWith('sess_newest');
      expect(screen.getByText(/Earlier rehearsal thread/i)).toBeInTheDocument();
    });

    // Active session pointer cleared for deleted session, and no second getChatSessions refetch
    expect(getActiveSessionForCharacter('char_kana')).toBeNull();
    expect(mockGetChatSessions).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/2 threads/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('renders an alert with retry button when fetching sessions fails', async () => {
    const user = userEvent.setup();
    mockGetChatSessions.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce([]);

    render(<SavedChatsList />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/saved chats are unavailable/i);
    });

    await user.click(screen.getByRole('button', { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /no saved chats yet/i })).toBeInTheDocument();
    });
  });
});
