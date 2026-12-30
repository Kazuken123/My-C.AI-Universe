export declare const DEFAULT_SSE_INACTIVITY_TIMEOUT_MS: number;

export interface SseStreamCallbacks<TDone = Record<string, unknown>> {
  validateFrame?: (frame: Record<string, unknown>) => void;
  onToken?: (token: string) => void;
  onDone?: (doneChunk: TDone) => Promise<void> | void;
  onDirector?: (
    director: { beatType: string; label?: string; [key: string]: any },
    frame?: Record<string, unknown>
  ) => Promise<void> | void;
  onProgress?: (
    progress: { step: string; completed: number; total: number; message: string; [key: string]: any }
  ) => Promise<void> | void;
  onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
  onError?: (error: Error) => void;
  requireDone?: boolean;
  incompleteStreamMessage?: string;
  inactivityTimeoutMs?: number;
  abortController?: AbortController;
  onTimeout?: () => void;
}

export function consumeSseStream<TDone = Record<string, unknown>>(
  response: Response,
  callbacks?: SseStreamCallbacks<TDone>
): Promise<void>;
