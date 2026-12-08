import { logger } from './logger.js';

/**
 * Tracks fire-and-forget post-turn background tasks so graceful shutdown (SIGTERM)
 * can drain in-flight persistence work before closing DB handles.
 */
export class BackgroundTaskRegistry {
  constructor({ log = logger } = {}) {
    this.active = new Set();
    this.log = log;
  }

  get activeCount() {
    return this.active.size;
  }

  /**
   * Register a promise or async factory as a tracked background task.
   * @template T
   * @param {Promise<T>|(() => Promise<T>)} taskOrFn
   * @param {string} [label]
   * @returns {Promise<T|null>}
   */
  track(taskOrFn, label = 'background-task') {
    let promise;
    try {
      promise = typeof taskOrFn === 'function' ? Promise.resolve(taskOrFn()) : Promise.resolve(taskOrFn);
    } catch (err) {
      this.log.warn('background_task.sync_error', { label, error: err?.message });
      return Promise.resolve(null);
    }

    const wrapped = promise
      .catch(err => {
        this.log.warn('background_task.failed', { label, error: err?.message });
        return null;
      })
      .finally(() => {
        this.active.delete(wrapped);
      });

    this.active.add(wrapped);
    return wrapped;
  }

  /**
   * Wait for all currently active background tasks up to timeoutMs.
   * @param {number} [timeoutMs]
   * @returns {Promise<{ drained: boolean, remaining: number }>}
   */
  async drain(timeoutMs = 5000) {
    if (this.active.size === 0) {
      return { drained: true, remaining: 0 };
    }

    let timer = null;
    try {
      const pending = Promise.allSettled([...this.active]);
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve('timeout'), Math.max(0, Number(timeoutMs) || 0));
        timer.unref?.();
      });
      const outcome = await Promise.race([pending, timeout]);
      return {
        drained: outcome !== 'timeout' && this.active.size === 0,
        remaining: this.active.size
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export const backgroundTaskRegistry = new BackgroundTaskRegistry();
