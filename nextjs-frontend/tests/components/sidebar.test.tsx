import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSessionSummary } from '@/types/chat';

const mocks = vi.hoisted(() => ({
  usePathname: vi.fn(),
  useAuth: vi.fn(),
  getChatSessions: vi.fn(),
  getPersonas: vi.fn(),
  logout: vi.fn(),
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
    getChatSessions: (...args: unknown[]) => mocks.getChatSessions(...args),
    getPersonas: (...args: unknown[]) => mocks.getPersonas(...args),
  },
}));

vi.mock('@/components/layout/dynamic-island', () => ({
  DynamicIsland: () => <div data-testid="dynamic-island" />,
}));

import { Sidebar } from '@/components/layout/sidebar';

function makeSessions(count: number): ChatSessionSummary[] {
  const now = new Date().toISOString();
  return Array.from({ length: count }, (_, idx) => ({
    id: `sess_${idx + 1}`,
    characterId: `char_${idx + 1}`,
    characterName: `Hero ${idx + 1}`,
    characterAvatar: `/assets/avatars/hero_${idx + 1}.png`,
    characterTagline: 'Heroic companion',
    provider: 'gemini',
    affinity: 0,
    trust: 0,
    strain: 0,
    relationshipStage: 'Stranger / Neutral',
    relationshipMood: 'Calm',
    title: `Hero ${idx + 1}`,
    lastMessage: `Message from Hero ${idx + 1}`,
    messageCount: 2,
    createdAt: now,
    updatedAt: now,
  }));
}

describe('Sidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usePathname.mockReturnValue('/');
    mocks.useAuth.mockReturnValue({
      user: {
        id: 'u1',
        username: 'pilot',
        displayName: 'Nova Pilot',
        avatar: '🚀',
        role: 'user',
      },
      logout: mocks.logout,
    });
    mocks.getPersonas.mockResolvedValue([
      { id: 'p1', name: 'Starfarer', avatar: 'SF', description: '', isDefault: true },
    ]);
  });

  it('renders unified account card without duplicate persona row, displays all >8 storylines, filters them, and opens Settings', async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onMobileClose = vi.fn();
    mocks.getChatSessions.mockResolvedValueOnce(makeSessions(10));

    const { container } = render(
      <Sidebar
        isMobileOpen={false}
        onMobileClose={onMobileClose}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    // All 10 storylines rendered (not truncated at 8)
    expect(await screen.findByText('Hero 10')).toBeInTheDocument();
    expect(container.querySelectorAll('.recent-chat-item')).toHaveLength(10);

    // Compact unified account card structure without duplicate footer row
    expect(container.querySelector('.sidebar-unified-card')).toBeInTheDocument();
    expect(container.querySelector('.unified-avatar-anchor')).toBeInTheDocument();
    expect(container.querySelector('.unified-user-meta')).toBeInTheDocument();
    expect(container.querySelector('.auth-user-meta-wrap')).not.toBeInTheDocument();
    expect(container.querySelector('.sidebar-footer-row')).not.toBeInTheDocument();
    expect(container.querySelector('[data-motion-toggle]')).not.toBeInTheDocument();
    expect(screen.getByText('Nova Pilot')).toBeInTheDocument();
    expect(await screen.findByText('Starfarer')).toBeInTheDocument();

    // Filter Active Storylines
    const filterInput = screen.getByLabelText('Filter active storylines');
    await user.type(filterInput, 'Hero 10');
    expect(container.querySelectorAll('.recent-chat-item')).toHaveLength(1);
    expect(screen.getByText('Hero 10')).toBeInTheDocument();

    // Clear filter restores full list
    await user.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(container.querySelectorAll('.recent-chat-item')).toHaveLength(10);

    // Clicking Settings invokes onOpenSettings
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onMobileClose).toHaveBeenCalledTimes(1);
  });
});
