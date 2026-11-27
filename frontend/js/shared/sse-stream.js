export const DEFAULT_SSE_INACTIVITY_TIMEOUT_MS = 60000;

async function processFrame(frame, callbacks, state) {
  const trimmed = frame.trim();
  if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) {
    return;
  }

  const jsonStr = trimmed.slice(5).trim();
  const parsed = JSON.parse(jsonStr);

  if (parsed.error) {
    const errMsg = typeof parsed.error === 'string' ? parsed.error : parsed.error.message;
    throw new Error(errMsg || 'Stream error');
  }
  if (parsed.token && typeof callbacks?.onToken === 'function') {
    callbacks.onToken(parsed.token);
  }
  if (parsed.done) {
    state.receivedDone = true;
    if (typeof callbacks?.onDone === 'function') {
      await callbacks.onDone(parsed);
    }
  }
}

/**
 * Consumes an SSE ReadableStream response with CRLF normalization, keepalive filtering,
 * inactivity timeout reset, EOF flush, and terminal `done` verification.
 * @param {Response} response
 * @param {{
 *   onToken?: (token: string) => void,
 *   onDone?: (doneChunk: any) => Promise<void> | void,
 *   inactivityTimeoutMs?: number,
 *   abortController?: AbortController,
 *   onTimeout?: () => void
 * }} callbacks
 */
export async function consumeSseStream(response, callbacks = {}) {
  if (!response?.body || typeof response.body.getReader !== 'function') {
    throw new Error('ReadableStream not supported by response body');
  }

  const inactivityTimeoutMs = callbacks.inactivityTimeoutMs ?? DEFAULT_SSE_INACTIVITY_TIMEOUT_MS;
  let timeoutHandle = null;

  const resetTimeout = () => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (inactivityTimeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        if (typeof callbacks.onTimeout === 'function') callbacks.onTimeout();
        if (callbacks.abortController) {
          callbacks.abortController.abort(new Error('SSE inactivity timeout'));
        }
      }, inactivityTimeoutMs);
    }
  };

  try {
    resetTimeout();
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const state = { receivedDone: false };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      resetTimeout();

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';

      for (const frame of frames) {
        await processFrame(frame, callbacks, state);
      }
    }

    if (buffer.trim()) {
      await processFrame(buffer, callbacks, state);
    }

    if (!state.receivedDone) {
      throw new Error('Stream ended before the turn was saved');
    }
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}
