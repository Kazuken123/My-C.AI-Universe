import type { ReactNode } from 'react';

export function SavedChatsFrame({ children }: { children: ReactNode }) {
  return (
    <div className="content-container atlas-workspace space-y-6">
      <div className="space-y-1.5 pb-3 border-b border-border-hairline">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted block">
          Continuity Archive
        </span>
        <h1 className="view-title">Saved chats</h1>
        <p className="view-subtitle text-sm">Return to any character conversation or ensemble story playthrough.</p>
      </div>
      {children}
    </div>
  );
}
