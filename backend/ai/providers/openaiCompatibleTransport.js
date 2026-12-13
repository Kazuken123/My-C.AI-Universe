import { AIError } from '../errors.js';
import {
  buildNormalizedTurns,
  buildSystemInstruction,
  fetchWithTimeout,
  readStreamChunkWithTimeout
} from '../ai-gateway.js';

/**
 * Build OpenAI-compatible chat messages (system + user/assistant turns) using
 * the canonical AIGateway turn normalization and system instruction builders.
 */
export function buildOpenAICompatibleMessages({
  provider,
  character,
  userMsg,
  memory = null,
  options = {},
  modelName,
  extraSystemOptions = {}
}) {
  const safeOptions = options || {};
  const isStory = Boolean(
    safeOptions.storyMode ||
    safeOptions.story ||
    safeOptions.mode === 'story' ||
    character?.mode === 'story'
  );

  const turns = buildNormalizedTurns({
    character,
    userMsg,
    memory,
    options: {
      ...safeOptions,
      provider,
      openingUserTurn: safeOptions.openingUserTurn || (isStory ? '[Story Scene Begins]' : '*Enters scene*'),
      fallbackContinuationPrompt: safeOptions.fallbackContinuationPrompt ?? true
    }
  });

  const systemPrompt = buildSystemInstruction(character, {
    ...safeOptions,
    userMsg,
    memory,
    provider,
    model: modelName,
    ...extraSystemOptions
  });

  return [
    { role: 'system', content: systemPrompt },
    ...turns.map(t => ({
      role: t.role === 'model' ? 'assistant' : 'user',
      content: t.text
    }))
  ];
}

/**
 * Map transport, timeout, abort, and upstream errors to normalized AIError codes (499/504/503).
 */
export function mapOpenAICompatibleError(error, { label, signal, timeoutHint } = {}) {
  const providerLabel = label || 'OpenAI-compatible provider';
  const suffix = timeoutHint ? ` (${timeoutHint})` : '';
  if (signal?.aborted) {
    const reason = signal.reason;
    if (reason instanceof AIError) {
      return reason;
    }
    if (reason?.name === 'TimeoutError' || reason?.status === 504) {
      return new AIError(`${providerLabel} request timed out${suffix}`, 504, error);
    }
    return new AIError(`${providerLabel} request cancelled by client`, 499, error);
  }
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
    return new AIError(`${providerLabel} request timed out${suffix}`, 504, error);
  }
  if (error instanceof AIError) {
    return error;
  }
  return new AIError(`${providerLabel} unavailable: ${error?.message || 'Unknown error'}`, 503, error);
}

function buildAuthHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
  };
}

/**
 * Execute a non-streaming POST to an OpenAI-compatible /v1/chat/completions endpoint
 * with redirect: 'error', timeout handling, and empty-response 503 guard.
 */
export async function postOpenAICompatibleChat({
  url,
  apiKey,
  payload,
  signal,
  timeout,
  label,
  logTag,
  timeoutHint,
  transformContent
}) {
  try {
    if (signal?.aborted) {
      throw mapOpenAICompatibleError(signal.reason, { label, signal, timeoutHint });
    }

    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: buildAuthHeaders(apiKey),
      redirect: 'error',
      body: JSON.stringify(payload),
      signal,
      timeout
    }, timeout);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[${logTag || label.toUpperCase()} HTTP ${res.status}]`, errText.slice(0, 300));
      throw new AIError(`${label} upstream returned HTTP ${res.status}`, res.status >= 500 ? 503 : res.status);
    }

    const data = await res.json();
    const rawContent = data?.choices?.[0]?.message?.content || '';
    const content = typeof transformContent === 'function'
      ? transformContent(rawContent)
      : rawContent.trim();

    if (!content) {
      throw new AIError(`Empty response from ${label} server`, 503);
    }

    return content;
  } catch (error) {
    throw mapOpenAICompatibleError(error, { label, signal, timeoutHint });
  }
}

/**
 * Stream tokens from an OpenAI-compatible SSE /v1/chat/completions endpoint with
 * redirect: 'error', streaming UTF-8 decoding, EOF buffer flush, optional token filtering,
 * and empty-stream AIError(503) guard for gateway failover.
 */
export async function* streamOpenAICompatibleChat({
  url,
  apiKey,
  payload,
  signal,
  timeout,
  idleTimeoutMs,
  label,
  timeoutHint,
  createTokenFilter
}) {
  let reader = null;
  let streamFinished = false;
  try {
    if (signal?.aborted) {
      throw mapOpenAICompatibleError(signal.reason, { label, signal, timeoutHint });
    }

    const effectiveIdleTimeoutMs = typeof idleTimeoutMs === 'number' && idleTimeoutMs > 0
      ? Math.min(idleTimeoutMs, timeout)
      : timeout;
    const totalDeadlineAt = Date.now() + timeout;

    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: buildAuthHeaders(apiKey),
      redirect: 'error',
      body: JSON.stringify(payload),
      signal,
      timeout
    }, timeout);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new AIError(
        `${label} streaming error HTTP ${res.status}: ${errText.slice(0, 200)}`,
        res.status >= 500 ? 503 : res.status
      );
    }

    if (!res.body) {
      throw new AIError(`${label} streaming body empty`, 503);
    }

    const pendingTokens = [];
    let yieldedAny = false;
    const emit = (chunk) => {
      if (typeof chunk === 'string' && chunk.length > 0) {
        pendingTokens.push(chunk);
      }
    };
    const filter = typeof createTokenFilter === 'function'
      ? createTokenFilter(emit)
      : { push: emit, flush() {} };

    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let streamDone = false;

    const processSseLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) return false;
      const dataStr = trimmed.replace(/^data:\s*/, '');
      if (dataStr === '[DONE]') {
        return true;
      }

      try {
        const parsed = JSON.parse(dataStr);
        const token = parsed?.choices?.[0]?.delta?.content;
        if (typeof token === 'string' && token.length > 0) {
          filter.push(token);
        }
      } catch {
        // Partial JSON chunk; continue reading
      }
      return false;
    };

    while (!streamDone) {
      const remainingTotalMs = totalDeadlineAt - Date.now();
      if (remainingTotalMs <= 0) {
        const timeoutErr = new DOMException(`${label} stream total timeout exceeded`, 'TimeoutError');
        await Promise.resolve(reader.cancel(timeoutErr)).catch(() => {});
        throw timeoutErr;
      }
      const readBudgetMs = Math.min(effectiveIdleTimeoutMs, remainingTotalMs);
      const { done, value } = await readStreamChunkWithTimeout(reader, readBudgetMs, signal);
      if (done) {
        streamFinished = true;
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const finalLine of buffer.split('\n')) {
            if (processSseLine(finalLine)) {
              streamDone = true;
              break;
            }
          }
        }
        buffer = '';
        while (pendingTokens.length > 0) {
          const out = pendingTokens.shift();
          yieldedAny = true;
          yield out;
        }
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (processSseLine(line)) {
          streamDone = true;
          streamFinished = true;
          break;
        }
        while (pendingTokens.length > 0) {
          const out = pendingTokens.shift();
          yieldedAny = true;
          yield out;
        }
      }
    }

    filter.flush();
    while (pendingTokens.length > 0) {
      const out = pendingTokens.shift();
      yieldedAny = true;
      yield out;
    }

    if (!yieldedAny) {
      throw new AIError(`Empty streaming response from ${label} server`, 503);
    }
  } catch (error) {
    throw mapOpenAICompatibleError(error, { label, signal, timeoutHint });
  } finally {
    if (reader) {
      if (!streamFinished) {
        try { await reader.cancel(); } catch { /* ignore */ }
      }
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
  }
}
