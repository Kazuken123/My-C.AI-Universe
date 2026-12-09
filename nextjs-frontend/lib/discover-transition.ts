export type DiscoverMode = 'characters' | 'stories';
export type DiscoverEnterDirection = 'from-left' | 'from-right' | 'none';

interface TransitionRecord {
  from: DiscoverMode;
  to: DiscoverMode;
  at: number;
}

const STORAGE_KEY = 'cai_discover_mode_transition';
const FRESH_MS = 1400;

let memoryRecord: TransitionRecord | null = null;

function nowMs(customNow?: number): number {
  return typeof customNow === 'number' ? customNow : Date.now();
}

export function getDiscoverDirection(
  from: DiscoverMode,
  to: DiscoverMode
): DiscoverEnterDirection {
  if (from === to) return 'none';
  return from === 'characters' && to === 'stories' ? 'from-right' : 'from-left';
}

function readStoredRecord(): TransitionRecord | null {
  if (memoryRecord) return memoryRecord;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TransitionRecord>;
    if (
      (parsed.from === 'characters' || parsed.from === 'stories') &&
      (parsed.to === 'characters' || parsed.to === 'stories') &&
      typeof parsed.at === 'number'
    ) {
      return { from: parsed.from, to: parsed.to, at: parsed.at };
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

function clearStoredRecord(): void {
  memoryRecord = null;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function recordDiscoverTransition(
  from: DiscoverMode,
  to: DiscoverMode,
  timestamp?: number
): void {
  if (from === to) {
    clearStoredRecord();
    return;
  }
  const record: TransitionRecord = { from, to, at: nowMs(timestamp) };
  memoryRecord = record;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    } catch {
      // Fall back to in-memory record only
    }
  }
}

export function peekDiscoverTransition(
  current: DiscoverMode,
  timestamp?: number
): { from: DiscoverMode | null; direction: DiscoverEnterDirection } {
  const record = readStoredRecord();
  if (!record) return { from: null, direction: 'none' };
  const elapsed = nowMs(timestamp) - record.at;
  if (elapsed < 0 || elapsed > FRESH_MS || record.to !== current || record.from === current) {
    return { from: null, direction: 'none' };
  }
  return {
    from: record.from,
    direction: getDiscoverDirection(record.from, current),
  };
}

export function consumeDiscoverTransition(
  current: DiscoverMode,
  timestamp?: number
): DiscoverEnterDirection {
  const { direction } = peekDiscoverTransition(current, timestamp);
  clearStoredRecord();
  return direction;
}
