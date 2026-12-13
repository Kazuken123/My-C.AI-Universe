'use client';

import React, { useId } from 'react';
import { cn } from '@/lib/utils';

export interface FormFieldControlProps {
  id: string;
  describedBy?: string;
}

export interface FormFieldProps {
  label: string;
  required?: boolean;
  srOnlyLabel?: boolean;
  labelExtra?: React.ReactNode;
  hint?: React.ReactNode;
  variant?: 'tailwind' | 'studio';
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  labelClassName?: string;
  labelStyle?: React.CSSProperties;
  hintClassName?: string;
  children: (control: FormFieldControlProps) => React.ReactNode;
}

export function FormField({
  label,
  required = false,
  srOnlyLabel = false,
  labelExtra,
  hint,
  variant = 'tailwind',
  id,
  className,
  style,
  labelClassName,
  labelStyle,
  hintClassName,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const hintId = hint ? `${controlId}-hint` : undefined;

  const isStudio = variant === 'studio';
  const wrapperClass = isStudio
    ? cn('form-group', className)
    : cn(!srOnlyLabel && 'space-y-1.5', className);

  const labelElement = (
    <label
      htmlFor={controlId}
      className={cn(
        srOnlyLabel
          ? 'sr-only'
          : isStudio
            ? undefined
            : 'font-mono text-xs text-text-secondary',
        labelClassName
      )}
      style={labelStyle}
    >
      {label}
      {required && !srOnlyLabel && (
        isStudio ? (
          ' *'
        ) : (
          <>
            {' '}
            <span className="text-accent" aria-hidden="true">
              *
            </span>
          </>
        )
      )}
    </label>
  );

  return (
    <div className={wrapperClass} style={style}>
      {labelExtra && !srOnlyLabel ? (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {labelElement}
          {labelExtra}
        </div>
      ) : (
        labelElement
      )}

      {children({ id: controlId, describedBy: hintId })}

      {hint && (
        <p
          id={hintId}
          className={cn(isStudio ? 'hint' : 'text-[11px] text-text-muted', hintClassName)}
        >
          {hint}
        </p>
      )}
    </div>
  );
}
