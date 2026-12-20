import { AIError } from '../../core/errors.js';

export const LIVE_TURN_DEADLINE_MS = 5000;
export const MAX_TURN_DEADLINE_MS = LIVE_TURN_DEADLINE_MS;
export const MIN_FALLBACK_BUDGET_MS = 1000;

/**
 * Create a shared per-turn wall-clock AbortController deadline.
 * Callers MUST invoke `dispose()` in a `finally` block to prevent timer leaks.
 *
 * @param {number} [budgetMs=5000]
 * @param {AbortSignal|null} [parentSignal=null]
 */
export function createTurnDeadline(budgetMs = LIVE_TURN_DEADLINE_MS, parentSignal = null) {
  const parsedBudget = Number(budgetMs);
  let safeBudget = LIVE_TURN_DEADLINE_MS;
  if (Number.isFinite(parsedBudget) && parsedBudget > 0) {
    const flooredBudget = Math.floor(parsedBudget);
    if (flooredBudget > 0 && flooredBudget <= MAX_TURN_DEADLINE_MS) {
      safeBudget = flooredBudget;
    }
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  const deadlineAt = startedAt + safeBudget;
  let disposed = false;

  const createTimeoutError = () => {
    const err = new AIError('Turn deadline exceeded', 504);
    err.code = 'TURN_DEADLINE_EXCEEDED';
    return err;
  };

  let onParentAbort = null;
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason || createTimeoutError());
    } else {
      onParentAbort = () => {
        if (!controller.signal.aborted) {
          controller.abort(parentSignal.reason || createTimeoutError());
        }
      };
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  let timer = null;
  if (!controller.signal.aborted) {
    timer = setTimeout(() => {
      if (!controller.signal.aborted) {
        controller.abort(createTimeoutError());
      }
    }, safeBudget);
    timer.unref?.();
  }

  const remainingMs = () => Math.max(0, deadlineAt - Date.now());
  const isExpired = () => controller.signal.aborted || remainingMs() <= 0;
  const hasBudget = (minMs = 1) => !controller.signal.aborted && remainingMs() >= minMs;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener('abort', onParentAbort);
      onParentAbort = null;
    }
  };

  return {
    budgetMs: safeBudget,
    startedAt,
    deadlineAt,
    controller,
    signal: controller.signal,
    remainingMs,
    isExpired,
    hasBudget,
    dispose
  };
}
