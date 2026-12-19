/**
 * Shared Motion Preference Controller
 * Single source of truth for OS `prefers-reduced-motion: reduce` and persisted
 * user pause/play override across AmbientMotionCanvas, OrbitMotion, UniverseScene,
 * and React UI controls.
 */

export const MOTION_STORAGE_KEY = 'ambient_motion_disabled';
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readStoredOverride(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(MOTION_STORAGE_KEY);
    if (raw === 'true' || raw === '1') return 'paused';
    if (raw === 'false' || raw === '0') return 'running';
  } catch {}
  return null;
}

function writeStoredOverride(storage, override) {
  if (!storage) return;
  try {
    if (override === 'paused' && typeof storage.setItem === 'function') {
      storage.setItem(MOTION_STORAGE_KEY, 'true');
    } else if (override === 'running' && typeof storage.setItem === 'function') {
      storage.setItem(MOTION_STORAGE_KEY, 'false');
    } else if (override === null && typeof storage.removeItem === 'function') {
      storage.removeItem(MOTION_STORAGE_KEY);
    }
  } catch {}
}

function addMediaChangeListener(mediaQuery, handler) {
  if (!mediaQuery) return () => {};
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', handler);
    return () => {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handler);
      }
    };
  }
  // Fallback for older WebKit builds where MediaQueryList only supports addListener.
  if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(handler);
    return () => {
      if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handler);
      }
    };
  }
  return () => {};
}

function getSafeStorage(env, win) {
  try {
    if (env?.localStorage) return env.localStorage;
  } catch {}
  try {
    if (win?.localStorage) return win.localStorage;
  } catch {}
  return null;
}

function getSafeMediaQuery(win) {
  try {
    return typeof win?.matchMedia === 'function' ? win.matchMedia(REDUCED_MOTION_QUERY) : null;
  } catch {
    return null;
  }
}

export function createMotionController(env = globalThis) {
  const win = env?.window;
  const doc = env?.document;
  const storage = getSafeStorage(env, win);
  const listeners = new Set();

  const mediaQuery = getSafeMediaQuery(win);

  let override = readStoredOverride(storage);
  let osReducedMotion = Boolean(mediaQuery?.matches);
  let destroyed = false;

  const computePaused = () => (override !== null ? override === 'paused' : osReducedMotion);

  const getState = () => {
    const paused = computePaused();
    return {
      paused,
      mode: paused ? 'paused' : 'running',
      override,
      osReducedMotion,
      hasManualOverride: override !== null,
    };
  };

  const syncDom = (state) => {
    const root = doc?.documentElement;
    if (root && root.dataset) {
      root.dataset.orbitMotion = state.mode;
    }
  };

  const notify = () => {
    const state = getState();
    syncDom(state);
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch {}
    }
    return state;
  };

  const handleMediaChange = (event) => {
    if (destroyed) return;
    const nextOs = typeof event?.matches === 'boolean' ? event.matches : Boolean(mediaQuery?.matches);
    if (nextOs === osReducedMotion) return;
    const prevPaused = computePaused();
    osReducedMotion = nextOs;
    if (override === null || prevPaused !== computePaused()) {
      notify();
    } else {
      // Still notify subscribers so osReducedMotion metadata stays fresh.
      notify();
    }
  };

  const removeMediaListener = addMediaChangeListener(mediaQuery, handleMediaChange);

  let storageController = null;
  let storageAttached = false;

  const handleStorage = (event) => {
    if (destroyed) return;
    if (event?.key && event.key !== MOTION_STORAGE_KEY) return;
    const nextOverride = readStoredOverride(storage);
    if (nextOverride === override) return;
    override = nextOverride;
    notify();
  };

  const attachStorageListener = () => {
    if (destroyed || storageAttached || typeof win?.addEventListener !== 'function') return;
    storageController = typeof AbortController === 'function' ? new AbortController() : null;
    win.addEventListener(
      'storage',
      handleStorage,
      storageController ? { signal: storageController.signal } : undefined
    );
    storageAttached = true;
  };

  const detachStorageListener = () => {
    if (!storageAttached) return;
    storageAttached = false;
    if (storageController) {
      storageController.abort();
      storageController = null;
    }
    if (typeof win?.removeEventListener === 'function') {
      win.removeEventListener('storage', handleStorage);
    }
  };

  // Apply initial state to DOM root immediately.
  syncDom(getState());

  const controller = {
    isPaused() {
      return computePaused();
    },

    getState,

    setPaused(paused, { persist = true } = {}) {
      const nextOverride = paused ? 'paused' : 'running';
      override = nextOverride;
      if (persist) {
        writeStoredOverride(storage, nextOverride);
      }
      return notify();
    },

    toggle() {
      const nextPaused = !computePaused();
      controller.setPaused(nextPaused, { persist: true });
      return nextPaused;
    },

    resetOverride() {
      override = null;
      writeStoredOverride(storage, null);
      osReducedMotion = Boolean(mediaQuery?.matches);
      return notify();
    },

    syncFromEnvironment() {
      override = readStoredOverride(storage);
      osReducedMotion = Boolean(mediaQuery?.matches);
      const state = getState();
      syncDom(state);
      return state;
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      if (listeners.size === 0) {
        attachStorageListener();
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          detachStorageListener();
        }
      };
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      removeMediaListener();
      detachStorageListener();
      listeners.clear();
      if (win && win.__motionController === controller) {
        delete win.__motionController;
      }
    },
  };

  return controller;
}

export function getMotionController(env = globalThis) {
  const win = env?.window;
  if (!win) {
    return createMotionController(env);
  }
  if (!win.__motionController) {
    win.__motionController = createMotionController(env);
  }
  return win.__motionController;
}
