import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock('next/link', () => ({
  default: React.forwardRef<
    HTMLAnchorElement,
    React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
  >(function MockLink({ href, children, ...rest }, ref) {
    return (
      <a ref={ref} href={href} {...rest}>
        {children}
      </a>
    );
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

import { DiscoverModeNav } from '@/components/layout/discover-mode-nav';
import { consumeDiscoverTransition } from '@/lib/discover-transition';

describe('DiscoverModeNav', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders sliding thumb, marks active mode with aria-current, sets leave direction, and navigates on click', () => {
    const { container } = render(
      <div className="content-container">
        <DiscoverModeNav active="characters" />
      </div>
    );

    const nav = screen.getByRole('navigation', { name: 'Discover mode' });
    expect(nav).toHaveClass('atlas-discover-mode-toggle');
    expect(nav).toHaveAttribute('data-active-mode', 'characters');
    expect(container.querySelector('.discover-mode-thumb')).toBeInTheDocument();

    const charLink = screen.getByRole('link', { name: 'Characters' });
    const storiesLink = screen.getByRole('link', { name: 'Stories' });
    expect(charLink).toHaveAttribute('aria-current', 'page');
    expect(storiesLink).toHaveAttribute('href', '/stories');
    expect(storiesLink).not.toHaveAttribute('aria-current');

    // Click Stories tab -> records transition, sets data-leave-dir, then calls router.push('/stories')
    fireEvent.click(storiesLink);

    expect(container.querySelector('.content-container')).toHaveAttribute('data-leave-dir', 'to-left');
    expect(nav).toHaveAttribute('data-active-mode', 'stories');
    expect(consumeDiscoverTransition('stories')).toBe('from-right');
    expect(mocks.push).not.toHaveBeenCalled();

    vi.advanceTimersByTime(160);
    expect(mocks.push).toHaveBeenCalledWith('/stories');
  });
});
