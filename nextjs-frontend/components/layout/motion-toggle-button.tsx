'use client';

import React from 'react';
import { Play, Pause } from 'lucide-react';
import { useMotionPreference } from '@/context/motion-preference-context';
import { cn } from '@/lib/utils';

export type MotionToggleVariant = 'sidebar' | 'mobile' | 'auth';

interface MotionToggleButtonProps {
  variant: MotionToggleVariant;
  className?: string;
}

export function MotionToggleButton({ variant, className }: MotionToggleButtonProps) {
  const { isPaused, toggleMotion } = useMotionPreference();
  const label = isPaused ? 'Play motion' : 'Pause motion';
  const title = isPaused ? 'Resume ambient motion' : 'Pause ambient motion';
  const MotionIcon = isPaused ? Play : Pause;

  if (variant === 'mobile') {
    return (
      <button
        type="button"
        className={cn('icon-btn mobile-motion-btn', isPaused && 'is-paused', className)}
        aria-pressed={isPaused}
        aria-label={label}
        title={title}
        data-motion-toggle="mobile"
        onClick={toggleMotion}
      >
        <MotionIcon size="1em" strokeWidth={1.6} aria-hidden="true" />
      </button>
    );
  }

  if (variant === 'auth') {
    return (
      <button
        type="button"
        className={cn('auth-motion-toggle', isPaused && 'is-paused', className)}
        aria-pressed={isPaused}
        aria-label={label}
        title={title}
        data-motion-toggle="auth"
        onClick={toggleMotion}
      >
        <MotionIcon size="1em" strokeWidth={1.6} aria-hidden="true" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className={cn('sidebar-motion-toggle', isPaused && 'is-paused', className)}
      aria-pressed={isPaused}
      aria-label={label}
      title={title}
      data-motion-toggle="sidebar"
      onClick={toggleMotion}
    >
      <MotionIcon size="1em" strokeWidth={1.6} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
