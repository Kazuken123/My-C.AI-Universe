'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export type StatusBannerVariant = 'error' | 'success' | 'info';

export interface StatusBannerProps extends React.HTMLAttributes<HTMLDivElement> {
  variant: StatusBannerVariant;
  /**
   * When true, omits default Tailwind banner styling so callers using custom CSS
   * classes or wrapper layouts (e.g. `.notice` or `DoubleBezel`) retain exact visual parity.
   */
  unstyled?: boolean;
}

const VARIANT_CLASSES: Record<StatusBannerVariant, string> = {
  error: 'flex items-center gap-2.5 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300',
  success: 'flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300',
  info: 'flex items-center gap-2.5 rounded-lg border border-accent/30 bg-accent/10 p-3 text-xs text-accent',
};

export function StatusBanner({
  variant,
  unstyled = false,
  className,
  children,
  ...props
}: StatusBannerProps) {
  const isError = variant === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? undefined : 'polite'}
      className={unstyled ? className : cn(VARIANT_CLASSES[variant], className)}
      {...props}
    >
      {children}
    </div>
  );
}
