'use client';

import React from 'react';
import {
  Pin,
  Edit3,
  RotateCcw,
  Copy,
  ChevronLeft,
  ChevronRight,
  Check,
  Compass,
} from 'lucide-react';
import type { ChatMessage } from '@/types/chat';
import { cn } from '@/lib/utils';
import { AccentButton } from '@/components/ui/accent-button';
import { InlineRoleplayText } from '@/components/chat/inline-roleplay-text';

export interface ChatMessageItemProps {
  message: ChatMessage;
  isLatest: boolean;
  isStreaming: boolean;
  userPersonaName: string;
  userInitials: string;
  modelName: string;
  modelAvatarUrl: string;
  isEditing: boolean;
  editText: string;
  isCopied: boolean;
  onEditTextChange: (value: string) => void;
  onStartEdit: (msg: ChatMessage, displayContent: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msgId: string) => void;
  onCopy: (msgId: string, text: string) => void;
  onSelectVariant: (msgId: string, index: number) => void;
  onRegenerate: (msgId: string) => void;
  onPinMessage: (msgId: string) => void;
  onRewindMessage: (msgId: string) => void;
  renderUserContent?: (text: string, msg: ChatMessage) => React.ReactNode;
  renderModelContent: (msg: ChatMessage, text: string) => React.ReactNode;
  renderModelExtraActions?: (msg: ChatMessage, text: string) => React.ReactNode;
  allowUserRewind?: boolean;
  allowModelEdit?: boolean;
  allowRewindOnLatest?: boolean;
  showUserCopy?: boolean;
  modelBubbleMaxWidthClass?: string;
  modelHeaderClassName?: string;
  userAvatarClassName?: string;
  regenerateLabel?: string;
  variantStyle?: 'bar' | 'inline';
}

export const ChatMessageItem = React.memo(function ChatMessageItem({
  message: msg,
  isLatest,
  isStreaming,
  userPersonaName,
  userInitials,
  modelName,
  modelAvatarUrl,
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
  renderUserContent,
  renderModelContent,
  renderModelExtraActions,
  allowUserRewind = false,
  allowModelEdit = false,
  allowRewindOnLatest = false,
  showUserCopy = true,
  modelBubbleMaxWidthClass = 'atlas-turn-bubble-wrap',
  modelHeaderClassName = 'font-display font-bold text-xs text-text-primary',
  userAvatarClassName = 'h-8 w-8 shrink-0 rounded-full border border-accent/30 bg-accent/20 flex items-center justify-center font-mono text-xs font-bold text-accent shadow-sm',
  regenerateLabel = 'Swipe',
  variantStyle = 'bar',
}: ChatMessageItemProps) {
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
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="rounded px-2 py-1 text-[11px] text-text-muted hover:text-text-primary"
                >
                  Cancel
                </button>
                <AccentButton
                  type="button"
                  onClick={() => onSaveEdit(msg.id)}
                  className="rounded px-3 py-1 text-[11px] font-semibold"
                >
                  Save
                </AccentButton>
              </div>
            </div>
          ) : (
            <div className="relative max-w-full rounded-2xl border border-bubble-user-border bg-bubble-user px-4 py-3 text-text-primary shadow-sm">
              {renderUserContent ? (
                renderUserContent(displayContent, msg)
              ) : (
                <p className="whitespace-pre-wrap break-words" style={{ margin: 0 }}>
                  <InlineRoleplayText text={displayContent} />
                </p>
              )}
            </div>
          )}

          {!isEditing && (
            <div className="atlas-turn-actions opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1.5 pt-0.5 px-1 text-text-muted text-[11px]">
              <button
                type="button"
                onClick={() => onStartEdit(msg, displayContent)}
                className="hover:text-text-primary flex items-center gap-1"
                title="Edit message"
              >
                <Edit3 className="h-3 w-3" />
                <span>Edit</span>
              </button>
              {showUserCopy && (
                <>
                  <span>&bull;</span>
                  <button
                    type="button"
                    onClick={() => onCopy(msg.id, displayContent)}
                    className="hover:text-text-primary flex items-center gap-1"
                    title="Copy text"
                  >
                    {isCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>Copy</span>
                  </button>
                </>
              )}
              {allowUserRewind && (
                <>
                  <span>&bull;</span>
                  <button
                    type="button"
                    onClick={() => onRewindMessage(msg.id)}
                    className="hover:text-danger flex items-center gap-1"
                    title="Rewind conversation back to this turn"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Rewind here</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className={userAvatarClassName}>
          {userInitials}
        </div>
      </div>
    );
  }

  const showRewind = allowRewindOnLatest || !isLatest;
  const extraActions = renderModelExtraActions ? renderModelExtraActions(msg, displayContent) : null;

  return (
    <div data-turn-id={msg.id} tabIndex={-1} className="atlas-turn-row flex justify-start gap-3 group">
      <div className="h-8 w-8 shrink-0 rounded-full overflow-hidden border border-border-subtle bg-core-elevated shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={modelAvatarUrl} alt={modelName} className="h-full w-full object-cover" />
      </div>

      <div className={cn('flex min-w-0 flex-col items-start space-y-1', modelBubbleMaxWidthClass)}>
        <div className="flex items-center gap-2 px-1">
          <span className={modelHeaderClassName}>
            {modelName}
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
              aria-label={`Edit ${modelName} message`}
              value={editText}
              onChange={(e) => onEditTextChange(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-border-hairline bg-input p-2 text-xs text-text-primary focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancelEdit}
                className="rounded px-2 py-1 text-[11px] text-text-muted hover:text-text-primary"
              >
                Cancel
              </button>
              <AccentButton
                type="button"
                onClick={() => onSaveEdit(msg.id)}
                className="rounded px-3 py-1 text-[11px] font-semibold"
              >
                Save Turn
              </AccentButton>
            </div>
          </div>
        ) : (
          <div className="relative rounded-2xl border border-bubble-ai-border bg-bubble-ai px-4 py-3 text-text-primary shadow-sm w-full">
            {renderModelContent(msg, displayContent)}
          </div>
        )}

        {variantStyle === 'bar' && variants.length > 1 && (
          <div className="flex items-center gap-2 px-1 text-xs text-text-muted">
            <button
              type="button"
              disabled={variantIndex <= 0 || isStreaming}
              onClick={() => onSelectVariant(msg.id, variantIndex - 1)}
              className="icon-btn h-5 w-5 disabled:opacity-30"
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
              disabled={variantIndex >= variants.length - 1 || isStreaming}
              onClick={() => onSelectVariant(msg.id, variantIndex + 1)}
              className="icon-btn h-5 w-5 disabled:opacity-30"
              title="Next Take"
              aria-label="Next take"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        )}

        {!isEditing && (
          <div className="atlas-turn-actions max-w-full flex-wrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-2 pt-0.5 px-1 text-text-muted text-[11px]">
            {variantStyle === 'inline' && variants.length > 1 && (
              <div className="flex items-center gap-1 rounded-md border border-border-hairline bg-input px-1.5 py-0.5 text-[10px]">
                <button
                  type="button"
                  disabled={variantIndex <= 0 || isStreaming}
                  onClick={() => onSelectVariant(msg.id, variantIndex - 1)}
                  aria-label="Previous take"
                >
                  <ChevronLeft className="h-3 w-3" />
                </button>
                <span className="font-mono">
                  {variantIndex + 1}/{variants.length}
                </span>
                <button
                  type="button"
                  disabled={variantIndex >= variants.length - 1 || isStreaming}
                  onClick={() => onSelectVariant(msg.id, variantIndex + 1)}
                  aria-label="Next take"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}

            <button
              type="button"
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

            {isLatest && !isStreaming && (
              <>
                <span>&bull;</span>
                <button
                  type="button"
                  onClick={() => onRegenerate(msg.id)}
                  className="hover:text-text-primary flex items-center gap-1"
                  title="Regenerate alternative take"
                >
                  {regenerateLabel === 'Alternative Take' ? (
                    <Compass className="h-3 w-3" />
                  ) : (
                    <RotateCcw className="h-3 w-3" />
                  )}
                  <span>{regenerateLabel}</span>
                </button>
              </>
            )}

            {allowModelEdit && (
              <>
                <span>&bull;</span>
                <button
                  type="button"
                  onClick={() => onStartEdit(msg, displayContent)}
                  className="hover:text-text-primary flex items-center gap-1"
                  title="Edit message"
                >
                  <Edit3 className="h-3 w-3" />
                  <span>Edit</span>
                </button>
              </>
            )}

            {extraActions && (
              <>
                <span>&bull;</span>
                {extraActions}
              </>
            )}

            <span>&bull;</span>
            <button
              type="button"
              onClick={() => onCopy(msg.id, displayContent)}
              aria-label="Copy message"
              className="hover:text-text-primary flex items-center gap-1"
              title="Copy text"
            >
              {isCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              <span>Copy</span>
            </button>

            {showRewind && (
              <>
                <span>&bull;</span>
                <button
                  type="button"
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
