import React from 'react';
import { load } from './p3-story-ledger.fixture.mjs';

const styles = Object.fromEntries(['header','inset','copy','context','back','eyebrow','title','description','actions'].map(k => [k,k]));
export const workspaceHeaderModule = load('components/ui/workspace-header.tsx', {
  './workspace-header.module.css': styles,
});
export const characterStudioFrameModule = load('components/characters/studio/character-studio-frame.tsx', {
  '@/components/ui/workspace-header': workspaceHeaderModule,
});
export const storyStudioFrameModule = load('components/story/studio/story-studio-frame.tsx', {
  '@/components/ui/workspace-header': workspaceHeaderModule,
  'next/link': ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
});
