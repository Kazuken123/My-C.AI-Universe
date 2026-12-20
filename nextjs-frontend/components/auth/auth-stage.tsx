'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import '@/app/atlas-scene.css';
import { useCosmosTransition } from '@/components/layout/cosmos-backdrop';

export function WorkspaceLink({
  href = '/', className, children,
}: { href?: string; className: string; children: ReactNode }) {
  const { beginAuthExitTransition } = useCosmosTransition();
  return (
    <Link href={href} className={className} onClick={(event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      beginAuthExitTransition(href);
    }}>
      {children}
    </Link>
  );
}

export function AuthStage({ children, reset = false }: { children: ReactNode; reset?: boolean }) {
  return (
    <div className="auth-stage">
      <div className="auth-column">
        <nav className="auth-top-nav" aria-label="Account navigation">
          {reset ? (
            <Link href="/auth" className="auth-back-link">
              <ArrowLeft size={15} aria-hidden="true" />Back to Sign In
            </Link>
          ) : (
            <WorkspaceLink className="auth-back-link">
              <ArrowLeft size={15} aria-hidden="true" />Workspace
            </WorkspaceLink>
          )}
          <WorkspaceLink className="auth-brand-badge">
            <span className="brand-mark" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/favicon.svg" alt="" className="brand-mark-img" width={22} height={22} />
            </span>
            <span>C.AI Universe</span>
          </WorkspaceLink>
        </nav>
        <div className="auth-panel">{children}</div>
      </div>
      <span className="auth-coordinate" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor">
          <circle cx="9" cy="9" r="5.5" /><path d="M9 0v6m0 6v6M0 9h6m6 0h6" />
        </svg>
        Beyond the edge of the familiar
      </span>
    </div>
  );
}
