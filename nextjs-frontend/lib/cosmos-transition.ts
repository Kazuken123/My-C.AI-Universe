import type { UniverseSceneSnapshot } from './scene/universe-scene';

type Destination = '/' | '/auth';
interface Handoff {
  to: Destination;
  at: number;
  read: () => UniverseSceneSnapshot;
}

// App Router keeps the shell alive. Never replay a phase across tabs or reloads.
let pending: Handoff | null = null;
const FRESH_MS = 1400;

export function cosmosDestination(url: string): Destination | null {
  const path = url.split(/[?#]/, 1)[0];
  if (path === '/') return '/';
  return path === '/auth' || path.startsWith('/auth/') ? '/auth' : null;
}

export function recordCosmosSnapshot(
  targetUrl: string,
  read: Handoff['read'],
  at = Date.now()
) {
  const to = cosmosDestination(targetUrl);
  pending = to ? { to, read, at } : null;
}

export function consumeCosmosSnapshot(currentUrl: string, now = Date.now()) {
  const record = pending;
  pending = null;
  if (!record || record.to !== cosmosDestination(currentUrl)) return null;
  const age = now - record.at;
  // Sample at mount, since the source keeps rendering through route loading.
  return age >= 0 && age <= FRESH_MS ? record.read() : null;
}

export function clearCosmosSnapshot() {
  pending = null;
}
