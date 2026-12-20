'use client';

import React, { useCallback, useEffect, useRef, useLayoutEffect, useState } from 'react';
import type { ChatMessage } from '@/types/chat';
import { getInitials, stripStreamingRelState } from '@/lib/chat-utils';
import { useLiveAnnouncer } from '@/context/live-announcer-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { ChatMessageItem } from './chat-message-item';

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

export interface ChatTranscriptProps {
  messages: ChatMessage[];
  userPersonaName?: string;
  modelName: string;
  modelAvatarUrl: string;
  isStreaming: boolean;
  streamingBuffer?: string;
  onSelectVariant: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void | Promise<boolean | void>;
  onRewindMessage: (messageId: string) => void;
  confirmRewind?: boolean | string;
  emptyState?: React.ReactNode;
  renderUserContent?: (text: string, msg: ChatMessage) => React.ReactNode;
  renderModelContent: (msg: ChatMessage, text: string) => React.ReactNode;
  renderModelExtraActions?: (msg: ChatMessage, text: string) => React.ReactNode;
  renderStreamingContent: (streamingBuffer: string, onBufferUpdate: () => void) => React.ReactNode;
  allowUserRewind?: boolean;
  allowModelEdit?: boolean;
  allowRewindOnLatest?: boolean;
  showUserCopy?: boolean;
  modelBubbleMaxWidthClass?: string;
  modelHeaderClassName?: string;
  userAvatarClassName?: string;
  regenerateLabel?: string;
  variantStyle?: 'bar' | 'inline';
  scrollTrigger?: unknown;
  onReplyComplete?: () => void;
}

export function ChatTranscript({
  messages,
  userPersonaName = 'Traveler',
  modelName,
  modelAvatarUrl,
  isStreaming,
  streamingBuffer = '',
  onSelectVariant,
  onRegenerate,
  onPinMessage,
  onEditMessage,
  onRewindMessage,
  confirmRewind = true,
  emptyState,
  renderUserContent,
  renderModelContent,
  renderModelExtraActions,
  renderStreamingContent,
  allowUserRewind = false,
  allowModelEdit = false,
  allowRewindOnLatest = false,
  showUserCopy = true,
  modelBubbleMaxWidthClass,
  modelHeaderClassName,
  userAvatarClassName,
  regenerateLabel,
  variantStyle,
  scrollTrigger,
  onReplyComplete,
}: ChatTranscriptProps) {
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
  const onReplyCompleteRef = useRef(onReplyComplete);
  onReplyCompleteRef.current = onReplyComplete;
  const wasStreamingRef = useRef(isStreaming);
  const streamStartSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!wasStreamingRef.current && isStreaming) {
      streamStartSignatureRef.current = getLatestAssistantReply(messages)?.signature ?? null;
      announce(`${modelName} is replying...`, 'polite');
    } else if (wasStreamingRef.current && !isStreaming) {
      const latestReply = getLatestAssistantReply(messages);
      if (latestReply && latestReply.signature !== streamStartSignatureRef.current && latestReply.text) {
        announce(`${modelName}: ${latestReply.text}`, 'polite');
        onReplyCompleteRef.current?.();
      }
      streamStartSignatureRef.current = null;
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, messages, modelName, announce]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const anchor = historyAnchor.current;
    if (anchor) {
      const row = [...container.querySelectorAll<HTMLElement>('[data-turn-id]')]
        .find((element) => element.dataset.turnId === anchor.id);
      if (row) container.scrollTop += row.getBoundingClientRect().top - anchor.top;
      historyAnchor.current = null;
    } else if (autoScroll && keepAtBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, visibleCount, streamingBuffer, isStreaming, scrollTrigger, autoScroll]);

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
    const shouldMoveFocus =
      visibleStart <= pageSize &&
      document.activeElement === container?.querySelector('.atlas-older-turns button');
    historyAnchor.current = {
      id: firstTurn.dataset.turnId,
      top: firstTurn.getBoundingClientRect().top,
    };
    keepAtBottom.current = false;
    setVisibleCount((count) => count + pageSize);
    if (shouldMoveFocus) firstTurn.focus({ preventScroll: true });
  };

  const handleCopy = useCallback((id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    announce('Message copied to clipboard', 'polite');
    window.setTimeout(() => setCopiedId(null), 1500);
  }, [announce]);

  const handleSelectVariant = useCallback((msgId: string, nextIndex: number) => {
    const target = messagesRef.current.find((m) => m.id === msgId);
    const totalVariants = target?.variants?.length ?? 0;
    if (totalVariants > 0 && (nextIndex < 0 || nextIndex >= totalVariants)) return;
    onSelectVariant(msgId, nextIndex);
    if (totalVariants > 0) {
      announce(`Take ${nextIndex + 1} of ${totalVariants}`, 'polite');
    }
  }, [onSelectVariant, announce]);

  const handleStartEdit = useCallback((msg: ChatMessage, displayContent: string) => {
    setEditingId(msg.id);
    setEditText(displayContent);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleSaveEdit = useCallback(async (msgId: string) => {
    const trimmed = editTextRef.current.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    const result = await onEditMessage(msgId, trimmed);
    if (result !== false) {
      setEditingId(null);
    }
  }, [onEditMessage]);

  const handleRewind = useCallback((msgId: string) => {
    if (confirmRewind !== false) {
      const promptText =
        typeof confirmRewind === 'string'
          ? confirmRewind
          : 'Rewind conversation to this turn? Later messages will be discarded.';
      if (typeof window !== 'undefined' && !window.confirm(promptText)) return;
    }
    onRewindMessage(msgId);
  }, [confirmRewind, onRewindMessage]);

  const userInitials = getInitials(userPersonaName);

  return (
    <div
      ref={containerRef}
      onScroll={(event) => {
        const container = event.currentTarget;
        keepAtBottom.current =
          container.scrollHeight - container.scrollTop - container.clientHeight < 120;
      }}
      className="atlas-chat-transcript min-h-0 flex-1 overflow-y-auto p-4 md:p-6 space-y-6"
    >
      {messages.length === 0 && !isStreaming && emptyState}

      {visibleStart > 0 && (
        <div className="atlas-older-turns">
          <button className="btn-secondary btn-sm" type="button" onClick={loadOlderTurns}>
            Show earlier messages
          </button>
        </div>
      )}

      {messages.slice(visibleStart).map((msg, index) => {
        const isLatest = index + visibleStart === messages.length - 1;
        const isEditing = editingId === msg.id;
        const hasVariants = (msg.variants?.length ?? 0) > 1;

        return (
          <ChatMessageItem
            key={msg.id}
            message={msg}
            isLatest={isLatest}
            isStreaming={isStreaming && (isLatest || hasVariants)}
            userPersonaName={userPersonaName}
            userInitials={userInitials}
            modelName={modelName}
            modelAvatarUrl={modelAvatarUrl}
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
            onRewindMessage={handleRewind}
            renderUserContent={renderUserContent}
            renderModelContent={renderModelContent}
            renderModelExtraActions={renderModelExtraActions}
            allowUserRewind={allowUserRewind}
            allowModelEdit={allowModelEdit}
            allowRewindOnLatest={allowRewindOnLatest}
            showUserCopy={showUserCopy}
            modelBubbleMaxWidthClass={modelBubbleMaxWidthClass}
            modelHeaderClassName={modelHeaderClassName}
            userAvatarClassName={userAvatarClassName}
            regenerateLabel={regenerateLabel}
            variantStyle={variantStyle}
          />
        );
      })}

      {isStreaming && renderStreamingContent(streamingBuffer, scrollToBottomIfPinned)}
    </div>
  );
}
