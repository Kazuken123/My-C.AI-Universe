import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createMotionController,
  getMotionController,
  MOTION_STORAGE_KEY,
} from '../nextjs-frontend/lib/scene/motion-preference.js';
import { initUniverseScenes } from '../nextjs-frontend/lib/scene/universe-scene.js';

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); },
    _store: store,
  };
}

function createMockEnv({ reducedMotion = false, legacyMedia = false, stored = {} } = {}) {
  const listeners = new Set();
  const storageListeners = new Set();
  const mediaQuery = legacyMedia
    ? {
        matches: reducedMotion,
        addListener(fn) { listeners.add(fn); },
        removeListener(fn) { listeners.delete(fn); },
      }
    : {
        matches: reducedMotion,
        addEventListener(type, fn) { if (type === 'change') listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'change') listeners.delete(fn); },
      };

  const storage = createMemoryStorage(stored);
  const document = { documentElement: { dataset: {} } };
  const window = {
    localStorage: storage,
    matchMedia: () => mediaQuery,
    addEventListener(type, fn) { if (type === 'storage') storageListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'storage') storageListeners.delete(fn); },
  };

  return {
    env: { window, document, localStorage: storage },
    document,
    window,
    storage,
    emitMediaChange(nextMatches) {
      mediaQuery.matches = nextMatches;
      for (const fn of [...listeners]) fn({ matches: nextMatches });
    },
    listenerCount: () => listeners.size,
  };
}

test('motion controller honors prefers-reduced-motion on init and live change events', () => {
  const mock = createMockEnv({ reducedMotion: true });
  const controller = createMotionController(mock.env);

  assert.equal(controller.isPaused(), true);
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'paused');

  const seen = [];
  const unsubscribe = controller.subscribe((state) => seen.push(state.mode));

  mock.emitMediaChange(false);
  assert.equal(controller.isPaused(), false);
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'running');
  assert.deepEqual(seen, ['running']);

  mock.emitMediaChange(true);
  assert.equal(controller.isPaused(), true);
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'paused');
  assert.deepEqual(seen, ['running', 'paused']);

  unsubscribe();
  controller.destroy();
  assert.equal(mock.listenerCount(), 0);
});

test('motion controller supports legacy WebKit MediaQueryList addListener/removeListener', () => {
  const mock = createMockEnv({ reducedMotion: false, legacyMedia: true });
  const controller = createMotionController(mock.env);

  assert.equal(controller.isPaused(), false);
  assert.equal(mock.listenerCount(), 1);

  mock.emitMediaChange(true);
  assert.equal(controller.isPaused(), true);
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'paused');

  controller.destroy();
  assert.equal(mock.listenerCount(), 0);
});

test('manual toggle persists to localStorage and takes precedence over OS media query changes', () => {
  const mock = createMockEnv({ reducedMotion: false });
  const controller = getMotionController(mock.env);

  assert.equal(controller.isPaused(), false);
  const pausedAfterToggle = controller.toggle();
  assert.equal(pausedAfterToggle, true);
  assert.equal(mock.storage.getItem(MOTION_STORAGE_KEY), 'true');
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'paused');

  // OS changes do not override explicit manual pause.
  mock.emitMediaChange(false);
  assert.equal(controller.isPaused(), true);

  // Simulated reload with same localStorage preserves paused state.
  controller.destroy();
  const reloaded = getMotionController(mock.env);
  assert.equal(reloaded.isPaused(), true);
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'paused');

  // Toggling again resumes motion and persists 'false'.
  assert.equal(reloaded.toggle(), false);
  assert.equal(mock.storage.getItem(MOTION_STORAGE_KEY), 'false');
  assert.equal(mock.document.documentElement.dataset.orbitMotion, 'running');

  reloaded.destroy();
});

test('universe scene fallback video halts when paused and plays when resumed', () => {
  const observers = [];
  class Element extends EventTarget {
    constructor() { super(); this.dataset = {}; this.isConnected = true; this.clientWidth = 800; this.clientHeight = 500; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 500 }; }
  }
  class Observer {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; }
    disconnect() { this.disconnected = true; }
  }

  const storage = createMemoryStorage({ [MOTION_STORAGE_KEY]: 'true' });
  const preference = new EventTarget();
  preference.matches = false;
  const host = new Element();
  const art = new Element();
  const video = new Element();
  video.paused = true;
  video.getAttribute = (name) => video[name];
  video.play = async () => { video.paused = false; video.dispatchEvent(new Event('playing')); };
  video.pause = () => { video.paused = true; };
  host.querySelector = (selector) => (selector === 'video' ? video : null);
  host.closest = () => art;

  const document = new Element();
  document.readyState = 'complete';
  document.hidden = false;
  document.body = new Element();
  document.documentElement = new Element();
  document.querySelectorAll = () => [host];

  const env = {
    document,
    localStorage: storage,
    window: {
      localStorage: storage,
      matchMedia: () => preference,
      devicePixelRatio: 1,
      innerWidth: 1200,
      IntersectionObserver: Observer,
      addEventListener() {},
      removeEventListener() {},
    },
    ResizeObserver: Observer,
    IntersectionObserver: Observer,
    MutationObserver: Observer,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };

  const scenes = initUniverseScenes(env);
  observers.filter((o) => o.target === host && !o.options).at(-1).callback([{ isIntersecting: true }]);

  // Paused via localStorage: fallback video stays paused.
  assert.equal(video.paused, true);
  assert.equal(host.dataset.sceneActive, 'false');

  // Resuming via controller starts fallback video.
  env.window.__motionController.setPaused(false);
  assert.equal(video.paused, false);
  assert.equal(host.dataset.sceneActive, 'true');

  // Pausing again halts fallback video immediately.
  env.window.__motionController.setPaused(true);
  assert.equal(video.paused, true);
  assert.equal(host.dataset.sceneActive, 'false');

  scenes.destroy();
  env.window.__motionController.destroy();
});

test('stylesheets define reduced-motion and paused rules for infinite animations', () => {
  const root = process.cwd();
  const orbitCss = fs.readFileSync(path.join(root, 'nextjs-frontend/styles/orbit.css'), 'utf8');
  const atlasCss = fs.readFileSync(path.join(root, 'nextjs-frontend/styles/atlas.css'), 'utf8');
  const atlasSceneCss = fs.readFileSync(path.join(root, 'nextjs-frontend/styles/atlas-scene.css'), 'utf8');

  for (const selector of [
    '[data-orbit-motion="paused"] .era-seal',
    '[data-orbit-motion="paused"] .universe-scroll-cue > :last-child',
    '[data-orbit-motion="paused"] .universe-fallback-horizon::before',
    '@media (prefers-reduced-motion: reduce)',
  ]) {
    assert.ok(orbitCss.includes(selector), `orbit.css missing ${selector}`);
  }
  assert.ok(atlasCss.includes('[data-orbit-motion="paused"] .atlas-skeleton'));
  assert.ok(atlasCss.includes('@media (prefers-reduced-motion: reduce)'));
  assert.ok(atlasSceneCss.includes('[data-orbit-motion="paused"] .universe-art .universe-scene::after'));
  assert.ok(atlasSceneCss.includes('@media (prefers-reduced-motion: reduce)'));
});
