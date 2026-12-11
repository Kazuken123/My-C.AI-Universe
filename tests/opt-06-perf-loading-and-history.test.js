import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('OPT-06: Next.js skeleton screens are present for Discover, Chat, Saved Chats, and Editors', () => {
  const discoverLoading = fs.readFileSync('nextjs-frontend/app/(discover)/loading.tsx', 'utf8');
  const charCatalog = fs.readFileSync('nextjs-frontend/components/characters/character-catalog.tsx', 'utf8');
  const chatSkeleton = fs.readFileSync('nextjs-frontend/components/chat/chat-skeleton.tsx', 'utf8');
  const savedChatsSkeleton = fs.readFileSync('nextjs-frontend/components/chat/saved-chats-skeleton.tsx', 'utf8');
  const editorSkeleton = fs.readFileSync('nextjs-frontend/components/ui/editor-skeleton.tsx', 'utf8');

  assert.ok(discoverLoading.includes('aria-busy="true"'));
  assert.ok(discoverLoading.includes('orbit-skeleton'));
  assert.ok(charCatalog.includes('aria-busy={loading}'));
  assert.ok(charCatalog.includes('orbit-skeleton'));

  assert.ok(chatSkeleton.includes('atlas-chat-loading'));
  assert.ok(chatSkeleton.includes('atlas-chat-load-header'));
  assert.ok(chatSkeleton.includes('atlas-chat-load-turn'));
  assert.ok(chatSkeleton.includes('atlas-chat-load-composer'));

  assert.ok(savedChatsSkeleton.includes('aria-busy="true"'));
  assert.ok(savedChatsSkeleton.includes('atlas-saved-placeholder'));
  assert.ok(savedChatsSkeleton.includes('atlas-saved-avatar atlas-skeleton'));

  assert.ok(editorSkeleton.includes('atlas-editor-placeholder'));
  assert.ok(editorSkeleton.includes('atlas-columns'));
});

test('OPT-06: Orbit Motion preloader hooks into rail-next, rail-prev, and track scroll', () => {
  const orbitMotionJs = fs.readFileSync('nextjs-frontend/lib/scene/orbit-motion.js', 'utf8');
  assert.ok(orbitMotionJs.includes('preloadUpcomingCards'), 'orbit-motion.js defines preloadUpcomingCards');
  assert.ok(orbitMotionJs.includes("next.addEventListener('pointerenter', preloadUpcomingCards"), 'next button has pointerenter preloader');
  assert.ok(orbitMotionJs.includes("next.addEventListener('focus', preloadUpcomingCards"), 'next button has focus preloader');
  assert.ok(orbitMotionJs.includes("loading = 'eager'"), 'preloader upgrades images from lazy to eager');
  assert.ok(orbitMotionJs.includes('pre.decode()'), 'preloader uses browser Image decode for GPU rasterization');
});

test('OPT-06: Next.js ChatTranscript defines lazy turn windowing and scroll anchoring for ChatMessages and StoryChatView', () => {
  const chatTranscriptTsx = fs.readFileSync('nextjs-frontend/components/chat/chat-transcript.tsx', 'utf8');
  const chatMessagesTsx = fs.readFileSync('nextjs-frontend/components/chat/chat-messages.tsx', 'utf8');
  const storyChatViewTsx = fs.readFileSync('nextjs-frontend/components/story/story-chat-view.tsx', 'utf8');
  assert.ok(chatTranscriptTsx.includes('const pageSize = 28;'), 'ChatTranscript defines pageSize of 28 turns');
  assert.ok(chatTranscriptTsx.includes('loadOlderTurns'), 'ChatTranscript implements loadOlderTurns');
  assert.ok(chatTranscriptTsx.includes('historyAnchor'), 'ChatTranscript preserves scroll anchoring across older-turn loads');
  assert.ok(chatTranscriptTsx.includes('row.getBoundingClientRect().top - anchor.top'));
  assert.ok(chatMessagesTsx.includes('ChatTranscript'), 'ChatMessages delegates to ChatTranscript');
  assert.ok(storyChatViewTsx.includes('ChatTranscript'), 'StoryChatView delegates to ChatTranscript');
});

test('OPT-06: Next.js CharacterCatalog includes loading skeletons and rail-next control', () => {
  const charCatalog = fs.readFileSync('nextjs-frontend/components/characters/character-catalog.tsx', 'utf8');
  assert.ok(charCatalog.includes('orbit-skeleton'), 'CharacterCatalog renders orbit-skeleton placeholders while loading');
  assert.ok(charCatalog.includes('data-rail-next'), 'CharacterCatalog renders rail-next button for Orbit Motion');
});
