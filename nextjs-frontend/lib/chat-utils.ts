import type { ChatSessionSummary } from '@/types/chat';
import { getOpenRouterModel, OPENROUTER_MODELS } from '../../shared/domain/provider-policy.js';
export { stripStreamingRelState, stripStreamingStateTags, sanitizeTextForSpeech } from '../../shared/domain/text-sanitize.js';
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
} from '../../shared/client/session-store.js';
export { RELATIONSHIP_MOODS, RELATIONSHIP_PRESETS, normalizeRelationshipStage } from '../../shared/domain/relationship-contract.js';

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

export const COLAB_GLM_PROVIDER = {
  id: 'colab_glm',
  label: 'GLM-5.3-Flash (Colab G4)',
} as const;

export const GLM_REASONING_LEVELS = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
] as const;

export type GlmReasoningLevel = (typeof GLM_REASONING_LEVELS)[number]['id'];

export function getAvailableProviders(isAdmin = false): { id: string; label: string; disabled?: boolean }[] {
  return [
    AI_PROVIDERS[0],
    AI_PROVIDERS[1],
    ...(isAdmin ? [COLAB_GLM_PROVIDER] : []),
    AI_PROVIDERS[2],
    ...OPENROUTER_MODELS.map(({ id, label, disabledReason }) => ({
      id,
      label: `${label} · OpenRouter Free${disabledReason ? ` · Unavailable: ${disabledReason}` : ''}`,
      disabled: Boolean(disabledReason),
    })),
  ];
}

export function normalizeReasoningLevel(level?: string | null): GlmReasoningLevel {
  const clean = typeof level === 'string' ? level.trim().toLowerCase() : '';
  if (clean === 'low' || clean === 'medium' || clean === 'high') return clean;
  return 'off';
}

export function resolveSupportedProvider(
  provider?: string | null,
  isAdmin = false
): string {
  const normalized = typeof provider === 'string' ? provider.trim().toLowerCase() : '';
  if (getOpenRouterModel(provider)) return normalized;
  if (normalized === 'colab_glm') return isAdmin ? 'colab_glm' : 'gemini';
  if (normalized === 'modal_gemma') return 'modal_gemma';
  if (normalized === 'ollama') return 'ollama';
  return 'gemini';
}
