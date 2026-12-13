'use client';

import React from 'react';
import { useMotionPreference } from '@/context/motion-preference-context';
import { cn } from '@/lib/utils';

export type MotionToggleVariant = 'display' | 'auth';

interface MotionToggleButtonProps {
  variant?: MotionToggleVariant;
  className?: string;
}

export function MotionToggleButton({ variant = 'display', className }: MotionToggleButtonProps) {
  const { isPaused, toggleMotion } = useMotionPreference();
  const label = isPaused ? 'Play background animation' : 'Pause background animation';

  return (
    <button
      type="button"
      className={cn(
        'display-motion-toggle',
        `display-motion-toggle--${variant}`,
        isPaused && 'is-paused',
        className
      )}
      aria-pressed={isPaused}
      aria-label={label}
      title={label}
      data-motion-toggle={variant}
      data-motion-state={isPaused ? 'paused' : 'running'}
      onClick={toggleMotion}
    >
      <span className="display-motion-ring" aria-hidden="true" />
      <svg
        className="display-motion-glyph"
        viewBox="0 0 18 18"
        width="15"
        height="15"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        {isPaused ? (
          <path
            d="M6.35 4.25c0-.72.78-1.17 1.4-.81l7.1 4.15a.93.93 0 0 1 0 1.62l-7.1 4.15c-.62.36-1.4-.09-1.4-.81V4.25Z"
            fill="currentColor"
          />
        ) : (
          <>
            <rect x="4.65" y="3.8" width="3.1" height="10.4" rx="1.25" fill="currentColor" />
            <rect x="10.25" y="3.8" width="3.1" height="10.4" rx="1.25" fill="currentColor" />
          </>
        )}
      </svg>
    </button>
  );
}
