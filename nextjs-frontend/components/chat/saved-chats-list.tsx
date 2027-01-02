'use client';

import { useId, useRef, useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { Trash2, ArrowRight, ChevronDown } from 'lucide-react';
import type { ChatSessionSummary } from '@/types/chat';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { resolveAvatarUrl, applyAvatarFallback } from '@/lib/character-utils';
import { characterChatHref, storyChatHref } from '@/lib/routes';
import { getSessionScopeKey, formatRelativeTime, removeSessionById, deduplicateSessionsByCharacter, clearActiveSessionForCharacter, clearActiveSessionForStory } from '@/lib/chat-utils';
import { SavedChatsSkeleton } from './saved-chats-skeleton';

export function SavedChatsList() {
  const { user, loading: authLoading } = useAuth();
  if (authLoading) return <SavedChatsSkeleton />;
  if (!user) return (
    <div className="atlas-chat-state">
      <h2>Sign in to see your saved chats</h2>
      <Link href="/auth?return=%2Fchats" className="btn-secondary">Sign in</Link>
    </div>
  );
  // Account changes unmount the old requests, deletion state and disclosures together.
  return <AccountChats key={user.id} />;
}

function AccountChats() {
  const [rawSessions, setRawSessions] = useState<ChatSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleteInFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [pendingFocus, setPendingFocus] = useState<{ scopeKey: string; index: number } | null>(null);
  const resumeLinksRef = useRef(new Map<string, HTMLAnchorElement>());
  const emptyHeadingRef = useRef<HTMLHeadingElement | null>(null);

  // EBAP-01: one card per character; promote older threads automatically when the
  // current one is deleted, without an extra refetch.
  const sessions = useMemo(() => deduplicateSessionsByCharacter(rawSessions), [rawSessions]);

  const storylines = useMemo(() => {
    const groups = new Map<string, ChatSessionSummary[]>();
    for (const session of rawSessions) {
      const key = getSessionScopeKey(session);
      if (!key) continue;
      const group = groups.get(key);
      if (group) group.push(session);
      else groups.set(key, [session]);
    }
    return groups;
  }, [rawSessions]);

  const fetchAllSessions = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      setRawSessions(await api.getChatSessions());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Strict Mode replays mount effects. Share one initial load for this account.
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    fetchAllSessions();
  }, [fetchAllSessions]);

  useEffect(() => {
    if (!pendingFocus) return;
    setPendingFocus(null);
    const sameCard = resumeLinksRef.current.get(pendingFocus.scopeKey);
    if (sameCard) {
      sameCard.focus();
      return;
    }
    if (sessions.length > 0) {
      const nextSession = sessions[Math.min(pendingFocus.index, sessions.length - 1)];
      const nextLink = nextSession ? resumeLinksRef.current.get(nextSession.scopeKey) : null;
      if (nextLink) {
        nextLink.focus();
        return;
      }
    }
    emptyHeadingRef.current?.focus();
  }, [pendingFocus, sessions]);

  const handleDeleteSession = async (sessionId: string) => {
    if (deleteInFlight.current) return;
    const deletedIndex = sessions.findIndex(s => s.id === sessionId);
    if (deletedIndex < 0) return;
    const target = sessions[deletedIndex];
    const deletedScopeKey = target.scopeKey;
    const group = storylines.get(deletedScopeKey) || [];
    const siblings = group.filter(thread => thread.id !== sessionId);
    const title = target.title || `Storyline ${group.findIndex(thread => thread.id === sessionId) + 1}`;
    const scopeName = isStorySession(target) ? target.storyTitle : target.characterName;
    const context = scopeName && scopeName !== title ? ` in ${scopeName}` : '';
    const preservation = siblings.length > 0 ? ' Your other storylines will remain.' : '';
    if (!confirm(`Permanently delete “${title}”${context}? This cannot be undone.${preservation}`)) return;
    deleteInFlight.current = true;
    setDeleteError(previous => previous === sessionId ? previous : null);
    setDeletingId(sessionId);
    try {
      await api.deleteChatSession(sessionId);
      // A completed request from an old account must not clear the new account's local session preference.
      if (!mounted.current) return;
      if (target.mode === 'story' || target.storyId) clearActiveSessionForStory(target.storyId, sessionId);
      else clearActiveSessionForCharacter(target.characterId, sessionId);
      setDeleteError(null);
      setRawSessions(prev => removeSessionById(prev, sessionId));
      if (deletedScopeKey) setPendingFocus({ scopeKey: deletedScopeKey, index: deletedIndex });
    } catch {
      if (mounted.current) setDeleteError(sessionId);
    } finally {
      deleteInFlight.current = false;
      if (mounted.current) setDeletingId(null);
    }
  };

  if (loading) return <SavedChatsSkeleton />;

  if (error) return (
    <div className="atlas-chat-state" role="alert">
      <h2>Saved chats are unavailable</h2>
      <p>Check your connection and try again.</p>
      <button type="button" className="btn-secondary" onClick={fetchAllSessions}>Try again</button>
    </div>
  );

  if (!sessions.length) return (
    <div className="atlas-chat-state">
      <h2 ref={emptyHeadingRef} tabIndex={-1}>No saved chats yet</h2>
      <p>Start a character or story conversation to find it here.</p>
      <Link href="/" className="btn-secondary">Browse characters</Link>{' '}
      <Link href="/stories" className="btn-secondary">Browse stories</Link>
    </div>
  );

  return (
    <div className="atlas-saved-list">
      {sessions.map((session) => {
        const isStory = isStorySession(session);
        const preview = (session.lastMessage || 'Scene opened.').replace(/\*/g, '');

        const href = sessionHref(session);
        const title = isStory
          ? session.storyTitle || session.title || 'Story World'
          : session.characterName || session.title || 'Character';
        const deletionFailed = deleteError === session.id;
        const deletionPending = deletingId === session.id;
        const avatar = isStory ? session.storyCoverImage || session.characterAvatar : session.characterAvatar;
        return (
          <article key={session.scopeKey} className="atlas-saved-entry" data-session-mode={isStory ? 'story' : 'character'}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="atlas-saved-avatar"
              src={resolveAvatarUrl(avatar, title, isStory ? 'story' : 'character')}
              alt=""
              onError={(e) => applyAvatarFallback(e.currentTarget, title, isStory ? 'story' : 'character')}
            />
            <div className="atlas-saved-text">
              <h2><Link href={href}>{title}</Link></h2>
              <p className="atlas-saved-meta">
                {isStory && (
                  <span className="story-origin-badge" data-origin={session.storyOriginType || 'story'}>
                    {session.storyOriginType === 'wiki' ? 'Wiki Universe' : session.storyOriginType === 'original' ? 'Original' : 'Story'}
                  </span>
                )}
                <span>{session.messageCount ?? 0} messages · {formatRelativeTime(session.updatedAt)}</span>
              </p>
              <p className="atlas-saved-preview">{preview}</p>
            </div>
            <div className="atlas-saved-actions">
              <Link
                href={href}
                className="btn-secondary btn-sm"
                ref={(el) => {
                  if (el) resumeLinksRef.current.set(session.scopeKey, el);
                  else resumeLinksRef.current.delete(session.scopeKey);
                }}
              >
                Resume <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <button type="button" className="icon-btn" onClick={() => handleDeleteSession(session.id)}
                aria-label={`Delete chat: ${session.title || title}`}
                aria-disabled={deletingId !== null} disabled={deletingId !== null && !deletionPending}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </div>
            {(deletionPending || deletionFailed) && (
              <div className="col-span-full">
                {deletionPending ? (
                  <p role="status">Deleting this storyline…</p>
                ) : (
                  <p role="alert">Could not delete this storyline. Try again.</p>
                )}
                {deletionFailed && (
                  <button type="button" className="btn-secondary btn-sm" aria-disabled={deletingId !== null}
                    onClick={() => handleDeleteSession(session.id)}>Retry delete</button>
                )}
              </div>
            )}
            {session.threadCount > 1 && (
              <SavedStorylines name={title} current={session.id} threads={storylines.get(session.scopeKey)!} />
            )}
          </article>
        );
      })}
    </div>
  );
}

function isStorySession(session: ChatSessionSummary) {
  return session.mode === 'story' || (!session.characterId && Boolean(session.storyId));
}

function sessionHref(session: ChatSessionSummary) {
  return isStorySession(session)
    ? storyChatHref(session.storyId || '', session.id)
    : characterChatHref(session.characterId, session.id);
}

function SavedStorylines({ name, current, threads }: {
  name: string;
  current: string;
  threads: ChatSessionSummary[];
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="saved-storylines">
      <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
        {threads.length} storylines<span className="sr-only"> for {name}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <ul id={id} hidden={!expanded}>
        {expanded && threads.map((thread, index) => (
          <li key={thread.id}>
            <Link href={sessionHref(thread)} prefetch={false} data-current={thread.id === current}>
              <span className="storyline-title">{thread.title || `Storyline ${index + 1}`}</span>
              <span className="storyline-time">{thread.id === current ? 'Current' : formatRelativeTime(thread.updatedAt)}</span>
              <span className="storyline-excerpt">{thread.lastMessage?.replace(/\*/g, '') || 'Scene opened.'}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
