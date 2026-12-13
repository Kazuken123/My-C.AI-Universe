'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { DynamicIsland } from './dynamic-island';
import { MotionToggleButton } from './motion-toggle-button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/auth-context';
import { api } from '@/lib/api';
import { resolveAvatarUrl } from '@/lib/character-utils';
import { characterChatHref, storyChatHref } from '@/lib/routes';
import { deduplicateSessionsByCharacter, DedupedChatSession } from '@/lib/chat-utils';
import { recordDiscoverTransition } from '@/lib/discover-transition';

const SAFE_AVATAR_URL_RE = /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i;

interface SidebarProps {
  isMobileOpen: boolean;
  isMobileModal?: boolean;
  sidebarRef?: React.RefObject<HTMLElement>;
  closeButtonRef?: React.RefObject<HTMLButtonElement>;
  onMobileClose: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onOpenSettings?: () => void;
  profileVersion?: number;
}

export function Sidebar({
  isMobileOpen,
  isMobileModal = false,
  sidebarRef,
  closeButtonRef,
  onMobileClose,
  isCollapsed,
  onToggleCollapse,
  onOpenSettings,
  profileVersion = 0,
}: SidebarProps) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [sessions, setSessions] = useState<DedupedChatSession[]>([]);
  const [storylineFilter, setStorylineFilter] = useState('');
  const [activePersona, setActivePersona] = useState<{ name: string; avatar: string }>({
    name: 'Traveler',
    avatar: 'TR',
  });

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      setSessions([]);
      setActivePersona({ name: 'Traveler', avatar: 'TR' });
      return;
    }
    let isCancelled = false;

    const loadSessions = () => {
      api.getChatSessions()
        .then((data) => {
          if (!isCancelled && Array.isArray(data)) {
            setSessions(deduplicateSessionsByCharacter(data));
          }
        })
        .catch(() => {
          if (!isCancelled) setSessions([]);
        });
    };

    const loadPersonas = () => {
      api.getPersonas()
        .then((data) => {
          if (!isCancelled && Array.isArray(data) && data.length > 0) {
            const def = data.find((p) => p.isDefault) || data[0];
            setActivePersona({
              name: def.name || 'Traveler',
              avatar: def.avatar || 'TR',
            });
          }
        })
        .catch(() => {});
    };

    loadSessions();
    loadPersonas();

    const unsubscribe = typeof api.onCacheInvalidate === 'function'
      ? api.onCacheInvalidate((resource) => {
          if (isCancelled) return;
          if (resource === 'chats') {
            loadSessions();
          } else if (resource === 'personas') {
            loadPersonas();
          }
        })
      : () => {};

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [userId, profileVersion]);

  const trimmedFilter = storylineFilter.trim().toLowerCase();
  const filteredSessions = trimmedFilter
    ? sessions.filter((s) => {
        const isStory = s.mode === 'story' || (!s.characterId && Boolean(s.storyId));
        const title = isStory ? (s.storyTitle || s.title || '') : (s.characterName || '');
        const preview = s.lastMessage || '';
        return title.toLowerCase().includes(trimmedFilter) || preview.toLowerCase().includes(trimmedFilter);
      })
    : sessions;

  return (
    <>
    <aside
      ref={sidebarRef}
      className={cn('sidebar', isCollapsed && 'collapsed', isMobileOpen && 'mobile-open')}
      role={isMobileModal ? 'dialog' : undefined}
      aria-modal={isMobileModal ? 'true' : undefined}
      tabIndex={isMobileModal ? -1 : undefined}
      aria-label="Primary Navigation"
      id="primary-navigation"
    >
      {/* 1. Header: Brand Logo & Collapse Controls */}
      <div className="sidebar-header">
        <div className="sidebar-header-top">
          <Link href="/" className="brand-logo" id="brand-home-link" onClick={onMobileClose}>
            <span className="brand-mark" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/favicon.svg" alt="C.AI Universe" className="brand-mark-img" width={24} height={24} />
            </span>
            <div className="brand-text-wrap">
              <span className="brand-title">C.AI Universe</span>
              <span className="brand-version">ORBIT STUDIO</span>
            </div>
          </Link>
          <div className="sidebar-header-actions">
            <button
              className="icon-btn sidebar-collapse-btn"
              id="sidebarCollapseBtn"
              type="button"
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!isCollapsed}
              aria-controls="primary-navigation"
              title={isCollapsed ? 'Expand Sidebar ([)' : 'Collapse Sidebar ([)'}
              onClick={onToggleCollapse}
            >
              <i className="ph-light ph-sidebar-simple" aria-hidden="true" />
            </button>
            <button
              ref={closeButtonRef}
              className="icon-btn mobile-sidebar-close"
              id="mobileSidebarClose"
              type="button"
              aria-label="Close Navigation Menu"
              onClick={onMobileClose}
            >
              <i className="ph-light ph-x" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="sidebar-header-sub">
          <span className="engine-telemetry" id="ai-status-badge" title="AI Engine Status: Gemini 3.5 Lite">
            <span className="status-dot" />
            <span className="status-label">Gemini 3.5 lite</span>
          </span>
        </div>
      </div>

      {/* 2. Primary CTA: New Character */}
      <div className="sidebar-cta-wrap">
        <Link href="/create" onClick={onMobileClose} className="btn-island btn-island-full" aria-label="New Character">
          <span>New Character</span>
          <span className="btn-island-icon" aria-hidden="true">
            <i className="ph-light ph-arrow-up-right" aria-hidden="true" />
          </span>
        </Link>
      </div>

      {/* 3. Navigation Rail */}
      <nav className="sidebar-nav" aria-label="Workspace Views">
        <Link
          href="/"
          onClick={() => {
            if (pathname.startsWith('/stories')) {
              recordDiscoverTransition('stories', 'characters');
            }
            onMobileClose();
          }}
          className={cn('nav-item', pathname === '/' && 'active')}
          title="Discover"
          aria-label="Discover"
          aria-current={pathname === '/' ? 'page' : undefined}
          data-page="discover"
        >
          <i className="ph-light ph-compass" aria-hidden="true" />
          <span>Discover</span>
          <kbd className="nav-kbd" aria-hidden="true">1</kbd>
        </Link>
        <Link
          href="/stories"
          onClick={() => {
            if (pathname === '/' || pathname.startsWith('/characters')) {
              recordDiscoverTransition('characters', 'stories');
            }
            onMobileClose();
          }}
          className={cn('nav-item', pathname.startsWith('/stories') && 'active')}
          title="Stories"
          aria-label="Stories"
          aria-current={pathname.startsWith('/stories') ? 'page' : undefined}
          data-page="stories"
        >
          <i className="ph-light ph-book-open-text" aria-hidden="true" />
          <span>Stories</span>
        </Link>
        <Link
          href="/create"
          onClick={onMobileClose}
          className={cn('nav-item', pathname.startsWith('/create') && 'active')}
          title="Studio"
          aria-label="Studio"
          aria-current={pathname.startsWith('/create') ? 'page' : undefined}
          data-page="create"
        >
          <i className="ph-light ph-sparkle" aria-hidden="true" />
          <span>Studio</span>
          <kbd className="nav-kbd" aria-hidden="true">2</kbd>
        </Link>
        <Link
          href="/chats"
          onClick={onMobileClose}
          className={cn('nav-item', pathname.startsWith('/chats') && 'active')}
          title="Chats"
          aria-label="Chats"
          aria-current={pathname.startsWith('/chats') ? 'page' : undefined}
          data-page="chats"
        >
          <i className="ph-light ph-chats-circle" aria-hidden="true" />
          <span>Chats</span>
          <kbd className="nav-kbd" aria-hidden="true">3</kbd>
        </Link>
        <Link
          href="/personas"
          onClick={onMobileClose}
          className={cn('nav-item', pathname.startsWith('/personas') && 'active')}
          title="Personas"
          aria-label="Personas"
          aria-current={pathname.startsWith('/personas') ? 'page' : undefined}
          data-page="personas"
        >
          <i className="ph-light ph-identification-card" aria-hidden="true" />
          <span>Personas</span>
          <kbd className="nav-kbd" aria-hidden="true">4</kbd>
        </Link>
        {user?.role === 'admin' && (
          <Link
            href="/admin"
            onClick={onMobileClose}
            className={cn('nav-item nav-item-admin', pathname.startsWith('/admin') && 'active')}
            title="Admin SOC"
            aria-label="Admin SOC"
            aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
            data-page="admin"
          >
            <i className="ph-light ph-shield-check" aria-hidden="true" />
            <span>Admin SOC</span>
          </Link>
        )}
      </nav>

      <div className="sidebar-divider" />

      {/* 4. Active Storylines Section */}
      <div className="sidebar-section-header">
        <span>Active Storylines</span>
        <span className="sidebar-section-meta">
          <span className="mono-counter" id="sidebar-session-count">
            {sessions.length}
          </span>
          <Link href="/chats" onClick={onMobileClose} className="sidebar-section-all-link" title="View all saved chats">
            All ↗
          </Link>
        </span>
      </div>

      {user && sessions.length > 0 && (
        <div className="sidebar-storylines-search" id="sidebar-storylines-search">
          <i className="ph-light ph-magnifying-glass sidebar-storylines-search-icon" aria-hidden="true" />
          <input
            type="search"
            id="sidebar-storylines-filter"
            className="sidebar-storylines-filter-input"
            placeholder="Find storyline..."
            aria-label="Filter active storylines"
            value={storylineFilter}
            onChange={(e) => setStorylineFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && storylineFilter) {
                e.stopPropagation();
                setStorylineFilter('');
              }
            }}
          />
          {storylineFilter && (
            <button
              type="button"
              className="sidebar-storylines-filter-clear"
              aria-label="Clear filter"
              onClick={() => setStorylineFilter('')}
            >
              <i className="ph-light ph-x" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="recent-chats-list" id="sidebar-recent-chats">
        {!user ? (
          <div
            className="sidebar-empty-threads"
            style={{
              padding: '14px 12px',
              fontSize: '0.78rem',
              color: 'var(--text-muted)',
              lineHeight: 1.4,
              border: '1px dashed var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              margin: '6px 0',
            }}
          >
            Sign in to access your chat history.
          </div>
        ) : sessions.length === 0 ? (
          <div
            className="sidebar-empty-threads"
            style={{
              padding: '14px 12px',
              fontSize: '0.78rem',
              color: 'var(--text-muted)',
              lineHeight: 1.4,
              border: '1px dashed var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              margin: '6px 0',
            }}
          >
            No active storylines yet.
            <br />
            Select any character to begin!
          </div>
        ) : filteredSessions.length === 0 ? (
          <div
            className="sidebar-empty-threads"
            style={{
              padding: '12px 10px',
              fontSize: '0.76rem',
              color: 'var(--text-muted)',
              lineHeight: 1.4,
              border: '1px dashed var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              margin: '4px 0',
            }}
          >
            No storylines match &ldquo;{storylineFilter.trim()}&rdquo;.
          </div>
        ) : (
          filteredSessions.map((s) => {
            const isStory = s.mode === 'story' || (!s.characterId && Boolean(s.storyId));
            const title = isStory ? (s.storyTitle || s.title || 'Story World') : (s.characterName || 'Character');
            const avatar = isStory
              ? resolveAvatarUrl(s.storyCoverImage || s.characterAvatar, title)
              : resolveAvatarUrl(s.characterAvatar, s.characterName);
            const href = isStory
              ? storyChatHref(s.storyId || '', s.id)
              : characterChatHref(s.characterId, s.id);
            const isCurrentChat = isStory
              ? pathname.startsWith(`/chat/story/${s.storyId}`)
              : pathname.startsWith(`/chat/${s.characterId}`);
            return (
              <Link
                key={s.scopeKey || (isStory ? `story:${s.storyId}` : s.characterId) || s.id}
                href={href}
                onClick={onMobileClose}
                className={cn('recent-chat-item', isCurrentChat && 'active')}
                aria-current={isCurrentChat ? 'page' : undefined}
              >
                <span className="recent-chat-avatar-wrap">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="recent-chat-avatar"
                    src={avatar}
                    alt={title}
                    onError={(e) => {
                      (e.target as HTMLImageElement).src =
                        `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(title)}`;
                    }}
                  />
                </span>
                <div className="recent-chat-meta">
                  <div className="recent-chat-name">{title}</div>
                  <div className="recent-chat-preview">
                    {(s.lastMessage || 'Scene active...').replace(/\*/g, '').slice(0, 42)}
                  </div>
                </div>
              </Link>
            );
          })
        )}
      </div>

      {/* 5. Footer Area: Unified Account & Identity Card + Settings */}
      <div className="sidebar-footer">
        <div className="sidebar-account-box" id="sidebar-account-section">
          {user ? (
            <div className="auth-user-view" id="authUserView">
              <div className="sidebar-unified-card">
                <Link
                  href="/profile"
                  onClick={onMobileClose}
                  className="sidebar-unified-switcher"
                  id="sidebar-persona-pill"
                  title="Edit Profile & Active Identity"
                >
                  <div className="unified-avatar-anchor">
                    <span className="auth-user-avatar-tag" id="authUserAvatar">
                      {user.avatar && SAFE_AVATAR_URL_RE.test(user.avatar) ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={user.avatar}
                          alt={user.displayName || user.username}
                        />
                      ) : (
                        (user.avatar || user.displayName?.[0] || user.username?.[0] || 'U').slice(0, 2)
                      )}
                    </span>
                    <span
                      className="persona-badge-sub"
                      id="sidebar-persona-emoji"
                      title={`Active Identity: ${activePersona.name || 'Traveler'}`}
                    >
                      {SAFE_AVATAR_URL_RE.test(activePersona.avatar) ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={activePersona.avatar} alt="" />
                      ) : (
                        (activePersona.avatar || activePersona.name.slice(0, 2)).slice(0, 2)
                      )}
                    </span>
                  </div>
                  <div className="unified-user-meta">
                    <div className="auth-user-name" id="authUserName">
                      {user.displayName || user.username}
                    </div>
                    <div className="unified-persona-row">
                      <span className="persona-status-pip" aria-hidden="true" />
                      <span className="persona-name" id="sidebar-persona-name">
                        {activePersona.name || 'Traveler'}
                      </span>
                    </div>
                    <span className="sr-only" id="authUserHandle">
                      @{user.username}
                    </span>
                  </div>
                  <i className="ph-light ph-caret-up-down persona-caret" aria-hidden="true" />
                </Link>
                <button
                  className="icon-btn auth-signout-btn"
                  id="authSignOutBtn"
                  type="button"
                  title="Sign Out"
                  aria-label="Sign out"
                  onClick={() => logout()}
                >
                  <i className="ph-light ph-sign-out" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <div className="auth-guest-view" id="authGuestView">
              <Link
                href="/auth"
                onClick={onMobileClose}
                className="btn-island btn-island-full auth-launch-btn"
                aria-label="Sign In / Register"
              >
                <span>Sign In / Register</span>
                <span className="btn-island-icon" aria-hidden="true">
                  <i className="ph-light ph-user-circle" aria-hidden="true" />
                </span>
              </Link>
            </div>
          )}
        </div>

        <div className="sidebar-footer-controls">
          <button
            type="button"
            className="sidebar-settings-link"
            title="Account & Identity Settings"
            aria-label="Settings"
            onClick={() => {
              onMobileClose();
              onOpenSettings?.();
            }}
          >
            <i className="ph-light ph-gear" aria-hidden="true" />
            <span>Settings</span>
          </button>
          <MotionToggleButton variant="sidebar" />
        </div>
      </div>
    </aside>
    {pathname === '/' && <div className="island-dock"><DynamicIsland /></div>}
    </>
  );
}
