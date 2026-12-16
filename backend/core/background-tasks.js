import { logger, sanitizeText } from './logger.js';

const RECENT_LIMIT = 25;

/**
 * Tracks fire-and-forget post-turn background tasks so graceful shutdown (SIGTERM)
 * can drain in-flight persistence work before closing DB handles.
 */
export class BackgroundTaskRegistry {
  constructor({ log = logger } = {}) {
    this.active = new Set();
    this.log = log;
    this.completedCount = 0;
    this.failedCount = 0;
    this.recentTasks = [];
  }

  get activeCount() {
    return this.active.size;
  }

  getStats() {
    return {
      activeCount: this.activeCount,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      recentTasks: this.recentTasks.map(task => ({ ...task }))
    };
  }

  /**
   * Register a promise or async factory as a tracked background task.
   * @template T
   * @param {Promise<T>|(() => Promise<T>)} taskOrFn
   * @param {string} [label]
   * @returns {Promise<T|null>}
   */
  track(taskOrFn, label = 'background-task') {
    const task = {
      description: sanitizeText(label).slice(0, 160),
      status: 'active',
      startedAt: new Date().toISOString(),
      finishedAt: null
    };
    this.recentTasks.unshift(task);
    if (this.recentTasks.length > RECENT_LIMIT) this.recentTasks.pop();

    const fail = (event, err) => {
      this.failedCount++;
      task.status = 'failed';
      task.finishedAt = new Date().toISOString();
      this.log.warn(event, { label: task.description, error: sanitizeText(err?.message) });
      return null;
    };
    let promise;
    try {
      promise = typeof taskOrFn === 'function' ? Promise.resolve(taskOrFn()) : Promise.resolve(taskOrFn);
    } catch (err) {
      return Promise.resolve(fail('background_task.sync_error', err));
    }

    const wrapped = promise
      .then(value => {
        this.completedCount++;
        task.status = 'completed';
        task.finishedAt = new Date().toISOString();
        return value;
      }, err => fail('background_task.failed', err))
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
