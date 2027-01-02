'use client';

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, X } from 'lucide-react';
import type { ChatMessage } from '@/types/chat';
import {
  captureFolioAnchor, findFolioRow, folioGeometry, folioScrollTarget, settleFolioReturn,
  isRealFolioMessageId, resolveFolioIntent, sameFolioGeometry, FOLIO_INTENT_MS,
  type FolioAnchor, type FolioIntent,
} from '@/lib/story-folio-slip';
import styles from './story-folio-slip.module.css';

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element &&
    Boolean(target.closest('button, a, input, textarea, select, [role="button"], [contenteditable]:not([contenteditable="false"])'));
}

export function useStoryFolioSlip(
  transcript: React.RefObject<HTMLDivElement>,
  sessionId: string | null,
  messages: readonly ChatMessage[],
  isStreaming: boolean,
  announce: (message: string, priority?: 'polite' | 'assertive') => void,
) {
  const [anchor, setAnchor] = useState<FolioAnchor | null>(null);
  const anchorRef = useRef<FolioAnchor | null>(null);
  const intent = useRef<(FolioIntent & { row: HTMLElement }) | null>(null);
  const touch = useRef<number | null>(null);
  const stopReturn = useRef<(() => void) | null>(null);
  const realIds = useMemo(() => new Set(messages.map((msg) => msg.id).filter(isRealFolioMessageId)), [messages]);

  // A new canonical payload or stream phase can alter geometry without a
  // reader gesture. Do not let a previously pending gesture authorize it.
  useLayoutEffect(() => {
    intent.current = null;
    touch.current = null;
    stopReturn.current?.();
    stopReturn.current = null;
    const saved = anchorRef.current;
    if (saved && (saved.sessionId !== sessionId || !realIds.has(saved.messageId))) {
      anchorRef.current = null;
      setAnchor(null);
    }
    return () => { stopReturn.current?.(); stopReturn.current = null; };
  }, [sessionId, messages, isStreaming, realIds]);

  const cancelIntent = useCallback(() => {
    intent.current = null;
    stopReturn.current?.();
    stopReturn.current = null;
  }, []);
  const beginUp = () => {
    const el = transcript.current;
    if (!el || !sessionId || anchorRef.current || el.scrollTop < 1) return;
    const current = folioGeometry(el);
    const now = performance.now();
    const pending = intent.current;
    if (pending && pending.anchor.sessionId === sessionId && now <= pending.deadline &&
        sameFolioGeometry(pending.origin, current)) {
      pending.deadline = now + FOLIO_INTENT_MS;
      return;
    }
    const next = captureFolioAnchor(el, sessionId, realIds, current);
    const row = next && findFolioRow(el, next.messageId);
    intent.current = next && row ? { anchor: next, origin: current, row, deadline: now + FOLIO_INTENT_MS } : null;
  };

  const onScroll = (el: HTMLDivElement) => {
    const pending = intent.current;
    if (!pending || anchorRef.current) return;
    const current = folioGeometry(el);
    const rowOffset = pending.row.parentElement === el
      ? pending.row.getBoundingClientRect().top - current.viewportTop : Number.NaN;
    const decision = resolveFolioIntent(pending, current, sessionId, performance.now(), rowOffset);
    if (decision !== 'pending') intent.current = null;
    if (decision === 'arm') {
      anchorRef.current = pending.anchor;
      setAnchor(pending.anchor);
    }
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!event.nativeEvent.isTrusted || event.ctrlKey || event.metaKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) || isInteractiveTarget(event.target)) {
      cancelIntent();
      return;
    }
    if (event.deltaY < 0) beginUp();
    else cancelIntent();
  };
  const onTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    cancelIntent();
    touch.current = event.nativeEvent.isTrusted && event.touches.length === 1 && !isInteractiveTarget(event.target)
      ? event.touches[0].clientY : null;
  };
  const onTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!event.nativeEvent.isTrusted || event.touches.length !== 1 || touch.current === null) {
      cancelIntent();
      touch.current = null;
      return;
    }
    const y = event.touches[0].clientY;
    const delta = y - touch.current;
    if (delta > 0) beginUp();
    else if (delta < 0) cancelIntent();
    touch.current = y;
  };
  const onTouchEnd = () => { touch.current = null; };
  const onTouchCancel = () => { touch.current = null; cancelIntent(); };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!event.nativeEvent.isTrusted || event.nativeEvent.isComposing || event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || isInteractiveTarget(event.target)) return;
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) beginUp();
    else if (['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)) cancelIntent();
  };

  const passageIndex = anchor && anchor.sessionId === sessionId && realIds.has(anchor.messageId)
    ? messages.findIndex((msg) => msg.id === anchor.messageId) : -1;
  const passage = passageIndex >= 0 ? passageIndex + 1 : null;
  const clear = () => {
    anchorRef.current = null;
    intent.current = null;
    setAnchor(null);
  };
  const dismiss = () => {
    transcript.current?.focus({ preventScroll: true });
    clear();
  };
  const returnToPassage = () => {
    const el = transcript.current;
    const saved = anchorRef.current;
    if (!el || !saved || !sessionId || saved.sessionId !== sessionId || !realIds.has(saved.messageId)) {
      dismiss();
      return;
    }
    const row = findFolioRow(el, saved.messageId);
    const target = row && folioScrollTarget(saved, folioGeometry(el), row.getBoundingClientRect());
    if (!row || target === null) {
      dismiss();
      announce('The marked passage is no longer available.', 'polite');
      return;
    }
    clear();
    // Deliberate instant return in all motion modes. Never scroll the page,
    // animate through the transcript or target the newest message.
    stopReturn.current?.();
    row.focus({ preventScroll: true });
    el.scrollTo({ top: target, behavior: 'instant' });
    stopReturn.current = settleFolioReturn(el, row, saved, () => transcript.current === el && findFolioRow(el, saved.messageId) === row);
    announce(passage === null ? 'Returned to your marked passage.' : `Returned to passage ${passage}.`, 'polite');
  };

  return { passage, count: realIds.size, dismiss, returnToPassage, cancelIntent, onScroll, onWheel,
    onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, onKeyDown, transcriptClassName: styles.transcript };
}

export function StoryFolioSlip({ passage, count, onReturn, onDismiss }: {
  passage: number | null;
  count: number;
  onReturn: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className={styles.seam} aria-label="Story reading place" role="group">
      {passage === null ? (
        <span className={styles.count}>{count === 1 ? '1 passage' : `${count} passages`}</span>
      ) : (
        <div className={styles.clip}>
          <button type="button" className={styles.returnButton} onClick={onReturn}>
            <Bookmark aria-hidden="true" size={15} strokeWidth={1.8} />
            <span>Return <span aria-hidden="true">·</span> Passage {passage}</span>
          </button>
          <button type="button" className={styles.dismiss} onClick={onDismiss} aria-label="Dismiss marked passage">
            <X size={17} aria-hidden="true" strokeWidth={1.8} />
          </button>
        </div>
      )}
    </div>
  );
}
