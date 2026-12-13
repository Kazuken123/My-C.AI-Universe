export type ShortcutMode = 'single' | 'modifier' | 'off';

export const SHORTCUT_MODE_STORAGE_KEY = 'cai_keyboard_shortcuts_mode';
export const SHORTCUT_MODE_EVENT = 'cai:shortcuts-mode-change';

export type NavigationShortcutAction =
  | { type: 'route'; path: string }
  | { type: 'toggle-sidebar' }
  | { type: 'focus-search' };

export interface ShortcutKeyEventLike {
  key: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export function isValidShortcutMode(value: unknown): value is ShortcutMode {
  return value === 'single' || value === 'modifier' || value === 'off';
}

export function getShortcutMode(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): ShortcutMode {
  if (!storage) return 'single';
  try {
    const raw = storage.getItem(SHORTCUT_MODE_STORAGE_KEY);
    return isValidShortcutMode(raw) ? raw : 'single';
  } catch {
    return 'single';
  }
}

export function setShortcutMode(
  mode: ShortcutMode,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (storage) {
    try {
      storage.setItem(SHORTCUT_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(SHORTCUT_MODE_EVENT, { detail: mode }));
  }
}

function resolveModifierKeyTarget(key: string, code?: string): NavigationShortcutAction | null {
  if (key === '1' || code === 'Digit1') return { type: 'route', path: '/' };
  if (key === '2' || code === 'Digit2') return { type: 'route', path: '/create' };
  if (key === '3' || code === 'Digit3') return { type: 'route', path: '/chats' };
  if (key === '4' || code === 'Digit4') return { type: 'route', path: '/personas' };
  if (key === '[' || code === 'BracketLeft') return { type: 'toggle-sidebar' };
  if (key === '/' || code === 'Slash') return { type: 'focus-search' };
  return null;
}

export function resolveNavigationShortcutAction(
  event: ShortcutKeyEventLike,
  mode: ShortcutMode
): NavigationShortcutAction | null {
  if (mode === 'off') return null;

  const hasCtrlOrMeta = Boolean(event.ctrlKey || event.metaKey);

  if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'b') {
    return { type: 'toggle-sidebar' };
  }

  if (mode === 'modifier') {
    if (!event.altKey || hasCtrlOrMeta) return null;
    return resolveModifierKeyTarget(event.key, event.code);
  }

  if (hasCtrlOrMeta || event.altKey) return null;
  if (event.key === '1') return { type: 'route', path: '/' };
  if (event.key === '2') return { type: 'route', path: '/create' };
  if (event.key === '3') return { type: 'route', path: '/chats' };
  if (event.key === '4') return { type: 'route', path: '/personas' };
  if (event.key === '[') return { type: 'toggle-sidebar' };
  if (event.key === '/') return { type: 'focus-search' };
  return null;
}
