'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sidebar } from '@/components/layout/sidebar';
import { SettingsModal } from '@/components/layout/settings-modal';
import { useNavigationShortcuts } from '@/hooks/use-navigation-shortcuts';
import { cn } from '@/lib/utils';

const mobileDestinations = [
  { page: 'discover', label: 'Discover', href: '/', icon: 'ph-compass' },
  { page: 'create', label: 'Studio', href: '/create', icon: 'ph-sparkle' },
  { page: 'chats', label: 'Chats', href: '/chats', icon: 'ph-chats-circle' },
  { page: 'personas', label: 'Personas', href: '/personas', icon: 'ph-identification-card' },
];

export function ShellLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activeDestination = mobileDestinations.findIndex(({ href }) => {
    if (href === '/create') return ['/create', '/characters/create', '/stories/create'].includes(pathname);
    if (href === '/') return ['/', '/characters', '/stories'].includes(pathname) ||
      (pathname.startsWith('/stories/') && pathname !== '/stories/create');
    return pathname === href;
  });
  const isStandaloneAuth =
    pathname?.startsWith('/auth') ||
    pathname?.startsWith('/reset-password') ||
    pathname?.startsWith('/profile-setup');
  const isStandaloneWorkspace = pathname?.startsWith('/response-lab');

  const [isDesktop, setIsDesktop] = useState(true);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [profileVersion, setProfileVersion] = useState(0);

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
    document.body.classList.toggle('mobile-drawer-locked', isMobileOpen);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileOpen(false);
    };
    window.addEventListener('keydown', escape);
    return () => {
      document.body.classList.remove('mobile-drawer-locked');
      window.removeEventListener('keydown', escape);
    };
  }, [isMobileOpen]);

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
      <div className="relative min-h-screen w-full flex items-center justify-center p-4 md:p-8 overflow-y-auto">
        {children}
      </div>
    );
  }

  return (
    <>
      <a href="#main-workspace" className="skip-link">Skip to workspace</a>

      {/* Top Mobile App Bar */}
      <header className="mobile-header" aria-label="Mobile Navigation Bar">
        <button
          className="mobile-menu-btn"
          id="mobileMenuBtn"
          type="button"
          aria-label="Open Navigation Menu"
          onClick={() => setIsMobileOpen(true)}
        >
          <i className="ph-light ph-list" />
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
            <i className="ph-light ph-gear" />
          </button>
        </div>
      </header>

      {/* Main Two-Column App Shell */}
      <div className="app-shell">
        <Sidebar
          isMobileOpen={isMobileOpen}
          onMobileClose={() => setIsMobileOpen(false)}
          isCollapsed={isCollapsed && isDesktop}
          onToggleCollapse={isDesktop ? handleToggleCollapse : () => setIsMobileOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          profileVersion={profileVersion}
        />

        <main className="main-workspace" id="main-workspace">
          {children}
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
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <span
          className="mobile-nav-indicator"
          aria-hidden="true"
          style={{ transform: `translateX(${Math.max(0, activeDestination) * 100}%)`, opacity: activeDestination < 0 ? 0 : 1 }}
        />
        {mobileDestinations.map(({ page, label, href, icon }, index) => (
          <Link
            key={page}
            href={href}
            className={cn('mobile-nav-tab', activeDestination === index && 'active')}
            aria-current={activeDestination === index ? 'page' : undefined}
            data-page={page}
          >
            <i className={cn('ph-light', icon)} aria-hidden="true" />
            <span>{label}</span>
          </Link>
        ))}
        <button
          type="button"
          className="mobile-nav-tab"
          id="mobileNavMenuBtn"
          aria-label="Open Workspace Menu"
          onClick={() => setIsMobileOpen((prev) => !prev)}
        >
          <i className="ph-light ph-squares-four" />
          <span>Menu</span>
        </button>
      </nav>
    </>
  );
}

