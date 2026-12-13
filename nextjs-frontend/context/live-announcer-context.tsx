'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type AnnouncementPoliteness = 'polite' | 'assertive';

export interface LiveAnnouncerContextValue {
  announce: (message: string, politeness?: AnnouncementPoliteness) => void;
  clear: (politeness?: AnnouncementPoliteness) => void;
}

const DEFAULT_CONTEXT: LiveAnnouncerContextValue = {
  announce: () => {},
  clear: () => {},
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(DEFAULT_CONTEXT);

interface ScheduledAnnouncement {
  type: 'raf' | 'timeout';
  id: number;
}

function scheduleNextFrame(callback: () => void): ScheduledAnnouncement {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return {
      type: 'raf',
      id: window.requestAnimationFrame(callback),
    };
  }
  return {
    type: 'timeout',
    id: globalThis.setTimeout(callback, 0) as unknown as number,
  };
}

function cancelScheduledFrame(scheduled: ScheduledAnnouncement | null) {
  if (!scheduled) return;
  if (scheduled.type === 'raf' && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(scheduled.id);
  } else {
    globalThis.clearTimeout(scheduled.id);
  }
}

export function LiveAnnouncerProvider({ children }: { children: React.ReactNode }) {
  const [politeMessage, setPoliteMessage] = useState('');
  const [assertiveMessage, setAssertiveMessage] = useState('');

  const politeFrameRef = useRef<ScheduledAnnouncement | null>(null);
  const assertiveFrameRef = useRef<ScheduledAnnouncement | null>(null);

  const clear = useCallback((politeness?: AnnouncementPoliteness) => {
    if (!politeness || politeness === 'polite') {
      cancelScheduledFrame(politeFrameRef.current);
      politeFrameRef.current = null;
      setPoliteMessage('');
    }
    if (!politeness || politeness === 'assertive') {
      cancelScheduledFrame(assertiveFrameRef.current);
      assertiveFrameRef.current = null;
      setAssertiveMessage('');
    }
  }, []);

  const announce = useCallback((message: string, politeness: AnnouncementPoliteness = 'polite') => {
    const normalized = message.trim();
    if (!normalized) return;

    if (politeness === 'assertive') {
      cancelScheduledFrame(assertiveFrameRef.current);
      setAssertiveMessage('');
      assertiveFrameRef.current = scheduleNextFrame(() => {
        assertiveFrameRef.current = null;
        setAssertiveMessage(normalized);
      });
      return;
    }

    cancelScheduledFrame(politeFrameRef.current);
    setPoliteMessage('');
    politeFrameRef.current = scheduleNextFrame(() => {
      politeFrameRef.current = null;
      setPoliteMessage(normalized);
    });
  }, []);

  useEffect(() => {
    return () => {
      cancelScheduledFrame(politeFrameRef.current);
      cancelScheduledFrame(assertiveFrameRef.current);
    };
  }, []);

  const value = useMemo<LiveAnnouncerContextValue>(
    () => ({ announce, clear }),
    [announce, clear]
  );

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div
        data-live-announcer="polite"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {politeMessage}
      </div>
      <div
        data-live-announcer="assertive"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}
