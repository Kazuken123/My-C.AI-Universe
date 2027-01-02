'use client';

import React, { useEffect, useRef, useLayoutEffect, useState, useCallback, useSyncExternalStore } from 'react';
import {
  Pin,
  Edit3,
  RotateCcw,
  Copy,
  Volume2,
  ChevronLeft,
  ChevronRight,
  Check,
} from 'lucide-react';
import type { Character } from '@/types/character';
import type { ChatMessage } from '@/types/chat';
import { resolveAvatarUrl } from '@/lib/character-utils';
import { getInitials, stripStreamingRelState } from '@/lib/chat-utils';
import type { StreamingBufferStore } from '@/lib/streaming-buffer-store';
import { resolveCharacterExpressionAvatar } from '../../../shared/domain/character-expressions.js';
import { useLiveAnnouncer } from '@/context/live-announcer-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { cn } from '@/lib/utils';
import { AccentButton } from '@/components/ui/accent-button';
import { InlineRoleplayText } from '@/components/chat/inline-roleplay-text';

function getLatestAssistantReply(messages: ChatMessage[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role === 'user') continue;
    const variants = msg.variants || [];
    const variantIndex = msg.selectedVariantIndex ?? 0;
    const rawText =
      variants.length > 0 && variants[variantIndex]?.text
        ? variants[variantIndex].text
        : msg.content;
    const cleanText = stripStreamingRelState(rawText || '').trim();
    return {
      signature: `${msg.id}:${variantIndex}:${cleanText}`,
      text: cleanText,
    };
  }
  return null;
}

export interface ChatMessagesProps {
  character: Character;
  relationshipMood?: string;
  messages: ChatMessage[];
  userPersonaName?: string;
  isStreaming: boolean;
  mutationsPaused?: boolean;
  streamingStore?: StreamingBufferStore;
  streamingBuffer?: string;
  onSelectVariant: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void | boolean | Promise<void | boolean>;
  onRewindMessage: (messageId: string) => void;
  onSpeakText: (text: string, messageId?: string, variantIndex?: number) => void;
}

const noopSubscribe = () => () => {};

/**
 * Keep the transcript's line spacing while formatting roleplay emphasis.
 */
export const FormattedRoleplayText = React.memo(function FormattedRoleplayText({ text }: { text: string }) {
  const clean = stripStreamingRelState(text);
  if (!clean) return null;

  // Split lines
  const lines = clean.split('\n');

  return (
    <div className="atlas-turn-copy space-y-1.5">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-2" />;

        return (
          <p key={idx} className="break-words">
            <InlineRoleplayText text={line} />
          </p>
        );
      })}
    </div>
  );
});

export interface ChatMessageRowProps {
  msg: ChatMessage;
  isLatest: boolean;
  mutationsPaused?: boolean;
  characterName: string;
  avatarUrl: string;
  userPersonaName: string;
  userInitials: string;
  isEditing: boolean;
  editText: string;
  isCopied: boolean;
  onEditTextChange: (nextText: string) => void;
  onStartEdit: (msg: ChatMessage) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msgId: string) => void;
  onCopy: (id: string, text: string) => void;
  onSelectVariant: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onRewindMessage: (messageId: string) => void;
  onSpeakText: (text: string, messageId?: string, variantIndex?: number) => void;
}

export const ChatMessageRow = React.memo(function ChatMessageRow({
  msg,
  isLatest,
  mutationsPaused = false,
  characterName,
  avatarUrl,
  userPersonaName,
  userInitials,
  isEditing,
  editText,
  isCopied,
  onEditTextChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCopy,
  onSelectVariant,
  onRegenerate,
  onPinMessage,
  onRewindMessage,
  onSpeakText,
}: ChatMessageRowProps) {
  const isUser = msg.role === 'user';
  const variants = msg.variants || [];
  const variantIndex = msg.selectedVariantIndex ?? 0;
  const displayContent =
    variants.length > 0 && variants[variantIndex]?.text
      ? variants[variantIndex].text
      : msg.content;

  if (isUser) {
    return (
      <div data-turn-id={msg.id} tabIndex={-1} className="atlas-turn-row flex justify-end gap-3 group">
        <div className="atlas-turn-bubble-wrap flex min-w-0 flex-col items-end space-y-1">
          <span className="font-mono text-[11px] text-text-muted px-1">
            {userPersonaName}
          </span>

          {isEditing ? (
            <div className="w-full space-y-2 rounded-2xl border border-accent/40 bg-bubble-user p-3">
              <textarea
                aria-label="Edit your message"
                value={editText}
                onChange={(e) => onEditTextChange(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-border-hairline bg-input p-2 text-xs text-text-primary focus:border-accent"
              />
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="atlas-action atlas-action--tertiary atlas-action--compact rounded px-2 py-1 text-[11px] text-text-muted hover:text-text-primary"
                >
                  Cancel
                </button>
                <AccentButton
                  type="button"
                  disabled={mutationsPaused}
                  onClick={() => onSaveEdit(msg.id)}
                  className="atlas-action--compact rounded px-3 py-1 text-[11px] font-semibold"
                >
                  Save
                </AccentButton>
              </div>
            </div>
          ) : (
            <div className="relative rounded-2xl border border-bubble-user-border bg-bubble-user px-4 py-3 text-text-primary shadow-sm">
              <FormattedRoleplayText text={displayContent} />
            </div>
          )}

          {/* Turn Actions on Hover */}
          {!isEditing && (
            <div className="atlas-turn-actions atlas-character-turn-actions opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1.5 pt-0.5 px-1 text-text-muted text-[11px]">
              <button
                type="button"
                disabled={mutationsPaused}
                onClick={() => onStartEdit(msg)}
                className="hover:text-text-primary flex items-center gap-1"
                title="Edit message"
              >
                <Edit3 className="h-3 w-3" />
                <span>Edit</span>
              </button>
              <span className="atlas-turn-action-separator" aria-hidden="true">&bull;</span>
              <button
                type="button"
                onClick={() => onCopy(msg.id, displayContent)}
                className="hover:text-text-primary flex items-center gap-1"
                title="Copy text"
              >
                {isCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                <span>Copy</span>
              </button>
            </div>
          )}
        </div>

        {/* User Monogram Avatar */}
        <div className="h-8 w-8 shrink-0 rounded-full border border-accent/30 bg-accent/20 flex items-center justify-center font-mono text-xs font-bold text-accent shadow-sm">
          {userInitials}
        </div>
      </div>
    );
  }

  // Model / Character Message
  return (
    <div data-turn-id={msg.id} tabIndex={-1} className="atlas-turn-row flex justify-start gap-3 group">
      {/* Character Avatar */}
      <div className="h-8 w-8 shrink-0 rounded-full overflow-hidden border border-border-subtle bg-core-elevated shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={avatarUrl} alt={characterName} className="h-full w-full object-cover" />
      </div>

      <div className="atlas-turn-bubble-wrap flex min-w-0 flex-col items-start space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-1">
          <span className="font-display font-bold text-xs text-text-primary">
            {characterName}
          </span>

          {msg.isPinned && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] text-accent">
              <Pin className="h-2.5 w-2.5" />
              Pinned
            </span>
          )}
        </div>

        {isEditing ? (
          <div className="w-full space-y-2 rounded-2xl border border-accent/40 bg-bubble-ai p-3">
            <textarea
              aria-label={`Edit ${characterName} message`}
              value={editText}
              onChange={(e) => onEditTextChange(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-border-hairline bg-input p-2 text-xs text-text-primary focus:border-accent"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={onCancelEdit}
                className="atlas-action atlas-action--tertiary atlas-action--compact rounded px-2 py-1 text-[11px] text-text-muted hover:text-text-primary"
              >
                Cancel
              </button>
              <AccentButton
                type="button"
                disabled={mutationsPaused}
                  onClick={() => onSaveEdit(msg.id)}
                className="atlas-action--compact rounded px-3 py-1 text-[11px] font-semibold"
              >
                Save Turn
              </AccentButton>
            </div>
          </div>
        ) : (
          <div className="relative rounded-2xl border border-bubble-ai-border bg-bubble-ai px-4 py-3 text-text-primary shadow-sm">
            <FormattedRoleplayText text={displayContent} />
          </div>
        )}

        {/* Multi-take / Variant Switcher Bar (if variants exist) */}
        {variants.length > 1 && (
          <div className="atlas-character-take-switcher flex items-center gap-2 px-1 text-xs text-text-muted">
            <button
              type="button"
              disabled={mutationsPaused || variantIndex <= 0}
              onClick={() => onSelectVariant(msg.id, variantIndex - 1)}
              className="icon-btn h-6 w-6 disabled:opacity-30"
              title="Previous Take"
              aria-label="Previous take"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
            <span className="font-mono text-[10px]">
              Take {variantIndex + 1} of {variants.length}
            </span>
            <button
              type="button"
              disabled={mutationsPaused || variantIndex >= variants.length - 1}
              onClick={() => onSelectVariant(msg.id, variantIndex + 1)}
              className="icon-btn h-6 w-6 disabled:opacity-30"
              title="Next Take"
              aria-label="Next take"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Turn Actions on Hover */}
        {!isEditing && (
          <div className="atlas-turn-actions atlas-character-turn-actions opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-2 pt-0.5 px-1 text-text-muted text-[11px]">
            <button
              type="button"
              disabled={mutationsPaused}
                  onClick={() => onPinMessage(msg.id)}
              className={cn(
                'hover:text-text-primary flex items-center gap-1',
                msg.isPinned && 'text-accent'
              )}
              title={msg.isPinned ? 'Unpin from memory' : 'Pin to memory'}
            >
              <Pin className="h-3 w-3" />
              <span>{msg.isPinned ? 'Pinned' : 'Pin'}</span>
            </button>
            <span className="atlas-turn-action-separator" aria-hidden="true">&bull;</span>
            {isLatest && (
              <>
                <button
                  type="button"
                  disabled={mutationsPaused}
                  onClick={() => onRegenerate(msg.id)}
                  className="hover:text-text-primary flex items-center gap-1"
                  title="Regenerate alternative take"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Swipe</span>
                </button>
                <span className="atlas-turn-action-separator" aria-hidden="true">&bull;</span>
              </>
            )}
            <button
              type="button"
              onClick={() => onSpeakText(displayContent, msg.id, msg.selectedVariantIndex)}
              className="hover:text-text-primary flex items-center gap-1"
              title="Speak text aloud"
            >
              <Volume2 className="h-3 w-3" />
              <span>Speak</span>
            </button>
            <span className="atlas-turn-action-separator" aria-hidden="true">&bull;</span>
            <button
              type="button"
              onClick={() => onCopy(msg.id, displayContent)}
              className="hover:text-text-primary flex items-center gap-1"
              title="Copy text"
            >
              {isCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              <span>Copy</span>
            </button>
            {!isLatest && (
              <>
                <span className="atlas-turn-action-separator" aria-hidden="true">&bull;</span>
                <button
                  type="button"
                  disabled={mutationsPaused}
                  onClick={() => onRewindMessage(msg.id)}
                  className="hover:text-rose-400 flex items-center gap-1"
                  title="Rewind storyline back to this point"
                >
                  <RotateCcw className="h-3 w-3 text-rose-400" />
                  <span>Rewind</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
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
    <div className="atlas-turn-row flex justify-start gap-3">
      <div className="h-8 w-8 shrink-0 rounded-full overflow-hidden border border-accent/60 bg-core-elevated shadow-md">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={avatarUrl} alt={characterName} className="h-full w-full object-cover" />
      </div>

      <div className="atlas-turn-bubble-wrap flex min-w-0 flex-col items-start space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-1">
          <span className="font-display font-bold text-xs text-text-primary">
            {characterName}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-accent/40 bg-accent/15 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-accent">
            STREAMING
          </span>
        </div>

        <div className="atlas-stream-bubble relative rounded-2xl border border-accent/40 bg-bubble-ai px-4 py-3 text-text-primary shadow-md min-h-[44px]">
          {streamingBuffer.trim() ? (
            <FormattedRoleplayText text={streamingBuffer} />
          ) : (
            <span className="text-text-muted italic text-xs">
              Contemplating response...
            </span>
          )}
          <span className="atlas-stream-caret" aria-hidden="true" />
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
  mutationsPaused = false,
  streamingStore,
  streamingBuffer = '',
  onSelectVariant,
  onRegenerate,
  onPinMessage,
  onEditMessage,
  onRewindMessage,
  onSpeakText,
}: ChatMessagesProps) {
  const pageSize = 28;
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const visibleStart = Math.max(0, messages.length - visibleCount);
  const keepAtBottom = useRef(true);
  const historyAnchor = useRef<{ id: string; top: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const editTextRef = useRef(editText);
  editTextRef.current = editText;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const { announce } = useLiveAnnouncer();
  const { accountPreferences } = useUserPreferences();
  const autoScroll = accountPreferences.chat.autoScroll;
  const autoScrollRef = useRef(autoScroll);
  autoScrollRef.current = autoScroll;
  const wasStreamingRef = useRef(isStreaming);
  const streamStartSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!wasStreamingRef.current && isStreaming) {
      streamStartSignatureRef.current = getLatestAssistantReply(messages)?.signature ?? null;
      announce(`${character.name} is replying...`, 'polite');
    } else if (wasStreamingRef.current && !isStreaming) {
      const latestReply = getLatestAssistantReply(messages);
      if (latestReply && latestReply.signature !== streamStartSignatureRef.current && latestReply.text) {
        announce(`${character.name}: ${latestReply.text}`, 'polite');
      }
      streamStartSignatureRef.current = null;
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, messages, character.name, announce]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const anchor = historyAnchor.current;
    if (anchor) {
      const row = [...container.querySelectorAll<HTMLElement>('[data-turn-id]')]
        .find(element => element.dataset.turnId === anchor.id);
      if (row) container.scrollTop += row.getBoundingClientRect().top - anchor.top;
      historyAnchor.current = null;
    } else if (autoScroll && keepAtBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, visibleCount, isStreaming, autoScroll]);

  const scrollToBottomIfPinned = useCallback(() => {
    const container = containerRef.current;
    if (container && autoScrollRef.current && keepAtBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, []);

  const loadOlderTurns = () => {
    const container = containerRef.current;
    const firstTurn = container?.querySelector<HTMLElement>('[data-turn-id]');
    if (!firstTurn?.dataset.turnId) return;
    const shouldMoveFocus = visibleStart <= pageSize && document.activeElement === container?.querySelector('.atlas-older-turns button');
    historyAnchor.current = {
      id: firstTurn.dataset.turnId,
      top: firstTurn.getBoundingClientRect().top,
    };
    keepAtBottom.current = false;
    setVisibleCount(count => count + pageSize);
    if (shouldMoveFocus) firstTurn.focus({ preventScroll: true });
  };

  const handleCopy = useCallback((id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    announce('Message copied to clipboard', 'polite');
    setTimeout(() => setCopiedId(null), 1500);
  }, [announce]);

  const handleSelectVariant = useCallback((msgId: string, nextIndex: number) => {
    if (mutationsPaused) return;
    const target = messagesRef.current.find((m) => m.id === msgId);
    const totalVariants = target?.variants?.length ?? 0;
    if (totalVariants > 0 && (nextIndex < 0 || nextIndex >= totalVariants)) return;
    onSelectVariant(msgId, nextIndex);
    if (totalVariants > 0) {
      announce(`Take ${nextIndex + 1} of ${totalVariants}`, 'polite');
    }
  }, [onSelectVariant, announce, mutationsPaused]);

  const handleStartEdit = useCallback((msg: ChatMessage) => {
    if (mutationsPaused) return;
    setEditingId(msg.id);
    setEditText(msg.content);
  }, [mutationsPaused]);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleSaveEdit = useCallback(async (msgId: string) => {
    const trimmed = editTextRef.current.trim();
    if (!trimmed || mutationsPaused) return;
    const accepted = await onEditMessage(msgId, trimmed);
    if (accepted !== false) setEditingId(current => current === msgId ? null : current);
  }, [onEditMessage, mutationsPaused]);

  const avatarUrl = resolveAvatarUrl(
    resolveCharacterExpressionAvatar(character, relationshipMood) || character.avatar,
    character.name
  );
  const userInitials = getInitials(userPersonaName);

  return (
    <div
      ref={containerRef}
      onScroll={event => {
        const container = event.currentTarget;
        keepAtBottom.current = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
      }}
      className="atlas-chat-transcript min-h-0 flex-1 overflow-y-auto p-4 md:p-6 space-y-6"
    >
      {messages.length === 0 && !isStreaming && (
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
      )}

      {visibleStart > 0 && (
        <div className="atlas-older-turns">
          <button className="btn-secondary btn-sm" type="button" onClick={loadOlderTurns}>Show earlier messages</button>
        </div>
      )}

      {messages.slice(visibleStart).map((msg, index) => {
        const isLatest = index + visibleStart === messages.length - 1;
        const isEditing = editingId === msg.id;

        return (
          <ChatMessageRow
            key={msg.id}
            msg={msg}
            isLatest={isLatest}
            mutationsPaused={mutationsPaused}
            characterName={character.name}
            avatarUrl={avatarUrl}
            userPersonaName={userPersonaName}
            userInitials={userInitials}
            isEditing={isEditing}
            editText={isEditing ? editText : ''}
            isCopied={copiedId === msg.id}
            onEditTextChange={setEditText}
            onStartEdit={handleStartEdit}
            onCancelEdit={handleCancelEdit}
            onSaveEdit={handleSaveEdit}
            onCopy={handleCopy}
            onSelectVariant={handleSelectVariant}
            onRegenerate={onRegenerate}
            onPinMessage={onPinMessage}
            onRewindMessage={onRewindMessage}
            onSpeakText={onSpeakText}
          />
        );
      })}

      {/* Streaming Live Token Bubble */}
      {isStreaming && (
        <ChatStreamingBubble
          avatarUrl={avatarUrl}
          characterName={character.name}
          streamingStore={streamingStore}
          fallbackBuffer={streamingBuffer}
          onBufferUpdate={scrollToBottomIfPinned}
        />
      )}

      {/* Bottom Anchor */}

    </div>
  );
}
