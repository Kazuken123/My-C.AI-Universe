import { ALLOWED_PROVIDERS } from '../../shared/domain/provider-policy.js';
import { sanitizeText } from './logger.js';

// Fixed cardinality. Never retain requests, prompts, responses, or exception objects.
const providers = new Map(ALLOWED_PROVIDERS.map(name => [name, {
  totalCalls: 0,
  successes: 0,
  failures: 0,
  fallbackTriggers: 0,
  totalLatencyMs: 0,
  avgLatencyMs: 0,
  lastError: null,
  lastErrorAt: null,
  lastSuccessAt: null
}]));

export function getProviderStats() {
  return Object.fromEntries([...providers].map(([name, row]) => [name, { ...row }]));
}

export function recordProviderFallback(name) {
  const row = providers.get(name);
  if (row) row.fallbackTriggers++;
}

// Each attempt settles once, even when a provider ignores cancellation and replies late.
export function startProviderCall(name, signal) {
  const row = providers.get(name);
  const started = performance.now();
  let settled = false;
  const finish = (ok, error) => {
    if (settled || !row) return;
    settled = true;
    signal?.removeEventListener?.('abort', onAbort);
    row.totalCalls++;
    row.totalLatencyMs += Math.round(performance.now() - started);
    row.avgLatencyMs = Math.round(row.totalLatencyMs / row.totalCalls);
    const now = new Date().toISOString();
    if (ok) {
      row.successes++;
      row.lastSuccessAt = now;
    } else {
      row.failures++;
      row.lastErrorAt = now;
      row.lastError = sanitizeText(error?.message || (typeof error === 'string' && error) || 'Provider failed')
        .replace(/\s+/g, ' ').slice(0, 240);
    }
  };
  const onAbort = () => finish(false, signal.reason || 'Request aborted');
  if (row) signal?.addEventListener?.('abort', onAbort, { once: true });
  return { success: () => finish(true), fail: error => finish(false, error) };
}

export async function trackProviderCall(name, signal, invoke) {
  const attempt = startProviderCall(name, signal);
  try {
    const result = await invoke();
    attempt.success();
    return result;
  } catch (error) {
    attempt.fail(error);
    throw error;
  }
}
