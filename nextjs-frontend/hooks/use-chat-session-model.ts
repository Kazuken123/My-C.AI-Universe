'use client';

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import {
  ChatSessionModel,
  type ChatSessionModelOptions,
  type ChatSessionModelState,
} from '../../shared/client/chat-session-model.js';

export type UseChatSessionModelOptions = Partial<ChatSessionModelOptions>;

export interface UseChatSessionModelResult<TSession = any, TCharacter = any, TStory = any> {
  model: ChatSessionModel<TSession, TCharacter, TStory>;
  state: ChatSessionModelState<TSession, TCharacter, TStory>;
}

/**
 * React hook wrapping the framework-agnostic ChatSessionModel.
 * Subscribes to observable state snapshots and cleans up timers and listeners on unmount.
 */
export function useChatSessionModel<TSession = any, TCharacter = any, TStory = any>(
  options: UseChatSessionModelOptions = {}
): UseChatSessionModelResult<TSession, TCharacter, TStory> {
  const modelRef = useRef<ChatSessionModel<TSession, TCharacter, TStory> | null>(null);
  if (!modelRef.current) {
    modelRef.current = new ChatSessionModel<TSession, TCharacter, TStory>({
      client: options.client ?? api,
      debounceMs: options.debounceMs,
      setActiveSession: options.setActiveSession,
      clearActiveSession: options.clearActiveSession,
    });
  }

  const model = modelRef.current;

  const subscribe = useCallback(
    (onStoreChange: () => void) => model.subscribe(onStoreChange),
    [model]
  );

  // Cache snapshot and ignore high-frequency streamingBuffer / activeDirectorBeat changes
  // so ChatView / StoryChatView do not re-render on every SSE token.
  // Isolated streaming bubbles subscribe directly to streamingStore or model.subscribe().
  const snapshotRef = useRef<ChatSessionModelState<TSession, TCharacter, TStory> | null>(null);
  const getSnapshot = useCallback(() => {
    const next = model.getState();
    const prev = snapshotRef.current;
    if (
      prev &&
      prev.session === next.session &&
      prev.character === next.character &&
      prev.story === next.story &&
      prev.mode === next.mode &&
      prev.storyState === next.storyState &&
      prev.provider === next.provider &&
      prev.reasoningLevel === next.reasoningLevel &&
      prev.activePersonaId === next.activePersonaId &&
      prev.isStreaming === next.isStreaming
    ) {
      return prev;
    }
    snapshotRef.current = next;
    return next;
  }, [model]);

  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    return () => {
      model.destroy();
    };
  }, [model]);

  return { model, state };
}
