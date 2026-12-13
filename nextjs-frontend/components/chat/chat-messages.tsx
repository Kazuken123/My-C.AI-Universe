'use client';

import React, { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { Volume2 } from 'lucide-react';
import type { Character } from '@/types/character';
import type { ChatMessage } from '@/types/chat';
import { resolveAvatarUrl } from '@/lib/character-utils';
import { stripStreamingRelState } from '@/lib/chat-utils';
import type { StreamingBufferStore } from '@/lib/streaming-buffer-store';
import { resolveCharacterExpressionAvatar } from '../../../shared/domain/character-expressions.js';
import { ChatTranscript } from './chat-transcript';

export interface ChatMessagesProps {
  character: Character;
  relationshipMood?: string;
  messages: ChatMessage[];
  userPersonaName?: string;
  isStreaming: boolean;
  streamingStore?: StreamingBufferStore;
  streamingBuffer?: string;
  onSelectVariant: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRewindMessage: (messageId: string) => void;
  onSpeakText: (text: string, messageId?: string, variantIndex?: number) => void;
}

const noopSubscribe = () => () => {};

/**
 * Format markdown roleplay markers (*action*, **bold**) into safe React elements
 */
export const FormattedRoleplayText = React.memo(function FormattedRoleplayText({ text }: { text: string }) {
  const clean = stripStreamingRelState(text);
  if (!clean) return null;

  const lines = clean.split('\n');

  return (
    <div className="atlas-turn-copy space-y-1.5">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-2" />;

        const formatted = line
          .replace(/\*\*([^*]+)\*\*/g, '___BOLD_START___$1___BOLD_END___')
          .replace(/\*([^*]+)\*/g, '___ITALIC_START___$1___ITALIC_END___');

        const parts = formatted.split(/(___(?:BOLD|ITALIC)_(?:START|END)___)/);
        let inBold = false;
        let inItalic = false;

        return (
          <p key={idx} className="break-words">
            {parts.map((part, pIdx) => {
              if (part === '___BOLD_START___') {
                inBold = true;
                return null;
              }
              if (part === '___BOLD_END___') {
                inBold = false;
                return null;
              }
              if (part === '___ITALIC_START___') {
                inItalic = true;
                return null;
              }
              if (part === '___ITALIC_END___') {
                inItalic = false;
                return null;
              }

              if (inBold) return <strong key={pIdx} className="font-semibold text-text-primary">{part}</strong>;
              if (inItalic) return <em key={pIdx} className="italic text-text-secondary">{part}</em>;
              return <span key={pIdx}>{part}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
});

const ChatStreamingBubble = React.memo(function ChatStreamingBubble({
  avatarUrl,
  characterName,
  streamingStore,
  fallbackBuffer = '',
  onBufferUpdate,
}: {
  avatarUrl: string;
  characterName: string;
  streamingStore?: StreamingBufferStore;
  fallbackBuffer?: string;
  onBufferUpdate: () => void;
}) {
  const subscribe = streamingStore ? streamingStore.subscribe : noopSubscribe;
  const getSnapshot = useCallback(
    () => (streamingStore ? streamingStore.getSnapshot() : fallbackBuffer),
    [streamingStore, fallbackBuffer]
  );
  const streamingBuffer = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useLayoutEffect(() => {
    onBufferUpdate();
  }, [streamingBuffer, onBufferUpdate]);

  return (
    <div className="flex justify-start gap-3">
      <div className="h-8 w-8 shrink-0 rounded-full overflow-hidden border border-accent/60 bg-core-elevated shadow-md shadow-accent/20 animate-pulse">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={avatarUrl} alt={characterName} className="h-full w-full object-cover" />
      </div>

      <div className="flex flex-col items-start max-w-xl space-y-1">
        <div className="flex items-center gap-2 px-1">
          <span className="font-display font-bold text-xs text-text-primary">
            {characterName}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-accent/40 bg-accent/15 px-1 py-0.2 font-mono text-[9px] uppercase tracking-wider text-accent animate-pulse">
            STREAMING
          </span>
        </div>

        <div className="relative rounded-2xl border border-accent/40 bg-ai-bubble px-4 py-3 text-text-primary shadow-md min-h-[44px]">
          {streamingBuffer.trim() ? (
            <FormattedRoleplayText text={streamingBuffer} />
          ) : (
            <span className="text-text-muted italic text-xs animate-pulse">
              Contemplating response...
            </span>
          )}
          <span className="inline-block animate-pulse font-mono text-accent ml-0.5">
            ▌
          </span>
        </div>
      </div>
    </div>
  );
});

export function ChatMessages({
  character,
  relationshipMood = 'Calm',
  messages,
  userPersonaName = 'Traveler',
  isStreaming,
  streamingStore,
  streamingBuffer = '',
  onSelectVariant,
  onRegenerate,
  onPinMessage,
  onEditMessage,
  onRewindMessage,
  onSpeakText,
}: ChatMessagesProps) {
  const avatarUrl = resolveAvatarUrl(
    resolveCharacterExpressionAvatar(character, relationshipMood) || character.avatar,
    character.name
  );

  const renderUserContent = useCallback(
    (text: string) => <FormattedRoleplayText text={text} />,
    []
  );

  const renderModelContent = useCallback(
    (_msg: ChatMessage, text: string) => <FormattedRoleplayText text={text} />,
    []
  );

  const renderModelExtraActions = useCallback(
    (msg: ChatMessage, text: string) => (
      <button
        type="button"
        onClick={() => onSpeakText(text, msg.id, msg.selectedVariantIndex)}
        className="hover:text-text-primary flex items-center gap-1"
        title="Speak text aloud"
      >
        <Volume2 className="h-3 w-3" />
        <span>Speak</span>
      </button>
    ),
    [onSpeakText]
  );

  const renderStreamingContent = useCallback(
    (buffer: string, onBufferUpdate: () => void) => (
      <ChatStreamingBubble
        avatarUrl={avatarUrl}
        characterName={character.name}
        streamingStore={streamingStore}
        fallbackBuffer={buffer}
        onBufferUpdate={onBufferUpdate}
      />
    ),
    [avatarUrl, character.name, streamingStore]
  );

  return (
    <ChatTranscript
      messages={messages}
      userPersonaName={userPersonaName}
      modelName={character.name}
      modelAvatarUrl={avatarUrl}
      isStreaming={isStreaming}
      streamingBuffer={streamingStore ? '' : streamingBuffer}
      onSelectVariant={onSelectVariant}
      onRegenerate={onRegenerate}
      onPinMessage={onPinMessage}
      onEditMessage={onEditMessage}
      onRewindMessage={onRewindMessage}
      confirmRewind
      emptyState={
        <div className="flex min-h-[300px] flex-col items-center justify-center text-center p-8 space-y-3">
          <div className="h-16 w-16 rounded-2xl overflow-hidden border border-accent/40 bg-core-elevated shadow-md">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatarUrl} alt={character.name} className="h-full w-full object-cover" />
          </div>
          <h2 className="font-display text-lg font-bold text-text-primary">
            Initiate Scene with {character.name}
          </h2>
          <p className="text-xs text-text-muted max-w-sm">
            Send a message below or press Continue to advance the narrative.
          </p>
        </div>
      }
      renderUserContent={renderUserContent}
      renderModelContent={renderModelContent}
      renderModelExtraActions={renderModelExtraActions}
      renderStreamingContent={renderStreamingContent}
    />
  );
}
