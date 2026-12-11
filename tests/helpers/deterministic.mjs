/**
 * Shared deterministic test helpers for Node 22+ native node:test suites.
 * Provides deferred barriers, mock-timer clock wrappers, and automatic t.after cleanup
 * for process.env and globalThis mutations.
 */

/**
 * Creates a manually controlled Promise.
 * @template T
 */
export function createDeferred() {
  let resolve;
  let reject;
  let settled = false;
  const promise = new Promise((res, rej) => {
    resolve = (value) => {
      if (settled) return;
      settled = true;
      res(value);
    };
    reject = (err) => {
      if (settled) return;
      settled = true;
      rej(err);
    };
  });
  return {
    promise,
    resolve,
    reject,
    isSettled: () => settled,
  };
}

/**
 * Creates a concurrency barrier that waits until `expectedCount` callers arrive
 * before releasing them deterministically without real-time setTimeout sleeps.
 * @param {number} expectedCount
 */
export function createBarrier(expectedCount) {
  const target = Math.max(1, Math.floor(Number(expectedCount) || 1));
  let arrivedCount = 0;
  const allArrived = createDeferred();
  const gate = createDeferred();

  return {
    get arrived() {
      return arrivedCount;
    },
    arrive() {
      arrivedCount += 1;
      if (arrivedCount >= target) {
        allArrived.resolve(arrivedCount);
      }
      return gate.promise;
    },
    waitForArrivals() {
      return allArrived.promise;
    },
    release(value) {
      gate.resolve(value);
    },
    reject(err) {
      gate.reject(err);
    },
  };
}

/**
 * Flushes pending Promise microtasks deterministically.
 * @param {number} [turns=4]
 */
export async function flushMicrotasks(turns = 4) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Enables node:test mock timers with automatic t.after reset.
 * @param {import('node:test').TestContext} t
 * @param {{ apis?: Array<'setTimeout' | 'setInterval' | 'setImmediate' | 'Date'>, now?: number | Date }} [options]
 */
export function useFakeClock(t, options = {}) {
  if (!t || !t.mock || !t.mock.timers) {
    throw new Error('useFakeClock requires a node:test TestContext with mock.timers');
  }
  const enableOpts = {
    apis: options.apis || ['setTimeout', 'setInterval', 'Date'],
  };
  if (options.now !== undefined) {
    enableOpts.now = options.now;
  }
  t.mock.timers.enable(enableOpts);

  let resetDone = false;
  const reset = () => {
    if (resetDone) return;
    resetDone = true;
    t.mock.timers.reset();
  };
  if (typeof t.after === 'function') {
    t.after(reset);
  }

  return {
    tick: (ms) => t.mock.timers.tick(ms),
    setTime: (ms) => t.mock.timers.setTime(ms),
    runAll: () => t.mock.timers.runAll(),
    reset,
  };
}

/**
 * Applies temporary process.env overrides and restores original values automatically via t.after.
 * Pass `t = null` for module-level setup and call the returned `restore()` inside `after()` or `finally`.
 * @param {import('node:test').TestContext | null | undefined} t
 * @param {Record<string, string | number | boolean | null | undefined>} overrides
 */
export function stubEnv(t, overrides) {
  const snapshot = new Map();
  for (const [key, value] of Object.entries(overrides || {})) {
    const existed = Object.prototype.hasOwnProperty.call(process.env, key);
    snapshot.set(key, { existed, value: process.env[key] });
    if (value === undefined || value === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    for (const [key, prev] of snapshot.entries()) {
      if (prev.existed) {
        process.env[key] = prev.value;
      } else {
        delete process.env[key];
      }
    }
  };

  if (t && typeof t.after === 'function') {
    t.after(restore);
  }
  return restore;
}

/**
 * Temporarily replaces a property on globalThis and restores its original descriptor via t.after.
 * @param {import('node:test').TestContext | null | undefined} t
 * @param {string | symbol} key
 * @param {unknown} value
 */
export function stubGlobal(t, key, value) {
  const existed = Object.prototype.hasOwnProperty.call(globalThis, key);
  const previousDescriptor = existed ? Object.getOwnPropertyDescriptor(globalThis, key) : undefined;

  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    if (existed && previousDescriptor) {
      Object.defineProperty(globalThis, key, previousDescriptor);
    } else {
      delete globalThis[key];
    }
  };

  if (t && typeof t.after === 'function') {
    t.after(restore);
  }
  return restore;
}

/**
 * Installs an isolated in-memory globalThis.localStorage stub with automatic t.after restoration.
 * @param {import('node:test').TestContext | null | undefined} t
 * @param {Record<string, string>} [initial]
 */
export function installMemoryLocalStorage(t, initial = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(initial)) {
    store.set(String(k), String(v));
  }
  const storage = {
    get length() {
      return store.size;
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => {
      store.set(String(k), String(v));
    },
    removeItem: (k) => {
      store.delete(String(k));
    },
    clear: () => {
      store.clear();
    },
  };
  const restore = stubGlobal(t, 'localStorage', storage);
  return { storage, store, restore };
}
