import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUniverseControls } from '../../lib/scene/orbit-motion.js';

function setup(mode = 'running', deferMicrotasks = false) {
  const microtasks = [];
  const timers = new Map();
  let nextTimer = 0;
  const clock = {
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    run() { for (const [id, timer] of [...timers]) { timers.delete(id); timer.callback(); } },
  };
  const element = () => {
    const handlers = new Map();
    return {
      isConnected: true,
      style: { setProperty() {} },
      classList: { add() {}, remove() {} },
      addEventListener(name, handler) { handlers.set(name, handler); },
      emit(name, event = {}) { handlers.get(name)?.(event); },
      setAttribute() {},
      matches() { return false; },
      contains() { return false; },
      focus() {},
      hasAttribute() { return false; },
      offsetHeight: 42,
      scrollHeight: 100,
    };
  };
  const trigger = element();
  const menu = Object.assign(element(), { hidden: true, inert: true });
  const island = Object.assign(element(), {
    querySelector(selector) { return selector === '.island-trigger' ? trigger : menu; },
  });
  const document = Object.assign(element(), {
    documentElement: { dataset: { orbitMotion: mode } },
    querySelectorAll(selector) { return selector === '[data-universe-island]' ? [island] : []; },
    activeElement: null,
  });
  const Observer = class { observe() {} disconnect() {} };
  const scan = createUniverseControls({
    document, ...clock, ResizeObserver: Observer, MutationObserver: Observer,
    requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
    getComputedStyle() { return { maxHeight: '100px' }; },
    queueMicrotask(fn) { if (deferMicrotasks) microtasks.push(fn); else fn(); },
  });
  scan();
  const open = () => island.emit('pointerenter', { pointerType: 'mouse' });
  const close = () => island.emit('focusout');
  return { scan, open, close, menu, document, clock, timers, microtasks };
}

test('overlapping close signals cannot cancel the final hidden state', () => {
  const f = setup();
  f.open();
  assert.equal(f.menu.hidden, false);
  f.close();
  assert.equal(f.menu.inert, true);
  f.close();
  assert.equal(f.timers.size, 1);
  f.clock.run();
  assert.equal(f.menu.hidden, true);
  f.scan.destroy();
});

test('reopening during exit cancels stale hide; a subsequent close settles normally', () => {
  const f = setup();
  f.open();
  f.close();
  f.open();
  f.clock.run();
  assert.equal(f.menu.hidden, false);
  assert.equal(f.menu.inert, false);
  f.close();
  f.clock.run();
  assert.equal(f.menu.hidden, true);
  f.scan.destroy();
});

test('saved Pause settles closed panels immediately and does not hide an open panel', () => {
  const f = setup();
  f.open();
  f.close();
  f.document.documentElement.dataset.orbitMotion = 'paused';
  f.scan.finishClosingMenus();
  assert.equal(f.menu.hidden, true);
  assert.equal(f.timers.size, 0);
  f.open();
  f.scan.finishClosingMenus();
  assert.equal(f.menu.hidden, false);
  f.close();
  assert.equal(f.menu.hidden, true);
  assert.equal(f.timers.size, 0);
  f.scan.destroy();
});

test('unmount cancels an outstanding exit timer', () => {
  const f = setup();
  f.open();
  f.close();
  assert.equal(f.timers.size, 1);
  f.scan.destroy();
  assert.equal(f.timers.size, 0);
});

test('focusout microtask queued before cleanup cannot schedule a menu exit after unmount', () => {
  const f = setup('running', true);
  f.open();
  f.close();
  assert.equal(f.microtasks.length, 1);
  f.scan.destroy();
  assert.equal(f.timers.size, 0);
  f.microtasks.shift()();
  assert.equal(f.timers.size, 0);
  // A late microtask must not mutate the retained fake DOM or re-register
  // a closing menu which could be touched by a subsequent Pause event.
  assert.equal(f.menu.inert, false);
  assert.equal(f.menu.hidden, false);
  f.scan.finishClosingMenus();
  assert.equal(f.menu.hidden, false);
});
