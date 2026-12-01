export const DEFAULT_SSE_INACTIVITY_TIMEOUT_MS = 60000;

async function processFrame(frame, callbacks, state) {
  const lines = frame.split('\n');
  const dataLines = [];

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith(':')) continue;
    if (trimmedLine.startsWith('data:')) {
      dataLines.push(trimmedLine.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return;
  }

  const jsonStr = dataLines.join('\n').trim();
  if (!jsonStr) {
    return;
  }

  const parsed = JSON.parse(jsonStr);

  if (parsed.error) {
    const errMsg = typeof parsed.error === 'string' ? parsed.error : parsed.error.message;
    throw new Error(errMsg || 'Stream error');
  }
  if (parsed.director && typeof callbacks?.onDirector === 'function') {
    await callbacks.onDirector(parsed.director, parsed);
  }
  if (
    !parsed.done &&
    (parsed.step !== undefined || parsed.completed !== undefined || parsed.progress !== undefined) &&
    typeof callbacks?.onProgress === 'function'
  ) {
    await callbacks.onProgress(parsed);
  }
  if (typeof callbacks?.onEvent === 'function') {
    await callbacks.onEvent(parsed);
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
 *   onDirector?: (director: any, frame?: any) => Promise<void> | void,
 *   onProgress?: (progress: any) => Promise<void> | void,
 *   onEvent?: (event: any) => Promise<void> | void,
 *   onError?: (error: Error) => void,
 *   requireDone?: boolean,
 *   incompleteStreamMessage?: string,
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
  let notifiedError = false;
  const notifyError = (err) => {
    if (!notifiedError && typeof callbacks?.onError === 'function') {
      notifiedError = true;
      callbacks.onError(err instanceof Error ? err : new Error(String(err || 'Stream error')));
    }
  };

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

    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim()) {
      for (const frame of buffer.split('\n\n')) {
        await processFrame(frame, callbacks, state);
      }
    }

    const requireDone = callbacks.requireDone ?? true;
    if (requireDone && !state.receivedDone) {
      throw new Error(callbacks.incompleteStreamMessage || 'Stream ended before the turn was saved');
    }
  } catch (err) {
    notifyError(err);
    throw err;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}
