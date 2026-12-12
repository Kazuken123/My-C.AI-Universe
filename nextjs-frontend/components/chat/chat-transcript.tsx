'use client';

import React, { useRef, useLayoutEffect, useState } from 'react';
import type { ChatMessage } from '@/types/chat';
import { getInitials } from '@/lib/chat-utils';
import { ChatMessageItem } from './chat-message-item';

export interface ChatTranscriptProps {
  messages: ChatMessage[];
  userPersonaName?: string;
  modelName: string;
  modelAvatarUrl: string;
  isStreaming: boolean;
  streamingBuffer: string;
  onSelectVariant: (messageId: string, index: number) => void;
  onRegenerate: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRewindMessage: (messageId: string) => void;
  confirmRewind?: boolean | string;
  emptyState?: React.ReactNode;
  renderUserContent?: (text: string, msg: ChatMessage) => React.ReactNode;
  renderModelContent: (msg: ChatMessage, text: string) => React.ReactNode;
  renderModelExtraActions?: (msg: ChatMessage, text: string) => React.ReactNode;
  renderStreamingContent: (streamingBuffer: string) => React.ReactNode;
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
}

export function ChatTranscript({
  messages,
  userPersonaName = 'Traveler',
  modelName,
  modelAvatarUrl,
  isStreaming,
  streamingBuffer,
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
}: ChatTranscriptProps) {
  const pageSize = 28;
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const visibleStart = Math.max(0, messages.length - visibleCount);
  const keepAtBottom = useRef(true);
  const historyAnchor = useRef<{ id: string; top: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const anchor = historyAnchor.current;
    if (anchor) {
      const row = [...container.querySelectorAll<HTMLElement>('[data-turn-id]')]
        .find((element) => element.dataset.turnId === anchor.id);
      if (row) container.scrollTop += row.getBoundingClientRect().top - anchor.top;
      historyAnchor.current = null;
    } else if (keepAtBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, visibleCount, streamingBuffer, isStreaming, scrollTrigger]);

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

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleStartEdit = (msg: ChatMessage, displayContent: string) => {
    setEditingId(msg.id);
    setEditText(displayContent);
  };

  const handleSaveEdit = (msgId: string) => {
    if (!editText.trim()) return;
    onEditMessage(msgId, editText.trim());
    setEditingId(null);
  };

  const handleRewind = (msgId: string) => {
    if (confirmRewind !== false) {
      const promptText =
        typeof confirmRewind === 'string'
          ? confirmRewind
          : 'Rewind conversation to this turn? Later messages will be discarded.';
      if (typeof window !== 'undefined' && !window.confirm(promptText)) return;
    }
    onRewindMessage(msgId);
  };

  const userInitials = getInitials(userPersonaName);

  return (
    <div
      ref={containerRef}
      onScroll={(event) => {
        const container = event.currentTarget;
        keepAtBottom.current =
          container.scrollHeight - container.scrollTop - container.clientHeight < 120;
      }}
      className="atlas-chat-transcript flex-1 overflow-y-auto p-4 md:p-6 space-y-6"
    >
      {messages.length === 0 && !isStreaming && emptyState}

      {visibleStart > 0 && (
        <div className="atlas-older-turns">
          <button className="btn-secondary btn-sm" type="button" onClick={loadOlderTurns}>
            Show earlier messages
          </button>
        </div>
      )}

      {messages.slice(visibleStart).map((msg, index) => (
        <ChatMessageItem
          key={msg.id}
          message={msg}
          isLatest={index + visibleStart === messages.length - 1}
          isStreaming={isStreaming}
          userPersonaName={userPersonaName}
          userInitials={userInitials}
          modelName={modelName}
          modelAvatarUrl={modelAvatarUrl}
          isEditing={editingId === msg.id}
          editText={editText}
          isCopied={copiedId === msg.id}
          onEditTextChange={setEditText}
          onStartEdit={handleStartEdit}
          onCancelEdit={() => setEditingId(null)}
          onSaveEdit={handleSaveEdit}
          onCopy={handleCopy}
          onSelectVariant={onSelectVariant}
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
      ))}

      {isStreaming && renderStreamingContent(streamingBuffer)}
    </div>
  );
}
