'use client';

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if (el.closest('[inert], [hidden]')) return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

/**
 * Returns all keyboard-focusable, visible descendants inside `container`.
 */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return isElementVisible(el);
  });
}

export function restoreFocusTarget(
  primary: HTMLElement | null,
  fallback?: HTMLElement | null
): void {
  const target =
    primary && primary.isConnected && isElementVisible(primary)
      ? primary
      : fallback && fallback.isConnected && isElementVisible(fallback)
        ? fallback
        : null;

  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
}

export interface UseModalFocusTrapOptions {
  isActive: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onEscape?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  inertRefs?: Array<RefObject<HTMLElement | null>>;
}

/**
 * Lightweight modal focus trap for dual-mode responsive surfaces (such as the
 * mobile navigation drawer) that remain persistent landmarks on desktop.
 */
export function useModalFocusTrap({
  isActive,
  containerRef,
  onEscape,
  initialFocusRef,
  fallbackFocusRef,
  inertRefs,
}: UseModalFocusTrapOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasActiveRef = useRef(false);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const inertRefsRef = useRef(inertRefs);
  inertRefsRef.current = inertRefs;

  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;

  const fallbackFocusRefRef = useRef(fallbackFocusRef);
  fallbackFocusRefRef.current = fallbackFocusRef;

  useEffect(() => {
    const container = containerRef.current;
    if (!isActive || !container) {
      return;
    }

    wasActiveRef.current = true;
    const activeEl = document.activeElement;
    previousFocusRef.current = activeEl instanceof HTMLElement ? activeEl : null;

    const inertElements: HTMLElement[] = [];
    for (const ref of inertRefsRef.current ?? []) {
      const el = ref.current;
      if (el && el !== container && !container.contains(el)) {
        el.inert = true;
        el.setAttribute('inert', '');
        inertElements.push(el);
      }
    }

    const preferredInitial = initialFocusRefRef.current?.current ?? null;
    if (preferredInitial && container.contains(preferredInitial) && isElementVisible(preferredInitial)) {
      preferredInitial.focus({ preventScroll: true });
    } else {
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus({ preventScroll: true });
      } else {
        container.focus({ preventScroll: true });
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onEscapeRef.current) {
          event.preventDefault();
          onEscapeRef.current();
        }
        return;
      }

      if (event.key !== 'Tab') return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;

      if (!(current instanceof HTMLElement) || !container.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }

      if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);

      for (const el of inertElements) {
        el.inert = false;
        el.removeAttribute('inert');
      }

      if (wasActiveRef.current) {
        wasActiveRef.current = false;
        const opener = previousFocusRef.current;
        previousFocusRef.current = null;

        // Avoid stealing focus if a top-layer native <dialog> just opened.
        const hasOpenTopLayerDialog = Boolean(document.querySelector('dialog[open]'));
        if (!hasOpenTopLayerDialog) {
          restoreFocusTarget(opener, fallbackFocusRefRef.current?.current ?? null);
        }
      }
    };
  }, [isActive, containerRef]);
}
