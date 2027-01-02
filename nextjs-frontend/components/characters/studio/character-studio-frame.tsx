import React, { type ReactNode } from 'react';
import { WorkspaceHeader } from '@/components/ui/workspace-header';

export function CharacterStudioFrame({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="content-container atlas-workspace space-y-8">
      <WorkspaceHeader title="Character Studio" description="Create a character, shape their voice, and write your first scene." actions={actions} />
      {children}
    </div>
  );
}
