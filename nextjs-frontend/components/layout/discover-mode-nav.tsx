'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  peekDiscoverTransition,
  recordDiscoverTransition,
  type DiscoverMode,
} from '@/lib/discover-transition';

function isDiscoverMotionAllowed(): boolean {
  if (typeof document === 'undefined') return true;
  const mode = document.documentElement?.dataset?.orbitMotion;
  if (mode === 'paused') return false;
  if (mode === 'running') return true;
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

interface ThumbMetrics {
  x: number;
  width: number;
  animate: boolean;
  ready: boolean;
}

const LEAVE_DELAY_MS = 155;

export function DiscoverModeNav({ active }: { active: DiscoverMode }) {
  const router = useRouter();
  const navRef = useRef<HTMLElement>(null);
  const charRef = useRef<HTMLAnchorElement>(null);
  const storyRef = useRef<HTMLAnchorElement>(null);
  const hasMountedRef = useRef(false);
  const navTimerRef = useRef<number | null>(null);

  const [displayMode, setDisplayMode] = useState<DiscoverMode>(active);
  const [thumb, setThumb] = useState<ThumbMetrics>({
    x: 0,
    width: 0,
    animate: false,
    ready: false,
  });

  useEffect(() => {
    setDisplayMode(active);
  }, [active]);

  useEffect(() => {
    return () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
        navTimerRef.current = null;
      }
    };
  }, []);

  const measureMode = useCallback((mode: DiscoverMode): { x: number; width: number } | null => {
    const target = mode === 'characters' ? charRef.current : storyRef.current;
    if (!target) return null;
    return {
      x: target.offsetLeft,
      width: target.offsetWidth,
    };
  }, []);

  useLayoutEffect(() => {
    const targetMetrics = measureMode(displayMode);
    if (!targetMetrics) return;

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      const allowMotion = isDiscoverMotionAllowed();
      const { from } = peekDiscoverTransition(active);
      const startMetrics = allowMotion && from && from !== active ? measureMode(from) : null;
      if (startMetrics) {
        setThumb({
          x: startMetrics.x,
          width: startMetrics.width,
          animate: false,
          ready: true,
        });
        let frame2 = 0;
        const frame1 = window.requestAnimationFrame(() => {
          frame2 = window.requestAnimationFrame(() => {
            const settled = measureMode(active);
            if (!settled) return;
            setThumb({
              x: settled.x,
              width: settled.width,
              animate: true,
              ready: true,
            });
          });
        });
        return () => {
          window.cancelAnimationFrame(frame1);
          if (frame2) window.cancelAnimationFrame(frame2);
        };
      }

      setThumb({
        x: targetMetrics.x,
        width: targetMetrics.width,
        animate: false,
        ready: true,
      });
      return;
    }

    setThumb({
      x: targetMetrics.x,
      width: targetMetrics.width,
      animate: isDiscoverMotionAllowed(),
      ready: true,
    });
  }, [active, displayMode, measureMode]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    let skippedInitial = false;
    const sync = () => {
      const m = measureMode(displayMode);
      if (!m) return;
      setThumb((prev) => {
        if (
          prev.ready &&
          Math.abs(m.x - prev.x) < 0.5 &&
          Math.abs(m.width - prev.width) < 0.5
        ) {
          return prev;
        }
        return {
          x: m.x,
          width: m.width,
          animate: false,
          ready: prev.ready || m.width > 0,
        };
      });
    };
    const observer = new ResizeObserver(() => {
      if (!skippedInitial) {
        skippedInitial = true;
        return;
      }
      sync();
    });
    observer.observe(nav);
    if (document.fonts && document.fonts.status !== 'loaded') {
      document.fonts.ready.then(sync).catch(() => {});
    }
    return () => observer.disconnect();
  }, [displayMode, measureMode]);

  const handleSelect = (
    event: React.MouseEvent<HTMLAnchorElement>,
    target: DiscoverMode,
    href: string
  ) => {
    if (target === active) {
      event.preventDefault();
      return;
    }
    recordDiscoverTransition(active, target);
    setDisplayMode(target);

    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }

    event.preventDefault();
    if (!isDiscoverMotionAllowed()) {
      router.push(href);
      return;
    }
    const container = navRef.current?.closest('.content-container');
    if (container) {
      container.setAttribute('data-leave-dir', target === 'stories' ? 'to-left' : 'to-right');
    }
    if (navTimerRef.current !== null) {
      window.clearTimeout(navTimerRef.current);
    }
    navTimerRef.current = window.setTimeout(() => {
      navTimerRef.current = null;
      router.push(href);
    }, LEAVE_DELAY_MS);
  };

  return (
    <nav
      ref={navRef}
      className="atlas-discover-mode-toggle"
      aria-label="Discover mode"
      data-active-mode={displayMode}
      data-thumb-ready={thumb.ready ? 'true' : 'false'}
    >
      <span
        className="discover-mode-thumb"
        aria-hidden="true"
        data-animate={thumb.animate ? 'true' : 'false'}
        style={
          thumb.ready
            ? {
                width: `${thumb.width}px`,
                transform: `translate3d(${thumb.x}px, 0, 0)`,
                opacity: 1,
              }
            : { opacity: 0 }
        }
      />
      <Link
        ref={charRef}
        href="/"
        onClick={(e) => handleSelect(e, 'characters', '/')}
        className={`discover-mode-btn ${displayMode === 'characters' ? 'active' : ''}`}
        aria-current={active === 'characters' ? 'page' : undefined}
      >
        Characters
      </Link>
      <Link
        ref={storyRef}
        href="/stories"
        onClick={(e) => handleSelect(e, 'stories', '/stories')}
        className={`discover-mode-btn ${displayMode === 'stories' ? 'active' : ''}`}
        aria-current={active === 'stories' ? 'page' : undefined}
      >
        Stories
      </Link>
    </nav>
  );
}
