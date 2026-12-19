import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  usePathname: vi.fn(),
  isPaused: false,
  toggleMotion: vi.fn(),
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

vi.mock('@/context/motion-preference-context', () => ({
  useMotionPreference: () => ({
    isPaused: mocks.isPaused,
    mode: mocks.isPaused ? 'paused' : 'running',
    osReducedMotion: false,
    hasManualOverride: false,
    toggleMotion: mocks.toggleMotion,
    setPaused: vi.fn(),
    resetOverride: vi.fn(),
  }),
}));

vi.mock('@/components/layout/sidebar', () => ({
  Sidebar: () => <aside data-testid="mock-sidebar" />,
}));

vi.mock('@/components/layout/settings-modal', () => ({
  SettingsModal: () => null,
}));

vi.mock('@/hooks/use-navigation-shortcuts', () => ({
  useNavigationShortcuts: vi.fn(),
}));

vi.mock('@/hooks/use-modal-focus-trap', () => ({
  useModalFocusTrap: vi.fn(),
}));

import { MotionToggleButton } from '@/components/layout/motion-toggle-button';
import { ShellLayout } from '@/components/layout/shell-layout';

describe('Ambient motion toggle orb', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usePathname.mockReturnValue('/');
    mocks.isPaused = false;
  });

  it('renders as an icon-only accessible button with aria-pressed and invokes toggleMotion', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MotionToggleButton variant="display" />);

    const button = screen.getByRole('button', { name: 'Pause background animation' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveAttribute('title', 'Pause background animation');
    expect(button).toHaveAttribute('data-motion-toggle', 'display');
    expect(button).toHaveAttribute('data-motion-state', 'running');
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelector('.display-motion-glyph')).toBeInTheDocument();

    await user.click(button);
    expect(mocks.toggleMotion).toHaveBeenCalledTimes(1);

    mocks.isPaused = true;
    rerender(<MotionToggleButton variant="display" />);

    const pausedButton = screen.getByRole('button', { name: 'Play background animation' });
    expect(pausedButton).toHaveAttribute('aria-pressed', 'true');
    expect(pausedButton).toHaveAttribute('data-motion-state', 'paused');
    expect(pausedButton.textContent?.trim()).toBe('');
  });

  it('renders the display orb inside #main-workspace on standard routes, auth variant on /auth, and omits it on /chat', () => {
    mocks.usePathname.mockReturnValue('/');
    const { container, rerender } = render(
      <ShellLayout>
        <div>Home Content</div>
      </ShellLayout>
    );

    const workspace = container.querySelector('#main-workspace');
    const mobileHeader = container.querySelector('.mobile-header');
    const mobileNav = container.querySelector('.mobile-bottom-nav');

    expect(workspace?.querySelector('[data-motion-toggle="display"]')).toBeInTheDocument();
    expect(mobileHeader?.querySelector('[data-motion-toggle]')).not.toBeInTheDocument();
    expect(mobileNav?.querySelector('[data-motion-toggle]')).not.toBeInTheDocument();

    mocks.usePathname.mockReturnValue('/auth');
    rerender(
      <ShellLayout>
        <div>Auth Content</div>
      </ShellLayout>
    );
    expect(container.querySelector('[data-motion-toggle="auth"]')).toBeInTheDocument();
    expect(container.querySelector('[data-motion-toggle="display"]')).not.toBeInTheDocument();

    mocks.usePathname.mockReturnValue('/chat');
    rerender(
      <ShellLayout>
        <div>Chat Content</div>
      </ShellLayout>
    );
    expect(container.querySelector('[data-motion-toggle]')).not.toBeInTheDocument();
  });
});
