'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Compass, BookOpen, Sparkles, MessagesSquare, Contact2, LayoutGrid } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MobileNavProps {
  onOpenMenu: () => void;
}

export function MobileNav({ onOpenMenu }: MobileNavProps) {
  const pathname = usePathname();

  const tabs = [
    { label: 'Discover', href: '/', icon: Compass },
    { label: 'Stories', href: '/stories', icon: BookOpen },
    { label: 'Studio', href: '/create', icon: Sparkles },
    { label: 'Chats', href: '/chats', icon: MessagesSquare },
    { label: 'Personas', href: '/personas', icon: Contact2 },
  ];

  return (
    <nav
      className="fixed bottom-0 inset-x-0 z-40 flex h-[calc(56px+var(--safe-bottom))] items-center justify-around border-t border-white/15 bg-gradient-to-t from-black/40 to-white/[0.07] px-2 pb-[var(--safe-bottom)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_-8px_28px_rgba(0,0,0,0.34)] backdrop-blur-2xl lg:hidden"
      aria-label="Mobile Bottom Navigation"
    >
      {tabs.map((tab) => {
        const isActive = pathname === tab.href || (tab.href !== '/' && pathname.startsWith(tab.href));
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              'flex flex-col items-center justify-center gap-1 rounded-md px-3 py-1.5 text-[10px] font-semibold transition-transform active:scale-90',
              isActive ? 'text-white' : 'text-zinc-400 hover:text-white'
            )}
          >
            <Icon className="h-5 w-5" />
            <span>{tab.label}</span>
          </Link>
        );
      })}

      <button
        type="button"
        onClick={onOpenMenu}
        className="flex flex-col items-center justify-center gap-1 rounded-md px-3 py-1.5 text-[10px] font-semibold text-zinc-400 transition-transform active:scale-90 hover:text-white"
      >
        <LayoutGrid className="h-5 w-5" />
        <span>Menu</span>
      </button>
    </nav>
  );
}
