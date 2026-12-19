import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import RouteError from '@/app/error';
import GlobalError from '@/app/global-error';
import NotFound from '@/app/not-found';
import { useNavigationShortcuts } from '@/hooks/use-navigation-shortcuts';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

function ThrowingWidget({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Widget render exploded');
  }
  return <div>Recovered widget content</div>;
}

function ShortcutHarness({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  useNavigationShortcuts({ onToggleSidebar });
  return <input type="text" placeholder="Search characters" />;
}

describe('Error boundaries, error routes, and navigation shortcuts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ErrorBoundary catches render errors and recovers when reset is clicked', async () => {
    const user = userEvent.setup();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldThrow = true;

    function DynamicChild() {
      return <ThrowingWidget shouldThrow={shouldThrow} />;
    }

    const onReset = vi.fn(() => {
      shouldThrow = false;
    });

    render(
      <ErrorBoundary onReset={onReset}>
        <DynamicChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong in this view/i);
    expect(screen.getByText('Widget render exploded')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /try again/i }));

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Recovered widget content')).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it('app/error.tsx renders recovery screen with working reset action and Discover link', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();

    render(<RouteError error={new Error('Route segment failure')} reset={reset} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/we hit an unexpected snag/i);
    expect(screen.getByText('Route segment failure')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to discover/i })).toHaveAttribute('href', '/');

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('app/global-error.tsx renders root recovery UI and invokes reset', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();

    render(<GlobalError error={new Error('Fatal root crash')} reset={reset} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/application recovery required/i);
    expect(screen.getByText('Fatal root crash')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('app/not-found.tsx renders 404 message with link back to Discover', () => {
    render(<NotFound />);

    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /discover characters/i })).toHaveAttribute('href', '/');
  });

  it('useNavigationShortcuts navigates on number keys and toggles sidebar on [', () => {
    const onToggleSidebar = vi.fn();
    render(<ShortcutHarness onToggleSidebar={onToggleSidebar} />);

    fireEvent.keyDown(window, { key: '2' });
    expect(mockPush).toHaveBeenCalledWith('/create');

    fireEvent.keyDown(window, { key: '[' });
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
  });
});
