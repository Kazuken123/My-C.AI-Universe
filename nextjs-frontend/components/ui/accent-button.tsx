'use client';

import React, { forwardRef } from 'react';
import { cn } from '@/lib/utils';

export type AccentButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export const AccentButton = forwardRef<HTMLButtonElement, AccentButtonProps>(
  ({ className, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'atlas-action atlas-action--primary inline-flex items-center justify-center transition-colors disabled:opacity-50',
        className,
        'bg-accent text-text-on-accent hover:bg-accent-hover'
      )}
      {...props}
    />
  )
);

AccentButton.displayName = 'AccentButton';
