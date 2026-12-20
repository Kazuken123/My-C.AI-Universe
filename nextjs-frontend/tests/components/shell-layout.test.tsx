import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShellLayout } from '@/components/layout/shell-layout';

let mockPathname = '/';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/components/layout/sidebar', () => ({
  Sidebar: ({ isCollapsed, onToggleCollapse }: { isCollapsed: boolean; onToggleCollapse: () => void }) => (
    <aside data-testid="mock-sidebar" data-collapsed={String(isCollapsed)}>
      <button type="button" onClick={onToggleCollapse}>Toggle Sidebar</button>
    </aside>
  ),
}));

vi.mock('@/components/layout/settings-modal', () => ({
  SettingsModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div role="dialog">Settings Open</div> : null),
}));

function CrashOnDemand({ shouldCrash }: { shouldCrash: boolean }) {
  if (shouldCrash) {
    throw new Error('Simulated workspace crash');
  }
  return <div>Workspace healthy content</div>;
}

function RecoverableChild() {
  const [crash, setCrash] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setCrash(false)}>Fix State</button>
      <CrashOnDemand shouldCrash={crash} />
    </div>
  );
}

describe('ShellLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockPathname = '/';
  });

  it('renders sidebar, workspace, mobile navigation, and persists sidebar collapse toggle', async () => {
    const user = userEvent.setup();
    render(
      <ShellLayout>
        <div>Discover Content</div>
      </ShellLayout>
    );

    expect(screen.getByTestId('mock-sidebar')).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByText('Discover Content')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /mobile navigation/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(screen.getByTestId('mock-sidebar')).toHaveAttribute('data-collapsed', 'true');
    expect(localStorage.getItem('cai_sidebar_collapsed')).toBe('true');
  });

  it('uses standalone chrome on /auth without sidebar', () => {
    mockPathname = '/auth';
    render(
      <ShellLayout>
        <div>Auth Gateway</div>
      </ShellLayout>
    );

    expect(screen.getByText('Auth Gateway')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-sidebar')).not.toBeInTheDocument();
  });

  it('contains workspace render errors in ErrorBoundary while keeping navigation available', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <ShellLayout>
        <RecoverableChild />
      </ShellLayout>
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong in this view/i);
    expect(screen.getByText(/Simulated workspace crash/i)).toBeInTheDocument();
    // Sidebar and navigation remain intact outside the crashed workspace boundary
    expect(screen.getByTestId('mock-sidebar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();

    consoleError.mockRestore();
  });
});
