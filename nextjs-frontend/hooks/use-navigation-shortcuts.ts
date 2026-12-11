'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  getShortcutMode,
  isValidShortcutMode,
  resolveNavigationShortcutAction,
  SHORTCUT_MODE_EVENT,
  SHORTCUT_MODE_STORAGE_KEY,
  type ShortcutMode,
} from '@/lib/keyboard-shortcuts';

interface NavigationShortcutsOptions {
  onToggleSidebar?: () => void;
}

export function useNavigationShortcuts({ onToggleSidebar }: NavigationShortcutsOptions = {}) {
  const router = useRouter();
  const [shortcutMode, setShortcutModeState] = useState<ShortcutMode>('single');

  useEffect(() => {
    setShortcutModeState(getShortcutMode());

    const handleModeEvent = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      if (isValidShortcutMode(detail)) {
        setShortcutModeState(detail);
      } else {
        setShortcutModeState(getShortcutMode());
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === SHORTCUT_MODE_STORAGE_KEY) {
        setShortcutModeState(getShortcutMode());
      }
    };

    window.addEventListener(SHORTCUT_MODE_EVENT, handleModeEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(SHORTCUT_MODE_EVENT, handleModeEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    if (shortcutMode === 'off') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInputFocused =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement ||
        (activeEl as HTMLElement)?.isContentEditable;

      if (isInputFocused) return;

      const action = resolveNavigationShortcutAction(e, shortcutMode);
      if (!action) return;

      if (action.type === 'route') {
        e.preventDefault();
        router.push(action.path);
      } else if (action.type === 'toggle-sidebar') {
        e.preventDefault();
        onToggleSidebar?.();
      } else if (action.type === 'focus-search') {
        const searchInput = document.querySelector<HTMLInputElement>(
          'input[type="text"][placeholder*="search" i], input[type="text"][placeholder*="filter" i], #discoverSearch'
        );
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [router, onToggleSidebar, shortcutMode]);
}
