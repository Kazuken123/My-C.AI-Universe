export declare const DEFAULT_SSE_INACTIVITY_TIMEOUT_MS: number;

export interface SseStreamCallbacks<TDone = Record<string, unknown>> {
  onToken?: (token: string) => void;
  onDone?: (doneChunk: TDone) => Promise<void> | void;
  inactivityTimeoutMs?: number;
  abortController?: AbortController;
  onTimeout?: () => void;
}

export function consumeSseStream<TDone = Record<string, unknown>>(
  response: Response,
  callbacks?: SseStreamCallbacks<TDone>
): Promise<void>;
