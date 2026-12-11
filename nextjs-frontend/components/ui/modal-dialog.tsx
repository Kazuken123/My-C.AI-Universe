'use client';

import React, { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { getFocusableElements, restoreFocusTarget } from '@/hooks/use-modal-focus-trap';
import { cn } from '@/lib/utils';

export interface ModalDialogProps {
  isOpen: boolean;
  onClose: () => void;
  variant?: 'modal' | 'drawer';
  labelledBy?: string;
  ariaLabel?: string;
  id?: string;
  className?: string;
  style?: React.CSSProperties;
  initialFocusRef?: RefObject<HTMLElement>;
  fallbackFocusRef?: RefObject<HTMLElement>;
  closeOnBackdropClick?: boolean;
  children: React.ReactNode;
}

function isOutsideDialogBounds(
  event: React.MouseEvent<HTMLDialogElement> | React.PointerEvent<HTMLDialogElement>,
  dialog: HTMLDialogElement
): boolean {
  if (event.target !== dialog) return false;
  // Ignore keyboard-triggered synthetic clicks (detail === 0, clientX/Y === 0).
  if (event.clientX === 0 && event.clientY === 0) return false;
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

/**
 * Shared accessible modal & slide-over drawer primitive backed by native HTML
 * `<dialog>` and `showModal()`.
 *
 * Provides top-layer stacking (including nested dialogs), Escape dismissal via
 * `onCancel`, backdrop click dismissal, initial focus placement, and focus
 * restoration with a fallback ref if the original trigger unmounted.
 */
export function ModalDialog({
  isOpen,
  onClose,
  variant = 'modal',
  labelledBy,
  ariaLabel,
  id,
  className,
  style,
  initialFocusRef,
  fallbackFocusRef,
  closeOnBackdropClick = true,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const pointerDownOnBackdropRef = useRef(false);

  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;

  const fallbackFocusRefRef = useRef(fallbackFocusRef);
  fallbackFocusRefRef.current = fallbackFocusRef;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!wasOpenRef.current) {
        const activeEl = document.activeElement;
        previouslyFocusedRef.current = activeEl instanceof HTMLElement ? activeEl : null;
      }
      wasOpenRef.current = true;

      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }

      const preferred = initialFocusRefRef.current?.current ?? null;
      if (preferred && dialog.contains(preferred)) {
        preferred.focus({ preventScroll: true });
      } else if (!dialog.contains(document.activeElement)) {
        const focusables = getFocusableElements(dialog);
        if (focusables.length > 0) {
          focusables[0].focus({ preventScroll: true });
        } else {
          dialog.focus({ preventScroll: true });
        }
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (dialog.open) {
        dialog.close();
      }
      const opener = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      restoreFocusTarget(opener, fallbackFocusRefRef.current?.current ?? null);
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      if (dialog?.open) {
        dialog.close();
      }
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const opener = previouslyFocusedRef.current;
        previouslyFocusedRef.current = null;
        restoreFocusTarget(opener, fallbackFocusRefRef.current?.current ?? null);
      }
    };
  }, []);

  const handleCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || !closeOnBackdropClick) {
      pointerDownOnBackdropRef.current = false;
      return;
    }
    pointerDownOnBackdropRef.current = isOutsideDialogBounds(event, dialog);
  };

  const handleClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || !closeOnBackdropClick) return;
    const startedOnBackdrop = pointerDownOnBackdropRef.current;
    pointerDownOnBackdropRef.current = false;
    if (startedOnBackdrop && isOutsideDialogBounds(event, dialog)) {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id={id}
      tabIndex={-1}
      aria-labelledby={labelledBy}
      aria-label={!labelledBy ? ariaLabel : undefined}
      onCancel={handleCancel}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      style={style}
      className={cn(
        'ui-modal-dialog',
        variant === 'drawer' ? 'atlas-chat-dialog ui-modal-dialog--drawer' : 'ui-modal-dialog--modal',
        className
      )}
    >
      {isOpen ? children : null}
    </dialog>
  );
}
