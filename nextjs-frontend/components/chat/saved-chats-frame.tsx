import type { ReactNode } from 'react';
import { WorkspaceHeader } from '@/components/ui/workspace-header';

export function SavedChatsFrame({ children }: { children: ReactNode }) {
  return (
    <div className="content-container atlas-workspace space-y-6">
      <WorkspaceHeader
        title="Saved chats"
        description="Return to any character conversation or ensemble story playthrough."
      />
      {children}
    </div>
  );
}
