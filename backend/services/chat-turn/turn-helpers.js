import { config } from '../../config/index.js';
import { AIError, ValidationError } from '../../core/errors.js';
import { createStreamSanitizer, extractAndStripStateTag } from '../../core/llm-state-tags.js';

export const NON_RETRYABLE_STREAM_STATUSES = new Set([400, 401, 403, 429, 499]);

const REGEN_BOILERPLATE_MARKERS = [
  'Directive',
  'pauses thoughtfully',
  'gather my thoughts',
  'Generate a fresh, distinct alternative reply'
];

/**
 * Slice a trailing window of messages and map each entry to `{ role, content }`
 * using the message's selected swipe variant text.
 */
export function buildHistoryWindow(messages, maxMessages = config.MAX_MEMORY_MESSAGES) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const sliced = typeof maxMessages === 'number' && maxMessages >= 0
    ? (maxMessages === 0 ? [] : messages.slice(-maxMessages))
    : messages;

  return sliced.map(m => ({
    role: m.role,
    content: typeof m.getSelectedText === 'function'
      ? m.getSelectedText()
      : ((m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content)
  }));
}

/**
 * Stream an AI reply with sanitized token/thought callbacks, falling back once to
 * non-streaming `ai.chat` only when no partial chunks were emitted and the stream
 * failure is not a non-retryable client/rate-limit status (400, 401, 403, 429).
 */
export async function streamOrChatReply({
  ai,
  relationshipService,
  subject,
  userInput,
  history,
  aiOptions,
  signal = aiOptions?.signal,
  turnDeadline = null,
  minFallbackBudgetMs = 0,
  stream = false,
  onToken,
  onThought,
  logLabel = '[CHAT PIPELINE] Streaming fallback:'
}) {
  let fullReply = '';
  let streamedThought = '';
  const extractFn = relationshipService?.extractAndStripStateTag ?? extractAndStripStateTag;
  const effectiveSignal = turnDeadline?.signal || signal;

  const buildAttemptOptions = () => {
    if (!turnDeadline) return aiOptions;
    const rem = turnDeadline.remainingMs();
    return {
      ...aiOptions,
      signal: turnDeadline.signal,
      deadlineMs: rem,
      deadlineAt: turnDeadline.deadlineAt,
      timeout: rem
    };
  };

  if (stream) {
    const sanitizer = createStreamSanitizer(
      (safeChunk) => { onToken?.(safeChunk); },
      (thought) => {
        streamedThought = thought;
        onThought?.(thought);
      }
    );

    try {
      for await (const chunk of ai.chatStream(subject, userInput, history, buildAttemptOptions())) {
        if (effectiveSignal?.aborted) throw effectiveSignal.reason || new Error('Client disconnected');
        fullReply += chunk;
        sanitizer.push(chunk);
      }
      sanitizer.flush();
    } catch (streamErr) {
      console.warn(logLabel, streamErr?.message || streamErr);
      if (fullReply) throw streamErr;
      const errStatus = streamErr?.status ?? streamErr?.statusCode;
      if (
        effectiveSignal?.aborted ||
        streamErr?.name === 'AbortError' ||
        NON_RETRYABLE_STREAM_STATUSES.has(errStatus) ||
        (turnDeadline && (
          turnDeadline.isExpired() ||
          streamErr?.code === 'TURN_DEADLINE_EXCEEDED' ||
          errStatus === 504 ||
          (minFallbackBudgetMs > 0 && !turnDeadline.hasBudget(minFallbackBudgetMs))
        ))
      ) {
        throw streamErr;
      }
      fullReply = await ai.chat(subject, userInput, history, buildAttemptOptions());
      const { cleanText: fallbackClean } = extractFn(fullReply);
      onToken?.(fallbackClean);
    }
  } else {
    fullReply = await ai.chat(subject, userInput, history, buildAttemptOptions());
  }

  return { fullReply, streamedThought };
}

/**
 * Locate and validate the model message targeted for regeneration.
 * Only the latest message in the session may be regenerated without rewinding.
 */
export function resolveRegenerationTarget(session, messageId, { notFoundMessage = 'No message found to regenerate' } = {}) {
  const sessionMsgs = Array.isArray(session?.messages) ? session.messages : [];
  const targetModelIdx = messageId
    ? sessionMsgs.findIndex(m => m.id === messageId)
    : sessionMsgs.map(m => m.role).lastIndexOf('model');
  const targetModelMsg = targetModelIdx !== -1 ? sessionMsgs[targetModelIdx] : null;

  if (!targetModelMsg || targetModelMsg.role !== 'model') {
    throw new ValidationError(notFoundMessage, 'regenerate');
  }
  if (targetModelIdx !== sessionMsgs.length - 1) {
    throw new ValidationError('Rewind to this message before regenerating it', 'messageId');
  }

  return { sessionMsgs, targetModelIdx, targetModelMsg };
}

/**
 * Collect up to `maxVariants` prior variant texts to exclude during regeneration,
 * filtering out known fallback/prompt boilerplate strings consistently.
 */
export function collectExcludedVariants({
  targetModelMsg = null,
  excludeVariants = null,
  previousResponse = null,
  maxVariants = 3
} = {}) {
  const rawVariants = Array.isArray(excludeVariants) && excludeVariants.length > 0
    ? excludeVariants
    : (Array.isArray(targetModelMsg?.variants)
        ? targetModelMsg.variants.map(v => v.text)
        : (previousResponse ? [previousResponse] : []));

  return rawVariants
    .filter(t =>
      t &&
      typeof t === 'string' &&
      !REGEN_BOILERPLATE_MARKERS.some(marker => t.includes(marker))
    )
    .slice(-maxVariants);
}

/**
 * Strip state tags from a regenerated reply, validate non-empty text, append the
 * new swipe variant to the target message, and persist via `sessionsRepo.appendVariant`.
 */
export async function persistRegeneratedVariant({
  relationshipService,
  sessionsRepo,
  session,
  targetModelMsg,
  rawReply,
  emptyErrorMessage = 'Empty response'
}) {
  const extractFn = relationshipService?.extractAndStripStateTag ?? extractAndStripStateTag;
  const { cleanText } = extractFn(rawReply);
  if (!cleanText.trim()) {
    throw new AIError(`${emptyErrorMessage}. Please try swiping again.`, 502, null, {
      exposeMessage: true
    });
  }

  const prevSelectedIndex = targetModelMsg.selectedVariantIndex;
  const prevContent = targetModelMsg.content;
  const prevUpdatedAt = session.updatedAt;

  const newVariant = targetModelMsg.addVariant(cleanText);
  const appendedSelectedIndex = targetModelMsg.selectedVariantIndex;
  const appendedContent = targetModelMsg.content;
  session.touch();
  const appendedUpdatedAt = session.updatedAt;
  try {
    await sessionsRepo.appendVariant(session, targetModelMsg, newVariant);
  } catch (error) {
    let removedIdx = -1;
    if (Array.isArray(targetModelMsg.variants)) {
      removedIdx = targetModelMsg.variants.indexOf(newVariant);
      if (removedIdx !== -1) {
        targetModelMsg.variants.splice(removedIdx, 1);
      }
    }
    const maxValidIndex = Array.isArray(targetModelMsg.variants)
      ? Math.max(0, targetModelMsg.variants.length - 1)
      : 0;
    if (targetModelMsg.selectedVariantIndex === appendedSelectedIndex) {
      targetModelMsg.selectedVariantIndex = Math.min(prevSelectedIndex, maxValidIndex);
    } else if (removedIdx !== -1 && targetModelMsg.selectedVariantIndex > removedIdx) {
      targetModelMsg.selectedVariantIndex = Math.max(0, targetModelMsg.selectedVariantIndex - 1);
    }
    if (targetModelMsg.content === appendedContent) {
      targetModelMsg.content = prevContent;
    }
    if (session.updatedAt === appendedUpdatedAt) {
      session.updatedAt = prevUpdatedAt;
    }
    throw error;
  }

  return { cleanText, newVariant };
}

/**
 * Identify whether the most recent model message should receive an implicit
 * auto-agree rating when the user advances the conversation after swiping.
 */
export function resolveAutoAgreeTarget(session) {
  const prevModelMsg = typeof session?.getLastModelMessage === 'function'
    ? session.getLastModelMessage()
    : (Array.isArray(session?.messages) ? [...session.messages].reverse().find(m => m.role === 'model') || null : null);
  const autoAgreeMessageId = (
    prevModelMsg &&
    Array.isArray(prevModelMsg.variants) &&
    prevModelMsg.variants.length > 1 &&
    !prevModelMsg.rating
  )
    ? prevModelMsg.id
    : null;

  return { prevModelMsg, autoAgreeMessageId };
}

/**
 * Apply the implicit auto-agree rating (default 4) to a previously resolved target.
 */
export function applyAutoAgreeRating(target, rating = 4) {
  if (!target) return false;
  const { prevModelMsg, autoAgreeMessageId } = target;
  if (autoAgreeMessageId && prevModelMsg) {
    prevModelMsg.rating = rating;
    return true;
  }
  return false;
}
