import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('ModalDialog primitive uses native <dialog>, showModal, onCancel, backdrop bounds, and focus restoration', () => {
  const src = read('nextjs-frontend/components/ui/modal-dialog.tsx');
  assert.ok(src.includes('export function ModalDialog'));
  assert.ok(src.includes('<dialog'));
  assert.ok(src.includes('dialog.showModal()'));
  assert.ok(src.includes('onCancel={handleCancel}'));
  assert.ok(src.includes('event.preventDefault()'));
  assert.ok(src.includes('event.stopPropagation()'));
  assert.ok(src.includes('aria-labelledby={labelledBy}'));
  assert.ok(src.includes('fallbackFocusRef'));
  assert.ok(src.includes('restoreFocusTarget'));
  assert.ok(src.includes("variant === 'drawer'"));
});

test('all five pure overlays migrate onto ModalDialog with accessible names and keyboard file input', () => {
  const voice = read('nextjs-frontend/components/characters/voice-picker-modal.tsx');
  assert.ok(voice.includes('<ModalDialog'));
  assert.ok(voice.includes('labelledBy={titleId}'));
  assert.ok(voice.includes('aria-label="Close voice picker"'));
  assert.ok(voice.includes('aria-label="Clear search"'));
  assert.ok(voice.includes('className="sr-only"'));
  assert.ok(voice.includes('focus-within:ring-2'));
  assert.ok(!voice.includes('className="hidden"\n                  id="voice-file-upload"'));

  const rel = read('nextjs-frontend/components/chat/relationship-director-modal.tsx');
  assert.ok(rel.includes('<ModalDialog'));
  assert.ok(rel.includes('labelledBy={titleId}'));
  assert.ok(rel.includes('aria-label="Close Relationship Director"'));

  const settings = read('nextjs-frontend/components/layout/settings-modal.tsx');
  assert.ok(settings.includes('<ModalDialog'));
  assert.ok(settings.includes('labelledBy="settingsModalTitle"'));
  assert.ok(!settings.includes("window.addEventListener('keydown', onKeyDown)"));

  const avatar = read('nextjs-frontend/components/profile/avatar-uploader.tsx');
  assert.ok(avatar.includes('<ModalDialog'));
  assert.ok(avatar.includes('labelledBy={titleId}'));
  assert.ok(avatar.includes('<h3 id={titleId}'));

  const story = read('nextjs-frontend/components/story/story-drawer.tsx');
  assert.ok(story.includes('<ModalDialog'));
  assert.ok(story.includes('variant="drawer"'));
  assert.ok(story.includes('labelledBy={titleId}'));
  assert.ok(story.includes('<h2 id={titleId}'));
});

test('ShellLayout and Sidebar wire useModalFocusTrap and mobile drawer ARIA attributes only on mobile', () => {
  const hook = read('nextjs-frontend/hooks/use-modal-focus-trap.ts');
  assert.ok(hook.includes('export function useModalFocusTrap'));
  assert.ok(hook.includes('export function getFocusableElements'));
  assert.ok(hook.includes('el.inert = true'));
  assert.ok(hook.includes('el.inert = false'));

  const shell = read('nextjs-frontend/components/layout/shell-layout.tsx');
  assert.ok(shell.includes('useModalFocusTrap'));
  assert.ok(shell.includes('const isMobileModalActive = !isDesktop && isMobileOpen;'));
  assert.ok(shell.includes('aria-expanded={isMobileOpen}'));
  assert.ok(shell.includes('aria-controls="primary-navigation"'));

  const sidebar = read('nextjs-frontend/components/layout/sidebar.tsx');
  assert.ok(sidebar.includes("role={isMobileModal ? 'dialog' : undefined}"));
  assert.ok(sidebar.includes("aria-modal={isMobileModal ? 'true' : undefined}"));
  assert.ok(sidebar.includes('ref={closeButtonRef}'));
});
