import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { workspaceHeaderModule, storyStudioFrameModule } from './workspace-header.fixture.mjs';

const source = rel => readFileSync(new URL('../../' + rel, import.meta.url), 'utf8');
const { WorkspaceHeader } = workspaceHeaderModule;

test('one reusable workspace masthead renders one H1 and only the supplied navigation/action slots', () => {
  const markup = renderToStaticMarkup(React.createElement(WorkspaceHeader, {
    title: 'Story Studio', titleId: 'heading', description: 'Build a world.', eyebrow: 'World building',
    back: React.createElement('a',{ href:'/stories' },'Back to Stories'),
    actions: React.createElement('button',{type:'button'},'Switch Mode'),
  }));
  assert.match(markup, /data-workspace-header="page"/);
  assert.equal((markup.match(/<h1\b/g)||[]).length,1);
  assert.match(markup, /<h1 id="heading"[^>]*>Story Studio<\/h1>/);
  assert.match(markup, /href="\/stories"[^>]*>Back to Stories/);
  assert.match(markup, /<button type="button">Switch Mode<\/button>/);
  assert.match(markup, /view-subtitle description/);
  const empty = renderToStaticMarkup(React.createElement(WorkspaceHeader,{title:'Settings',variant:'inset'}));
  assert.match(empty,/data-workspace-header="inset"/);
  assert.doesNotMatch(empty,/class="context"|class="actions"|<button/);
});

test('all six standard route families inherit the shared WorkspaceHeader while immersive routes keep their own chrome', () => {
  for (const file of [
    'components/chat/saved-chats-frame.tsx','components/characters/studio/character-studio-frame.tsx',
    'components/story/studio/story-studio-frame.tsx','app/personas/page.tsx','app/profile/page.tsx',
    'components/settings/settings-workspace.tsx',
  ]) assert.match(source(file), /<WorkspaceHeader\b/,file);
  assert.match(source('app/characters/create/loading.tsx'), /<CharacterStudioFrame>/);
  assert.match(source('components/characters/character-studio.tsx'), /<CharacterStudioFrame actions=[\s\S]*?onClick=\{goToPreview\}/);
  assert.match(source('app/stories/create/page.tsx'), /<StoryStudioFrame>/);
  assert.equal((source('components/story/story-studio.tsx').match(/<StoryStudioFrame\b/g)||[]).length,5);
  assert.doesNotMatch(source('components/story/story-studio.tsx'),/className="discover-topbar universe-searchbar"/);
  assert.match(source('components/settings/settings-workspace.tsx'), /mode === 'page' \? \([\s\S]*?<WorkspaceHeader variant="inset"[\s\S]*?<h2 className="settings-modal-title" id="settingsModalTitle">Settings<\/h2>/);
  for (const file of ['components/story/story-lobby.tsx','components/story/story-chat-view.tsx','components/chat/chat-header.tsx','components/auth/auth-stage.tsx'])
    assert.doesNotMatch(source(file),/<WorkspaceHeader\b/,file);
});

test('workspace heading CSS inherits role tokens and mobile hit-area without page-specific color literals', () => {
  const css=source('components/ui/workspace-header.module.css');
  assert.match(css,/var\(--atlas-type-meta\)/);
  assert.match(css,/var\(--atlas-type-body\)/);
  assert.match(css,/var\(--border-hairline\)/);
  assert.match(css,/flex-wrap: wrap/);
  assert.match(css,/@media \(max-width: 767px\)[\s\S]*?min-block-size: 44px/);
  assert.doesNotMatch(css,/#[\da-f]{3,8}\b|position:\s*(absolute|fixed)|animation:/i);
});

test('account action and feedback roles reuse inherited controls and keep errors actionable', () => {
  const persona=source('app/personas/page.tsx');
  assert.match(persona,/if \(!toast \|\| toast.type === 'error'\) return/);
  assert.match(persona,/<StatusBanner[\s\S]*?variant=\{toast.type\}[\s\S]*?unstyled/);
  assert.doesNotMatch(persona,/fixed bottom-6 right-6/);
  const profile=source('app/profile/page.tsx');
  assert.match(profile,/href="\/settings" className="btn-secondary btn-sm"/);
  assert.match(profile,/href="\/personas" className="btn-secondary btn-sm"/);
  assert.match(profile,/onClick=\{\(\) => logout\(\)\} className="btn-ghost btn-sm text-danger/);
});

test('Story Studio addresses measured narrow editor overflow through scoped zero-min tracks and wrapping, not global clipping', () => {
  const css=source('styles/story-studio.css');
  assert.match(css,/\.story-studio-page \.studio-grid\s*\{\s*grid-template-columns: minmax\(0, 1.28fr\) minmax\(0, .82fr\)/);
  assert.match(css,/@media \(max-width: 1024px\) \{\s*\.story-studio-page \.studio-grid \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css,/\.story-studio-page \.card-header-row \{\s*flex-wrap: wrap/);
  assert.match(css,/\.story-studio-page \.form-row-2col \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css,/@media \(max-width: 640px\) \{\s*\.story-studio-page \.form-row-2col \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css,/\.story-studio-page :is\(\.card-header-row, \.story-step-footer, \.story-studio-header-actions\) :is\(button, a\) \{\s*height: auto;\s*min-block-size: 44px/);
});

test('Story Studio retains the live edit identity and selected origin within the shared masthead', () => {
  const { StoryStudioFrame, storyStudioHeadingContext } = storyStudioFrameModule;
  const cases = [
    ['landing', 'wiki', false, '', null, 'Build a world'],
    ['wiki-discover', 'wiki', false, '', 'Path 1 · Wiki Universe', 'Build a world'],
    ['wiki-compile', 'wiki', false, '', 'Path 1 · Wiki Universe', 'Build a world'],
    ['wiki-alter', 'wiki', true, 'A <new> world', 'Edit Story World', 'A &lt;new&gt; world'],
    ['original-wizard', 'original', false, '', 'Path 2 · Original Story', 'Build a world'],
    ['original-wizard', 'original', true, '   ', 'Edit Story World', 'Edit Story'],
  ];
  for (const [stage, origin, editing, title, eyebrow, description] of cases) {
    const props = storyStudioHeadingContext(stage, origin, editing, title);
    const markup = renderToStaticMarkup(React.createElement(StoryStudioFrame, props, 'Draft body'));
    assert.equal((markup.match(/<h1\b/g)||[]).length, 1);
    assert.match(markup, /<h1[^>]*>Story Studio<\/h1>/);
    assert.ok(markup.includes(description));
    if (eyebrow) assert.ok(markup.includes(eyebrow));
    else assert.doesNotMatch(markup, /class="eyebrow"/);
  }
  assert.match(source('components/story/story-studio.tsx'), /storyStudioHeadingContext\(stage, draft\.originType, Boolean\(editId && editStoryId === editId\), draft\.title\)/);
});

test('shared navigation and management headings omit static status noise but keep functional context', () => {
  const sidebar = source('components/layout/sidebar.tsx');
  assert.doesNotMatch(sidebar, /AI Engine Ready|ai-status-badge|sidebar-header-sub/);
  assert.match(sidebar, /aria-label="Primary Navigation"/);
  assert.match(sidebar, /aria-label="New Character"/);
  assert.match(sidebar, /api\.getChatSessions\(\)/);
  const saved = source('components/chat/saved-chats-frame.tsx');
  assert.doesNotMatch(saved, /Continuity Archive/);
  assert.match(saved, /title="Saved chats"[\s\S]*?description=/);
  const personas = source('app/personas/page.tsx');
  assert.doesNotMatch(personas, /eyebrow="Roleplay identity"/);
  assert.match(personas, /title="Your personas"[\s\S]*?active persona gives characters your name and backstory/);
  assert.match(personas, /aria-label="Refresh Roster"/);
  assert.match(personas, /activePersona &&/);
  const form = source('components/personas/persona-form.tsx');
  assert.doesNotMatch(form, />\s*PERSONA\s*<\/span>/);
  assert.match(form, /Register Identity[\s\S]*?Characters adapt their dialogue/);
  assert.match(form, /<StatusBanner id=\{PERSONA_ERROR_ID\} variant="error">/);
});
