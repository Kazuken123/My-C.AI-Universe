'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CosmosBackdrop } from '@/components/layout/cosmos-backdrop';
import { Sidebar } from '@/components/layout/sidebar';
import { SettingsModal } from '@/components/layout/settings-modal';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { MotionToggleButton } from '@/components/layout/motion-toggle-button';
import { useNavigationShortcuts } from '@/hooks/use-navigation-shortcuts';
import { useModalFocusTrap } from '@/hooks/use-modal-focus-trap';
import { cn } from '@/lib/utils';

export function ShellLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isStandaloneAuth =
    pathname?.startsWith('/auth') ||
    pathname?.startsWith('/reset-password') ||
    pathname?.startsWith('/profile-setup');
  return (
    <CosmosBackdrop active={isStandaloneAuth}>
      <ShellContent isStandaloneAuth={isStandaloneAuth}>{children}</ShellContent>
    </CosmosBackdrop>
  );
}

function ShellContent({ isStandaloneAuth, children }: { isStandaloneAuth: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const isStandaloneWorkspace = pathname?.startsWith('/response-lab');
  const isChatWorkspace = Boolean(pathname?.startsWith('/chat') && !pathname?.startsWith('/chats'));
  const isAdminWorkspace = Boolean(pathname?.startsWith('/admin'));

  const [isDesktop, setIsDesktop] = useState(true);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [profileVersion, setProfileVersion] = useState(0);

  const skipLinkRef = useRef<HTMLAnchorElement>(null);
  const mobileHeaderRef = useRef<HTMLElement>(null);
  const mainWorkspaceRef = useRef<HTMLElement>(null);
  const mobileBottomNavRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileSidebarCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);

  const isMobileModalActive = !isDesktop && isMobileOpen;

  useEffect(() => {
    let savedCollapsed = false;
    try { savedCollapsed = localStorage.getItem('cai_sidebar_collapsed') === 'true'; } catch {}
    setIsCollapsed(savedCollapsed);

    document.documentElement.setAttribute('data-theme', 'higgsfield');
    try { localStorage.removeItem('cai_skill_theme'); } catch {}

    const handlePointerMove = (e: PointerEvent) => {
      const target = (e.target as HTMLElement)?.closest?.('.double-bezel-shell') as HTMLElement | null;
      if (target) {
        const rect = target.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        target.style.setProperty('--mouse-x', `${x}px`);
        target.style.setProperty('--mouse-y', `${y}px`);
      }
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => { window.removeEventListener('pointermove', handlePointerMove); };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1025px)');
    const update = () => { setIsDesktop(media.matches); setIsMobileOpen(false); };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('mobile-drawer-locked', isMobileModalActive);
    return () => {
      document.body.classList.remove('mobile-drawer-locked');
    };
  }, [isMobileModalActive]);

  useModalFocusTrap({
    isActive: isMobileModalActive,
    containerRef: sidebarRef,
    initialFocusRef: mobileSidebarCloseRef,
    fallbackFocusRef: mobileMenuBtnRef,
    inertRefs: [skipLinkRef, mobileHeaderRef, mainWorkspaceRef, mobileBottomNavRef],
    onEscape: () => setIsMobileOpen(false),
  });

  const handleToggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('cai_sidebar_collapsed', String(next));
      return next;
    });
  };

  useNavigationShortcuts({
    onToggleSidebar: handleToggleCollapse,
  });

  // Dedicated full-screen layouts for authentication, setup, and response lab
  if (isStandaloneWorkspace) {
    return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
  }

  if (isStandaloneAuth) {
    return (
      <>
        <a href="#main-workspace" className="skip-link">Skip to workspace</a>
        <main
          id="main-workspace"
          tabIndex={-1}
          className="auth-workspace"
        >
          <MotionToggleButton variant="auth" />
          <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
        </main>
      </>
    );
  }

  return (
    <>
      <a ref={skipLinkRef} href="#main-workspace" className="skip-link">Skip to workspace</a>

      {/* Top Mobile App Bar */}
      <header ref={mobileHeaderRef} className="mobile-header" aria-label="Mobile Navigation Bar">
        <button
          ref={mobileMenuBtnRef}
          className="mobile-menu-btn"
          id="mobileMenuBtn"
          type="button"
          aria-label="Open Navigation Menu"
          aria-expanded={isMobileOpen}
          aria-controls="primary-navigation"
          onClick={() => setIsMobileOpen(true)}
        >
          <i className="ph-light ph-list" aria-hidden="true" />
        </button>
        <Link href="/" className="mobile-brand">
          <span className="brand-mark" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.svg" alt="C.AI Universe" className="brand-mark-img" width={22} height={22} />
          </span>
          <span className="brand-title">C.AI Universe</span>
        </Link>
        <div className="mobile-header-actions">
          <button
            type="button"
            className="icon-btn mobile-settings-btn"
            aria-label="Open Settings"
            title="Settings"
            onClick={() => setIsSettingsOpen(true)}
          >
            <i className="ph-light ph-gear" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Two-Column App Shell */}
      <div className="app-shell">
        <Sidebar
          isMobileOpen={isMobileOpen}
          isMobileModal={isMobileModalActive}
          sidebarRef={sidebarRef}
          closeButtonRef={mobileSidebarCloseRef}
          onMobileClose={() => setIsMobileOpen(false)}
          isCollapsed={isCollapsed && isDesktop}
          onToggleCollapse={isDesktop ? handleToggleCollapse : () => setIsMobileOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          profileVersion={profileVersion}
        />

        <main ref={mainWorkspaceRef} className="main-workspace" id="main-workspace" tabIndex={-1}>
          <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
          {!isChatWorkspace && !isAdminWorkspace && <MotionToggleButton variant="display" />}
        </main>
      </div>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSaved={() => setProfileVersion((v) => v + 1)}
      />

      {/* Mobile Sidebar Backdrop */}
      <div
        className={cn('sidebar-backdrop', isMobileOpen && 'active')}
        id="sidebarBackdrop"
        aria-hidden="true"
        onClick={() => setIsMobileOpen(false)}
      />

      {/* Mobile Bottom Navigation Dock */}
      <nav ref={mobileBottomNavRef} className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <Link href="/" className={cn('mobile-nav-tab', pathname === '/' && 'active')} aria-current={pathname === '/' ? 'page' : undefined} data-page="discover">
          <i className="ph-light ph-compass" aria-hidden="true" />
          <span>Discover</span>
        </Link>
        <Link href="/stories" className={cn('mobile-nav-tab', pathname.startsWith('/stories') && 'active')} aria-current={pathname.startsWith('/stories') ? 'page' : undefined} data-page="stories">
          <i className="ph-light ph-book-open-text" aria-hidden="true" />
          <span>Stories</span>
        </Link>
        <Link href="/create" className={cn('mobile-nav-tab', pathname.startsWith('/create') && 'active')} aria-current={pathname.startsWith('/create') ? 'page' : undefined} data-page="create">
          <i className="ph-light ph-sparkle" aria-hidden="true" />
          <span>Studio</span>
        </Link>
        <Link href="/chats" className={cn('mobile-nav-tab', pathname.startsWith('/chats') && 'active')} aria-current={pathname.startsWith('/chats') ? 'page' : undefined} data-page="chats">
          <i className="ph-light ph-chats-circle" aria-hidden="true" />
          <span>Chats</span>
        </Link>
        <Link href="/personas" className={cn('mobile-nav-tab', pathname.startsWith('/personas') && 'active')} aria-current={pathname.startsWith('/personas') ? 'page' : undefined} data-page="personas">
          <i className="ph-light ph-identification-card" aria-hidden="true" />
          <span>Personas</span>
        </Link>
        <button
          type="button"
          className="mobile-nav-tab"
          id="mobileNavMenuBtn"
          aria-label="Menu, open workspace"
          aria-expanded={isMobileOpen}
          aria-controls="primary-navigation"
          onClick={() => setIsMobileOpen((prev) => !prev)}
        >
          <i className="ph-light ph-squares-four" aria-hidden="true" />
          <span>Menu</span>
        </button>
      </nav>
    </>
  );
}

