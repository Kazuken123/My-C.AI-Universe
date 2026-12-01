import type { ChatSessionSummary } from '@/types/chat';
export { stripStreamingRelState, stripStreamingStateTags, sanitizeTextForSpeech } from '../../frontend/js/shared/text-sanitize.js';
export {
  getSessionScopeKey,
  getActiveSessionForCharacter,
  setActiveSessionForCharacter,
  clearActiveSessionForCharacter,
  getActiveSessionForStory,
  setActiveSessionForStory,
  clearActiveSessionForStory,
  removeSessionById,
  deduplicateSessionsByCharacter,
} from '../../frontend/js/shared/session-store.js';
export { RELATIONSHIP_MOODS, RELATIONSHIP_PRESETS, normalizeRelationshipStage } from '../../frontend/js/relationship-contract.js';

export type DedupedChatSession = ChatSessionSummary & {
  threadCount: number;
  scopeKey?: string;
  chatCount?: number;
};

/**
 * Lightweight relative time formatter (zero external dependencies)
 */
export function formatRelativeTime(dateInput?: string | Date | null): string {
  if (!dateInput) return 'just now';
  const timestamp = typeof dateInput === 'string' ? new Date(dateInput).getTime() : dateInput.getTime();
  if (isNaN(timestamp)) return 'recently';

  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  const diffYear = Math.floor(diffDay / 365);
  return `${diffYear}y ago`;
}

/**
 * Monogram / initials generator for avatar fallbacks
 */
export function getInitials(name?: string | null, fallback = 'TR'): string {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

/**
 * Map affinity value (-100..+100) to a 0..100 percentage for progress bars
 */
export function calculateAffinityPercent(affinity = 0): number {
  return Math.min(100, Math.max(0, Math.round(((affinity + 100) / 200) * 100)));
}

export const AI_PROVIDERS = [
  { id: 'gemini', label: 'Gemini 3.5 Flash Lite' },
  { id: 'modal_gemma', label: 'Gemma 4 31B Fine-Tuned (Modal GPU)' },
  { id: 'ollama', label: 'Ollama Local' },
] as const;

export function resolveSupportedProvider(provider?: string | null): 'gemini' | 'modal_gemma' | 'ollama' {
  const normalized = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  if (normalized === 'modal_gemma') return 'modal_gemma';
  if (normalized === 'ollama') return 'ollama';
  return 'gemini';
}
