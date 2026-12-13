import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '../..');

test('keyboard shortcut preference reads, validates, and persists modes', async () => {
  const {
    SHORTCUT_MODE_STORAGE_KEY,
    getShortcutMode,
    setShortcutMode,
    isValidShortcutMode,
  } = await import('../../lib/keyboard-shortcuts.ts');

  const store = new Map();
  const mockStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };

  assert.equal(getShortcutMode(mockStorage), 'single');
  assert.equal(isValidShortcutMode('single'), true);
  assert.equal(isValidShortcutMode('modifier'), true);
  assert.equal(isValidShortcutMode('off'), true);
  assert.equal(isValidShortcutMode('invalid'), false);

  setShortcutMode('off', mockStorage);
  assert.equal(store.get(SHORTCUT_MODE_STORAGE_KEY), 'off');
  assert.equal(getShortcutMode(mockStorage), 'off');

  setShortcutMode('modifier', mockStorage);
  assert.equal(getShortcutMode(mockStorage), 'modifier');

  store.set(SHORTCUT_MODE_STORAGE_KEY, 'corrupted');
  assert.equal(getShortcutMode(mockStorage), 'single');
});

test('resolveNavigationShortcutAction enforces single, modifier, and off modes', async () => {
  const { resolveNavigationShortcutAction } = await import('../../lib/keyboard-shortcuts.ts');

  // Single mode: unmodified keys trigger navigation/actions
  assert.deepEqual(resolveNavigationShortcutAction({ key: '1' }, 'single'), { type: 'route', path: '/' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '2' }, 'single'), { type: 'route', path: '/create' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '3' }, 'single'), { type: 'route', path: '/chats' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '4' }, 'single'), { type: 'route', path: '/personas' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '[' }, 'single'), { type: 'toggle-sidebar' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '/' }, 'single'), { type: 'focus-search' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: 'b', ctrlKey: true }, 'single'), { type: 'toggle-sidebar' });
  // Browser modifier combos should not be hijacked in single mode
  assert.equal(resolveNavigationShortcutAction({ key: '1', ctrlKey: true }, 'single'), null);
  assert.equal(resolveNavigationShortcutAction({ key: '1', metaKey: true }, 'single'), null);

  // Modifier mode: unmodified single keys are ignored; Alt + Key works
  for (const key of ['1', '2', '3', '4', '[', '/']) {
    assert.equal(resolveNavigationShortcutAction({ key }, 'modifier'), null);
  }
  assert.deepEqual(resolveNavigationShortcutAction({ key: '1', altKey: true }, 'modifier'), { type: 'route', path: '/' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '¡', code: 'Digit1', altKey: true }, 'modifier'), {
    type: 'route',
    path: '/',
  });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '3', altKey: true }, 'modifier'), { type: 'route', path: '/chats' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '[', altKey: true }, 'modifier'), { type: 'toggle-sidebar' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: '/', altKey: true }, 'modifier'), { type: 'focus-search' });
  assert.deepEqual(resolveNavigationShortcutAction({ key: 'b', ctrlKey: true }, 'modifier'), { type: 'toggle-sidebar' });

  // Off mode: all shortcuts disabled
  for (const key of ['1', '2', '3', '4', '[', '/']) {
    assert.equal(resolveNavigationShortcutAction({ key }, 'off'), null);
    assert.equal(resolveNavigationShortcutAction({ key, altKey: true }, 'off'), null);
  }
  assert.equal(resolveNavigationShortcutAction({ key: 'b', ctrlKey: true }, 'off'), null);
});

test('avatar cropper keyboard pan helpers apply standard and fine Shift+Arrow steps', async () => {
  const {
    DEFAULT_PAN_STEP,
    FINE_PAN_STEP,
    getPanDeltaForKey,
    applyPanDelta,
  } = await import('../../lib/avatar-cropper.ts');

  assert.equal(DEFAULT_PAN_STEP, 10);
  assert.equal(FINE_PAN_STEP, 2);

  assert.deepEqual(getPanDeltaForKey('ArrowUp', false), { x: 0, y: -10 });
  assert.deepEqual(getPanDeltaForKey('ArrowDown', false), { x: 0, y: 10 });
  assert.deepEqual(getPanDeltaForKey('ArrowLeft', false), { x: -10, y: 0 });
  assert.deepEqual(getPanDeltaForKey('ArrowRight', false), { x: 10, y: 0 });

  assert.deepEqual(getPanDeltaForKey('ArrowUp', true), { x: 0, y: -2 });
  assert.deepEqual(getPanDeltaForKey('ArrowRight', true), { x: 2, y: 0 });
  assert.equal(getPanDeltaForKey('Enter', false), null);

  let offset = { x: 0, y: 0 };
  offset = applyPanDelta(offset, getPanDeltaForKey('ArrowRight', false));
  offset = applyPanDelta(offset, getPanDeltaForKey('ArrowUp', true));
  assert.deepEqual(offset, { x: 10, y: -2 });
});

test('CharacterCard elevates canModify Edit link and LikeButton above primary card overlay', () => {
  const cardSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components/characters/character-card.tsx'),
    'utf8'
  );

  assert.match(
    cardSource,
    /<LikeButton[\s\S]*?className="[^"]*\bcai-card-action-elevated\b[^"]*"/,
    'LikeButton must keep cai-card-action-elevated above .cai-card-primary-link::after'
  );
  const editLinkMatch = cardSource.match(
    /<Link\b[\s\S]*?href=\{`\/create\?edit=\$\{encodeURIComponent\(character\.id\)\}`\}[\s\S]*?>/
  );
  assert.ok(editLinkMatch, 'CharacterCard must render canModify Edit Link');
  assert.match(
    editLinkMatch[0],
    /\bclassName="[^"]*\bcai-card-action-elevated\b[^"]*"/,
    'canModify Edit Link must include cai-card-action-elevated so .cai-card-primary-link::after does not cover pointer clicks'
  );
});
