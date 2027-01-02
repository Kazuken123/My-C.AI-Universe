'use client';

import React, { Suspense, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { CosmosBackdrop } from '@/components/layout/cosmos-backdrop';
import { Sidebar } from '@/components/layout/sidebar';
import { SettingsModal } from '@/components/layout/settings-modal';
import { MotionToggleButton } from '@/components/layout/motion-toggle-button';
import { useNavigationShortcuts } from '@/hooks/use-navigation-shortcuts';
import { useModalFocusTrap } from '@/hooks/use-modal-focus-trap';
import { cn } from '@/lib/utils';
import { recordDiscoverTransition } from '@/lib/discover-transition';
import { normalizeWorkspacePath, resolveWorkspaceRoute, workspaceAriaCurrent, type WorkspaceRoute } from '@/lib/routes';

interface WorkspaceRouteParams {
  pathname: string;
  id: string | null;
}

function WorkspaceRouteParamSync({ pathname, onSync }: { pathname: string; onSync: (next: WorkspaceRouteParams) => void }) {
  const params = useSearchParams();
  const id = (params.get('id') || '').trim() || null;
  useEffect(() => { onSync({ pathname, id }); }, [pathname, id, onSync]);
  return null;
}

export function ShellLayout({ children }: { children: React.ReactNode }) {
  const pathname = normalizeWorkspacePath(usePathname());
  const [routeParams, setRouteParams] = useState<WorkspaceRouteParams | null>(null);
  const route = resolveWorkspaceRoute(pathname, routeParams?.pathname === pathname ? routeParams.id : null);
  const isStandaloneAuth = route.role === 'auth';
  useEffect(() => {
    if (pathname !== '/stories') setRouteParams(null);
  }, [pathname]);
  return (
    <CosmosBackdrop active={isStandaloneAuth}>
      {pathname === '/stories' && (
        <Suspense fallback={null}>
          <WorkspaceRouteParamSync pathname={pathname} onSync={setRouteParams} />
        </Suspense>
      )}
      <ShellContent route={route}>{children}</ShellContent>
    </CosmosBackdrop>
  );
}

function ShellContent({ route, children }: { route: WorkspaceRoute; children: React.ReactNode }) {
  const isStandaloneAuth = route.role === 'auth';
  const isStandaloneWorkspace = route.role === 'standalone';
  const isChatWorkspace = route.role === 'reader';
  const isAdminWorkspace = route.role === 'operations';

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
    if (isChatWorkspace) setIsMobileOpen(false);
  }, [isChatWorkspace]);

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
    return <>{children}</>;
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
          {children}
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
      <div className="app-shell" data-workspace-role={route.role}>
        <Sidebar
          route={route}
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

        <main ref={mainWorkspaceRef} className="main-workspace" data-workspace-role={route.role} id="main-workspace" tabIndex={-1}>
          {isChatWorkspace && (
            <Link href={route.readerMode === 'story' ? '/stories' : '/'} className="reader-fallback-return">
              <i className="ph-light ph-caret-left" aria-hidden="true" />
              {route.readerMode === 'story' ? 'Back to Stories' : 'Back to Discover'}
            </Link>
          )}
          {children}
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
        <Link href="/" onClick={() => { if (route.discoverMode === 'stories') recordDiscoverTransition('stories', 'characters'); }} className={cn('mobile-nav-tab', route.section === 'discover' && 'active')} aria-current={workspaceAriaCurrent(route, 'discover')} data-page="discover">
          <i className="ph-light ph-compass" aria-hidden="true" />
          <span>Discover</span>
        </Link>
        <Link href="/stories" onClick={() => { if (route.discoverMode === 'characters') recordDiscoverTransition('characters', 'stories'); }} className={cn('mobile-nav-tab', route.section === 'stories' && 'active')} aria-current={workspaceAriaCurrent(route, 'stories')} data-page="stories">
          <i className="ph-light ph-book-open-text" aria-hidden="true" />
          <span>Stories</span>
        </Link>
        <Link href="/create" className={cn('mobile-nav-tab', route.section === 'create' && 'active')} aria-current={workspaceAriaCurrent(route, 'create')} data-page="create">
          <i className="ph-light ph-sparkle" aria-hidden="true" />
          <span>Studio</span>
        </Link>
        <Link href="/chats" className={cn('mobile-nav-tab', route.section === 'chats' && 'active')} aria-current={workspaceAriaCurrent(route, 'chats')} data-page="chats">
          <i className="ph-light ph-chats-circle" aria-hidden="true" />
          <span>Chats</span>
        </Link>
        <Link href="/personas" className={cn('mobile-nav-tab', route.section === 'personas' && 'active')} aria-current={workspaceAriaCurrent(route, 'personas')} data-page="personas">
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

