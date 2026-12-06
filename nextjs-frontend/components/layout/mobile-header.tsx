'use client';

import React from 'react';
import Link from 'next/link';
import { Menu } from 'lucide-react';

interface MobileHeaderProps {
  onOpenMenu: () => void;
}

export function MobileHeader({ onOpenMenu }: MobileHeaderProps) {
  return (
    <header className="sticky top-0 left-0 right-0 z-40 flex h-14 items-center justify-between border-b border-white/15 bg-gradient-to-b from-white/[0.07] to-black/35 px-4 shadow-[inset_0_-1px_0_rgba(255,255,255,0.1),0_8px_24px_rgba(0,0,0,0.3)] backdrop-blur-2xl lg:hidden">
      <button
        type="button"
        onClick={onOpenMenu}
        className="icon-btn h-9 w-9"
        aria-label="Open Navigation Menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      <Link href="/" className="flex items-center gap-2 text-text-primary no-underline">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-[#141416] font-mono text-xs font-bold text-white">
          C
        </div>
        <span className="font-display text-sm font-bold tracking-tight">C.AI Universe</span>
      </Link>

      <div className="h-9 w-9" aria-hidden="true" />
    </header>
  );
}
