import { config } from '../../config/index.js';

const CHARS_PER_TOKEN = 4;
const PER_MESSAGE_OVERHEAD_TOKENS = 4;

/**
 * Fast, deterministic token estimator (~4 chars per token).
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / CHARS_PER_TOKEN);
}

/**
 * Extract the active display text for a chat message (selected variant or content).
 * @param {Object} msg
 * @returns {string}
 */
export function getMessageText(msg) {
  if (!msg || typeof msg !== 'object') return '';
  if (Array.isArray(msg.variants) && msg.variants.length > 0) {
    const idx = Number.isInteger(msg.selectedVariantIndex) ? msg.selectedVariantIndex : 0;
    const variantText = msg.variants[idx]?.text;
    if (typeof variantText === 'string') return variantText;
  }
  return typeof msg.content === 'string' ? msg.content : '';
}

function truncateCleanly(text, maxChars) {
  const s = String(text || '').trim();
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  if (s.length <= maxChars) return s;
  if (maxChars <= 3) return s.slice(0, maxChars);
  return `${s.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Cap rolling story summary text to stay within the configured summary token budget.
 * @param {string} summaryText
 * @param {number} [maxTokens]
 * @returns {string}
 */
export function capSummaryText(summaryText, maxTokens = config.CONTEXT_SUMMARY_TOKEN_BUDGET) {
  const clean = typeof summaryText === 'string' ? summaryText.trim() : '';
  if (!clean) return '';
  const budget = Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0
    ? Math.floor(Number(maxTokens))
    : config.CONTEXT_SUMMARY_TOKEN_BUDGET;
  const maxChars = budget * CHARS_PER_TOKEN;
  return truncateCleanly(clean, maxChars);
}

/**
 * Cap pinned messages newest-first by count, per-pin character length, and total pin token budget.
 * Selected pins are returned in chronological order to preserve narrative sequence.
 * @param {Array<Object>} pinnedMessages
 * @param {Object} [options]
 * @returns {Array<Object>}
 */
export function capPinnedMessages(pinnedMessages = [], options = {}) {
  if (!Array.isArray(pinnedMessages) || pinnedMessages.length === 0) return [];

  const maxCount = Number.isFinite(Number(options.maxCount))
    ? Math.max(0, Math.floor(Number(options.maxCount)))
    : config.CONTEXT_MAX_PINNED_MESSAGES;
  const maxCharsPerPin = Number.isFinite(Number(options.maxCharsPerPin))
    ? Math.max(1, Math.floor(Number(options.maxCharsPerPin)))
    : config.CONTEXT_MAX_PIN_CHARS;
  const maxTokens = Number.isFinite(Number(options.maxTokens))
    ? Math.max(0, Math.floor(Number(options.maxTokens)))
    : config.CONTEXT_PIN_TOKEN_BUDGET;

  if (maxCount === 0 || maxTokens === 0) return [];

  const selectedNewestFirst = [];
  let usedTokens = 0;

  for (let i = pinnedMessages.length - 1; i >= 0; i--) {
    if (selectedNewestFirst.length >= maxCount) break;
    const raw = pinnedMessages[i];
    if (!raw) continue;
    const rawText = getMessageText(raw).trim();
    if (!rawText) continue;

    const clipped = truncateCleanly(rawText, maxCharsPerPin);
    const tokenCost = estimateTokens(clipped) + PER_MESSAGE_OVERHEAD_TOKENS;

    if (usedTokens + tokenCost > maxTokens) {
      // If we haven't kept any pin yet and there is remaining room, fit a shorter slice of the newest pin
      const remainingTokens = maxTokens - usedTokens - PER_MESSAGE_OVERHEAD_TOKENS;
      if (selectedNewestFirst.length === 0 && remainingTokens >= 8) {
        const fitted = truncateCleanly(clipped, remainingTokens * CHARS_PER_TOKEN);
        if (fitted) {
          selectedNewestFirst.push({
            ...raw,
            content: fitted
          });
        }
      }
      break;
    }

    selectedNewestFirst.push({
      ...raw,
      content: clipped
    });
    usedTokens += tokenCost;
  }

  return selectedNewestFirst.reverse();
}

/**
 * Resolve the exclusive index of messages already covered by a committed summary checkpoint.
 * Returns 0 when no valid summary or checkpoint applies (or if checkpoint is stale after rewind).
 * @param {Object|null} summaryCheckpoint
 * @param {number} totalMessages
 * @param {string} storySummary
 * @param {number} unsummarizedTailMessages
 * @returns {number}
 */
export function resolveSummarizedCount(
  summaryCheckpoint,
  totalMessages,
  storySummary = '',
  unsummarizedTailMessages = config.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES
) {
  if (!summaryCheckpoint || !storySummary || !String(storySummary).trim()) return 0;
  const checkpointMsgCount = Number(summaryCheckpoint.message_count ?? summaryCheckpoint.messageCount ?? 0);
  if (!Number.isFinite(checkpointMsgCount) || checkpointMsgCount <= 0) return 0;
  // Stale checkpoint beyond current session length (e.g. uncleaned rewind) must not be trusted
  if (checkpointMsgCount > totalMessages) return 0;

  const explicitSummarized = Number(summaryCheckpoint.summarized_count ?? summaryCheckpoint.summarizedCount ?? 0);
  if (Number.isFinite(explicitSummarized) && explicitSummarized > 0) {
    return Math.min(totalMessages, Math.floor(explicitSummarized));
  }

  // Legacy checkpoint without summarized_count column
  const tail = Number.isFinite(Number(unsummarizedTailMessages))
    ? Math.max(0, Math.floor(Number(unsummarizedTailMessages)))
    : config.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES;
  return Math.max(0, Math.min(totalMessages, Math.floor(checkpointMsgCount) - tail));
}

/**
 * Shared token-budgeted context window builder for Chat and Story modes
 * (standard, continuation, autoplay, and regenerate turns).
 *
 * Guarantees:
 * - Raw turns already covered by a committed summary checkpoint are omitted from raw history.
 * - At least the latest user/model exchange (`minRecentMessages`, default 2) is preserved
 *   even if individual messages exceed `historyTokenBudget`.
 * - Pinned messages are capped newest-first by count, per-pin length, and total pin token budget.
 * - Rolling summary text is capped by `summaryTokenBudget`.
 */
export function buildTurnContextWindow({
  messages = [],
  clientMemory = null,
  isNewSession = false,
  pinnedMessages = [],
  storySummary = '',
  summaryCheckpoint = null,
  sliceEndIndex = null,
  maxMessages = config.MAX_MEMORY_MESSAGES,
  historyTokenBudget = config.CONTEXT_HISTORY_TOKEN_BUDGET,
  summaryTokenBudget = config.CONTEXT_SUMMARY_TOKEN_BUDGET,
  pinTokenBudget = config.CONTEXT_PIN_TOKEN_BUDGET,
  maxPinnedCount = config.CONTEXT_MAX_PINNED_MESSAGES,
  maxPinChars = config.CONTEXT_MAX_PIN_CHARS,
  unsummarizedTailMessages = config.CONTEXT_UNSUMMARIZED_TAIL_MESSAGES,
  minRecentMessages = 2
} = {}) {
  const safeMaxMessages = Number.isFinite(Number(maxMessages)) && Number(maxMessages) > 0
    ? Math.floor(Number(maxMessages))
    : config.MAX_MEMORY_MESSAGES;
  const safeHistoryBudget = Number.isFinite(Number(historyTokenBudget)) && Number(historyTokenBudget) > 0
    ? Math.floor(Number(historyTokenBudget))
    : config.CONTEXT_HISTORY_TOKEN_BUDGET;
  const safeMinRecent = Number.isFinite(Number(minRecentMessages)) && Number(minRecentMessages) >= 0
    ? Math.floor(Number(minRecentMessages))
    : 2;

  const useClientMemory = Boolean(isNewSession && Array.isArray(clientMemory) && clientMemory.length > 0);
  const fullMessages = useClientMemory
    ? clientMemory.map(m => ({ role: m.role, content: getMessageText(m) }))
    : (Array.isArray(messages) ? messages : []).map(m => ({ role: m.role, content: getMessageText(m) }));

  const effectiveEnd = (typeof sliceEndIndex === 'number' && Number.isFinite(sliceEndIndex))
    ? Math.max(0, Math.min(fullMessages.length, Math.floor(sliceEndIndex)))
    : fullMessages.length;

  const checkpointMsgCount = Number(summaryCheckpoint?.message_count ?? summaryCheckpoint?.messageCount ?? 0);
  const checkpointIsStale = Boolean(
    summaryCheckpoint &&
    Number.isFinite(checkpointMsgCount) &&
    checkpointMsgCount > fullMessages.length
  );

  const effectiveSummary = checkpointIsStale
    ? ''
    : capSummaryText(storySummary, summaryTokenBudget);

  const summarizedCount = useClientMemory
    ? 0
    : resolveSummarizedCount(
        summaryCheckpoint,
        fullMessages.length,
        effectiveSummary,
        unsummarizedTailMessages
      );

  // Exclude already-summarized prefix from raw history, while ensuring at least minRecentMessages
  // from the active slice remain available when the slice has messages.
  const maxStartToKeepMin = Math.max(0, effectiveEnd - safeMinRecent);
  const rawStartIdx = Math.min(summarizedCount, maxStartToKeepMin);
  const unsummarizedSlice = fullMessages.slice(rawStartIdx, effectiveEnd);
  const omittedSummarizedCount = rawStartIdx;

  // Apply message count cap from newest end first
  const countCapped = unsummarizedSlice.slice(-safeMaxMessages);

  // Walk backwards from newest message, enforcing historyTokenBudget while keeping
  // at least `safeMinRecent` messages (the latest user/model exchange) even if large.
  const keptReversed = [];
  let historyTokens = 0;

  for (let i = countCapped.length - 1; i >= 0; i--) {
    const msg = countCapped[i];
    const msgTokens = estimateTokens(msg.content) + PER_MESSAGE_OVERHEAD_TOKENS;
    const mustKeep = keptReversed.length < safeMinRecent;

    if (!mustKeep && historyTokens + msgTokens > safeHistoryBudget) {
      break;
    }

    keptReversed.push(msg);
    historyTokens += msgTokens;
  }

  const history = keptReversed.reverse();
  const trimmedByBudgetCount = Math.max(0, unsummarizedSlice.length - history.length);

  const cappedPins = capPinnedMessages(pinnedMessages, {
    maxCount: maxPinnedCount,
    maxCharsPerPin: maxPinChars,
    maxTokens: pinTokenBudget
  });

  const pinnedTokens = cappedPins.reduce(
    (sum, pin) => sum + estimateTokens(pin.content) + PER_MESSAGE_OVERHEAD_TOKENS,
    0
  );
  const summaryTokens = estimateTokens(effectiveSummary);

  return {
    history,
    pinnedMessages: cappedPins,
    storySummary: effectiveSummary,
    stats: {
      historyTokens,
      pinnedTokens,
      summaryTokens,
      totalContextTokens: historyTokens + pinnedTokens + summaryTokens,
      omittedSummarizedCount,
      trimmedByBudgetCount,
      summarizedCount
    }
  };
}
