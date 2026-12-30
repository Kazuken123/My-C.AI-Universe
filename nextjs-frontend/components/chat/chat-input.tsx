'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Send, Sparkles, Loader2 } from 'lucide-react';
import { useUserPreferences } from '@/context/user-preferences-context';

export interface ChatInputProps {
  onSendMessage: (message: string) => Promise<void>;
  onContinueScene: () => Promise<void>;
  sessionId?: string | null;
  accountId?: string | null;
  draftsRef?: React.MutableRefObject<Map<string, string>>;
  recoveredDraft?: { id: string; scopeKey: string; text: string } | null;
  onConsumeRecoveredDraft?: (id: string) => void;
  disabled?: boolean;
  isStreaming?: boolean;
}

export const ChatInput = React.memo(function ChatInput({
  onSendMessage,
  onContinueScene,
  sessionId = null,
  accountId = null,
  draftsRef,
  recoveredDraft = null,
  onConsumeRecoveredDraft,
  disabled = false,
  isStreaming = false,
}: ChatInputProps) {
  const scopeKey = `${accountId || 'guest'}:${sessionId || 'none'}`;
  const localDraftsRef = useRef<Map<string, string>>(new Map());
  const draftsByScopeRef = draftsRef ?? localDraftsRef;
  const prevAccountRef = useRef<string | null>(accountId);
  const activeScopeRef = useRef<string>(scopeKey);
  const openerConsumedRef = useRef<boolean>(false);
  const lastRecoveredIdRef = useRef<string | null>(null);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const { accountPreferences } = useUserPreferences();
  const enterToSend = accountPreferences.chat.enterToSend;

  useEffect(() => {
    if (prevAccountRef.current !== accountId) {
      prevAccountRef.current = accountId;
      draftsByScopeRef.current.clear();
    }
    activeScopeRef.current = scopeKey;
    setText(draftsByScopeRef.current.get(scopeKey) || '');
  }, [accountId, scopeKey, draftsByScopeRef]);

  useEffect(() => {
    if (!recoveredDraft || recoveredDraft.scopeKey !== scopeKey) return;
    if (lastRecoveredIdRef.current === recoveredDraft.id) return;
    lastRecoveredIdRef.current = recoveredDraft.id;
    setText((current) => {
      const next = current || recoveredDraft.text;
      if (next) draftsByScopeRef.current.set(scopeKey, next);
      return next;
    });
    onConsumeRecoveredDraft?.(recoveredDraft.id);
  }, [recoveredDraft, scopeKey, draftsByScopeRef, onConsumeRecoveredDraft]);

  useEffect(() => {
    if (openerConsumedRef.current || !sessionId) return;
    const url = new URL(window.location.href);
    const opener = url.searchParams.get('opener')?.trim().slice(0, 1000);
    if (!opener) return;
    openerConsumedRef.current = true;
    const targetScope = `${accountId || 'guest'}:${sessionId}`;
    setText((current) => {
      const next = current || opener;
      draftsByScopeRef.current.set(targetScope, next);
      return next;
    });
    // Remove the consumed draft from the URL without changing Next router state.
    url.searchParams.delete('opener');
    window.history.replaceState(window.history.state, '', url);
  }, [accountId, sessionId, draftsByScopeRef]);

  const updateDraftText = (nextValue: string) => {
    setText(nextValue);
    if (nextValue) {
      draftsByScopeRef.current.set(activeScopeRef.current, nextValue);
    } else {
      draftsByScopeRef.current.delete(activeScopeRef.current);
    }
  };

  // Auto-resize textarea height
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }, [text]);

  const handleSend = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      // If empty, trigger scene continuation
      if (disabled || isStreaming || sending) return;
      setSending(true);
      try {
        await onContinueScene();
      } finally {
        setSending(false);
      }
      return;
    }

    if (disabled || isStreaming || sending) return;
    const sendScopeKey = activeScopeRef.current;
    const sendAccountId = prevAccountRef.current;
    setSending(true);
    updateDraftText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    try {
      await onSendMessage(trimmed);
    } catch {
      if (prevAccountRef.current === sendAccountId) {
        draftsByScopeRef.current.set(sendScopeKey, trimmed);
        if (activeScopeRef.current === sendScopeKey) {
          setText(trimmed);
        }
      }
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (enterToSend ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSend();
    }
  };

  const isContinueMode = !text.trim();

  return (
    <div className="atlas-chat-composer shrink-0 border-t border-border-hairline bg-rail/85 backdrop-blur-xl px-3 pt-3 pb-3.5 md:px-4 md:pt-3.5 md:pb-4">
      <div className="atlas-chat-composer-inner mx-auto space-y-2">
        {/* Input Bar */}
        <div className="atlas-composer-pill relative flex items-end gap-2 rounded-2xl border border-border-subtle p-2">
          <textarea
            ref={textareaRef}
            aria-label="Message"
            rows={1}
            value={text}
            onChange={(e) => updateDraftText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || isStreaming}
            placeholder={
              isStreaming
                ? 'AI is generating narrative...'
                : enterToSend
                  ? 'Send a message or press Enter without text to continue scene...'
                  : 'Write your reply (Ctrl/Cmd + Enter to send)...'
            }
            className="w-full resize-none bg-transparent px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none max-h-40 overflow-y-auto"
          />

          <button
            type="button"
            onClick={handleSend}
            disabled={disabled || isStreaming || sending}
            className="atlas-composer-submit inline-flex h-9 min-w-[6.5rem] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border-hairline px-3 text-xs font-semibold disabled:opacity-40"
            data-mode={isContinueMode ? 'continue' : 'send'}
            title={isContinueMode ? 'Advance the scene without dialogue' : 'Send message'}
          >
            {sending || isStreaming ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : isContinueMode ? (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isContinueMode ? 'Continue' : 'Send'}</span>
          </button>
        </div>

        {/* Tips Footer */}
        <div className="flex items-center justify-between px-2 text-[10px] font-mono text-text-muted">
          <span>
            {enterToSend ? 'Shift + Enter for new line' : 'Ctrl/Cmd + Enter to send · Enter for new line'}
          </span>
          <span className="hidden sm:inline">Supports /update [field]: [value] command</span>
        </div>
      </div>
    </div>
  );
});
