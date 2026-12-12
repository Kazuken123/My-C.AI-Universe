'use client';

import React from 'react';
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
  const iconClass = isPaused ? 'ph-light ph-play' : 'ph-light ph-pause';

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
        <i className={iconClass} aria-hidden="true" />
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
        <i className={iconClass} aria-hidden="true" />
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
      <i className={iconClass} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
