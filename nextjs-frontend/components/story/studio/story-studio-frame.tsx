import React, { type ReactNode } from 'react';
import Link from 'next/link';
import { WorkspaceHeader } from '@/components/ui/workspace-header';
import type { StudioStage } from './story-studio-types';

const defaultDescription = 'Build a world, its cast, and the scenes that start it.';

export function storyStudioHeadingContext(stage: StudioStage, origin: 'wiki' | 'original', editing: boolean, title: string) {
  if (editing) return { eyebrow: 'Edit Story World', description: title.trim() || 'Edit Story' };
  if (stage !== 'landing') return {
    eyebrow: origin === 'wiki' ? 'Path 1 · Wiki Universe' : 'Path 2 · Original Story',
    description: defaultDescription,
  };
  return { description: defaultDescription };
}

export function StoryStudioFrame({ children, actions, eyebrow, description = defaultDescription }: {
  children: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
  description?: string;
}) {
  return (
    <div className="content-container story-studio-page atlas-workspace space-y-6">
      <WorkspaceHeader
        title="Story Studio"
        eyebrow={eyebrow}
        description={description}
        back={<Link href="/stories" className="btn-ghost btn-sm"><i className="ph-light ph-arrow-left" aria-hidden="true" /><span>Back to Stories</span></Link>}
        actions={actions}
      />
      {children}
    </div>
  );
}
