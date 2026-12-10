/**
 * Lightweight external store for live SSE streaming tokens.
 * Designed for React 18 `useSyncExternalStore` so high-frequency token updates
 * only re-render the subscribed streaming bubble instead of the full transcript.
 */
export interface StreamingBufferStore {
  getSnapshot: () => string;
  subscribe: (listener: () => void) => () => void;
  append: (token: string) => void;
  set: (value: string) => void;
  reset: () => void;
}

export function createStreamingBufferStore(initialValue = ''): StreamingBufferStore {
  let buffer = initialValue;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getSnapshot: () => buffer,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    append: (token) => {
      if (!token) return;
      buffer += token;
      notify();
    },
    set: (value) => {
      if (buffer === value) return;
      buffer = value;
      notify();
    },
    reset: () => {
      if (buffer === '') return;
      buffer = '';
      notify();
    },
  };
}
