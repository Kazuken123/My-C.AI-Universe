import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '../..');

function createAmbientEnv({
  width = 1440,
  height = 900,
  dpr = 2,
  reducedMotion = false,
  stored = {},
  throwOnStorage = false,
  throwOnMatchMedia = false,
} = {}) {
  const frames = new Map();
  let nextFrameId = 1;
  let now = 0;

  const stats = {
    clearRects: 0,
    gradients: 0,
    fillRgba: 0,
    strokeRgba: 0,
    arcCalls: 0,
    lastGlobalAlpha: 1,
    transformCalls: [],
  };

  const ctx = {
    _fillStyle: '',
    _strokeStyle: '',
    _globalAlpha: 1,
    lineWidth: 1,
    get fillStyle() {
      return this._fillStyle;
    },
    set fillStyle(val) {
      this._fillStyle = val;
      if (typeof val === 'string' && val.includes('rgba(')) stats.fillRgba += 1;
    },
    get strokeStyle() {
      return this._strokeStyle;
    },
    set strokeStyle(val) {
      this._strokeStyle = val;
      if (typeof val === 'string' && val.includes('rgba(')) stats.strokeRgba += 1;
    },
    get globalAlpha() {
      return this._globalAlpha;
    },
    set globalAlpha(val) {
      this._globalAlpha = val;
      stats.lastGlobalAlpha = val;
    },
    setTransform(...args) {
      stats.transformCalls.push(args);
    },
    clearRect() {
      stats.clearRects += 1;
    },
    save() {},
    restore() {},
    translate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {
      stats.arcCalls += 1;
    },
    fill() {},
    stroke() {},
    createLinearGradient() {
      stats.gradients += 1;
      return {
        stops: [],
        addColorStop(offset, color) {
          this.stops.push([offset, color]);
        },
      };
    },
    createRadialGradient() {
      stats.gradients += 1;
      return {
        stops: [],
        addColorStop(offset, color) {
          this.stops.push([offset, color]);
        },
      };
    },
  };

  const canvas = {
    id: 'ambient-canvas',
    className: 'ambient-motion-canvas',
    style: { cssText: '' },
    width: 0,
    height: 0,
    setAttribute() {},
    getContext() {
      return ctx;
    },
  };

  const mediaListeners = new Set();
  const mediaQuery = {
    matches: reducedMotion,
    addEventListener(type, fn) {
      if (type === 'change') mediaListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') mediaListeners.delete(fn);
    },
  };

  const store = new Map(Object.entries(stored));
  const storage = {
    getItem(key) {
      if (throwOnStorage) throw new Error('Storage blocked');
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (throwOnStorage) throw new Error('Storage blocked');
      store.set(key, String(value));
    },
    removeItem(key) {
      if (throwOnStorage) throw new Error('Storage blocked');
      store.delete(key);
    },
  };

  const winTarget = new EventTarget();
  const docTarget = new EventTarget();

  const windowObj = {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: dpr,
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
    dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
    matchMedia() {
      if (throwOnMatchMedia) throw new Error('matchMedia blocked');
      return mediaQuery;
    },
  };

  if (throwOnStorage) {
    Object.defineProperty(windowObj, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('localStorage getter blocked');
      },
    });
  } else {
    windowObj.localStorage = storage;
  }

  const documentObj = {
    hidden: false,
    documentElement: { dataset: {} },
    body: { prepend() {} },
    getElementById(id) {
      return id === 'ambient-canvas' ? canvas : null;
    },
    createElement() {
      return canvas;
    },
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
    dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
  };

  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    performance: globalThis.performance,
  };

  globalThis.window = windowObj;
  globalThis.document = documentObj;
  if (throwOnStorage) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('global localStorage blocked');
      },
    });
  } else {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextFrameId++;
    frames.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  globalThis.performance = { now: () => now };

  return {
    window: windowObj,
    document: documentObj,
    canvas,
    ctx,
    stats,
    frames,
    store,
    stepFrame(ms) {
      now = ms;
      const queued = [...frames.values()];
      frames.clear();
      for (const cb of queued) cb(now);
    },
    emitMediaChange(nextMatches) {
      mediaQuery.matches = nextMatches;
      for (const fn of [...mediaListeners]) fn({ matches: nextMatches });
    },
    restore() {
      windowObj.__motionController?.destroy?.();
      globalThis.window = saved.window;
      globalThis.document = saved.document;
      if (saved.localStorage) {
        Object.defineProperty(globalThis, 'localStorage', saved.localStorage);
      } else {
        delete globalThis.localStorage;
      }
      globalThis.requestAnimationFrame = saved.requestAnimationFrame;
      globalThis.cancelAnimationFrame = saved.cancelAnimationFrame;
      globalThis.performance = saved.performance;
    },
  };
}

test('importing ambient-canvas does not auto-start requestAnimationFrame', async () => {
  const env = createAmbientEnv();
  try {
    await import('../../lib/scene/ambient-canvas.js');
    assert.equal(env.frames.size, 0, 'module import must not schedule rAF');
  } finally {
    env.restore();
  }
});

test('AmbientMotionCanvas caps backing pixels at 1.6M across desktop and compact viewports', async () => {
  const { mountAmbientCanvas } = await import('../../lib/scene/ambient-canvas.js');

  for (const [width, height, dpr, expectedMaxDpr] of [
    [1440, 900, 2, 1.5],
    [1920, 1080, 2, 1.5],
    [2560, 1440, 2, 1.5],
    [390, 844, 3, 1.25],
  ]) {
    const env = createAmbientEnv({ width, height, dpr });
    try {
      const handle = mountAmbientCanvas();
      const pixels = env.canvas.width * env.canvas.height;
      assert.ok(
        pixels <= 1600000,
        `expected ${width}x${height}@${dpr}x backing pixels (${pixels}) <= 1,600,000`
      );
      assert.ok(
        handle.instance.dpr <= expectedMaxDpr,
        `expected dpr (${handle.instance.dpr}) <= ${expectedMaxDpr}`
      );
      handle.destroy();
    } finally {
      env.restore();
    }
  }
});

test('AmbientMotionCanvas throttles redraws to 30 fps, caches aurora gradients, and avoids per-star rgba allocations', async () => {
  const { mountAmbientCanvas } = await import('../../lib/scene/ambient-canvas.js');
  const env = createAmbientEnv({ width: 1440, height: 900, dpr: 2 });
  try {
    const handle = mountAmbientCanvas();
    // 3 aurora gradients precomputed once inside #resize()
    assert.equal(env.stats.gradients, 3);

    // Verify exact 30 fps interval boundary (1000 / 30 ms):
    // First frame draws immediately; a frame 16ms later is skipped; a frame at 34ms draws.
    env.stepFrame(0);
    assert.equal(env.stats.clearRects, 1);
    env.stepFrame(16);
    assert.equal(env.stats.clearRects, 1, 'frame within 1000/30 ms must be skipped');
    env.stepFrame(34);
    assert.equal(env.stats.clearRects, 2, 'frame at >= 1000/30 ms must draw');

    // Step 120 frames at 60Hz (2 seconds total)
    const stepMs = 1000 / 60;
    for (let i = 1; i <= 120; i++) {
      env.stepFrame(34 + i * stepMs);
    }

    // At <= 30 fps over 2 seconds, total draws must stay capped well below 60Hz (120)
    const drawsInLoop = env.stats.clearRects - 2;
    assert.ok(
      drawsInLoop >= 40 && drawsInLoop <= 61,
      `expected <= 30 fps over 2s (40..61 draws), got ${drawsInLoop}`
    );

    // Aurora gradients are cached; only occasional shooting stars allocate gradients
    const extraGradients = env.stats.gradients - 3;
    const gradientsPerFrame = extraGradients / env.stats.clearRects;
    assert.ok(
      gradientsPerFrame <= 0.3,
      `expected <= 0.3 gradients/frame, got ${gradientsPerFrame.toFixed(3)}`
    );

    // Zero per-star, halo, constellation, or shooting-star-head rgba() string assignments
    assert.equal(env.stats.fillRgba, 0, 'star/halo fills must not allocate rgba() strings');
    assert.equal(env.stats.strokeRgba, 0, 'constellation strokes must not allocate rgba() strings');
    assert.equal(env.stats.lastGlobalAlpha, 1, 'ctx.globalAlpha must be reset to 1 after rendering');

    // Resizing rebuilds the 3 cached aurora gradients
    const gradsBeforeResize = env.stats.gradients;
    env.window.innerWidth = 1920;
    env.window.innerHeight = 1080;
    env.window.dispatchEvent(new Event('resize'));
    assert.equal(env.stats.gradients - gradsBeforeResize, 3);
    assert.ok(env.canvas.width * env.canvas.height <= 1600000);

    handle.destroy();
  } finally {
    env.restore();
  }
});

test('AmbientMotionCanvas honors reduced-motion, persists toggleMotion, and falls back safely when storage/matchMedia throw', async () => {
  const { mountAmbientCanvas } = await import('../../lib/scene/ambient-canvas.js');

  // 1. OS prefers-reduced-motion: reduce pauses animation and renders a single static frame
  {
    const env = createAmbientEnv({ reducedMotion: true });
    try {
      const handle = mountAmbientCanvas();
      assert.equal(env.frames.size, 0, 'reduced-motion must not schedule rAF');
      assert.equal(env.stats.clearRects, 1, 'reduced-motion renders a single static frame');

      // toggleMotion flips and persists localStorage.ambient_motion_disabled
      const running = handle.instance.toggleMotion();
      assert.equal(running, true);
      assert.equal(env.store.get('ambient_motion_disabled'), 'false');
      assert.equal(env.frames.size, 1);

      const runningAfterSecondToggle = handle.instance.toggleMotion();
      assert.equal(runningAfterSecondToggle, false);
      assert.equal(env.store.get('ambient_motion_disabled'), 'true');
      assert.equal(env.frames.size, 0);

      handle.destroy();
    } finally {
      env.restore();
    }
  }

  // 2. Restricted browser where localStorage and matchMedia throw falls back cleanly
  {
    const env = createAmbientEnv({ throwOnStorage: true, throwOnMatchMedia: true });
    try {
      const handle = mountAmbientCanvas();
      assert.equal(env.frames.size, 1, 'fallback should run standard motion without throwing');
      handle.destroy();
    } finally {
      env.restore();
    }
  }
});

test('AmbientMotionCanvas setRoutePaused composes with document.hidden and reduced-motion', async () => {
  const { mountAmbientCanvas, isAmbientCanvasOccludedRoute } = await import(
    '../../lib/scene/ambient-canvas.js'
  );

  // Verify occluded route matcher
  assert.equal(isAmbientCanvasOccludedRoute('/chat'), true);
  assert.equal(isAmbientCanvasOccludedRoute('/chat/session-123'), true);
  assert.equal(isAmbientCanvasOccludedRoute('/response-lab'), true);
  assert.equal(isAmbientCanvasOccludedRoute('/response-lab/compare'), true);
  assert.equal(isAmbientCanvasOccludedRoute('/admin'), true);
  assert.equal(isAmbientCanvasOccludedRoute('/admin/users'), true);

  assert.equal(isAmbientCanvasOccludedRoute('/'), false);
  assert.equal(isAmbientCanvasOccludedRoute('/chats'), false);
  assert.equal(isAmbientCanvasOccludedRoute('/auth'), false);
  assert.equal(isAmbientCanvasOccludedRoute('/characters/aria'), false);
  assert.equal(isAmbientCanvasOccludedRoute('/personas'), false);
  assert.equal(isAmbientCanvasOccludedRoute(null), false);

  const env = createAmbientEnv();
  try {
    // Mounting directly on an occluded route schedules zero rAF callbacks
    const handle = mountAmbientCanvas({ routePaused: true });
    assert.equal(env.frames.size, 0);
    assert.equal(env.stats.clearRects, 0);

    // Switching from /chat back to / while tab is hidden must keep canvas paused
    env.document.hidden = true;
    handle.instance.setRoutePaused(false);
    assert.equal(env.frames.size, 0, 'must stay paused while document.hidden is true');

    // Returning tab to foreground resumes animation now that route is active
    env.document.hidden = false;
    env.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(env.frames.size, 1, 'should resume once both visible and active route');

    // Navigating to /chat pauses animation immediately
    handle.instance.setRoutePaused(true);
    assert.equal(env.frames.size, 0);

    // OS reduced-motion toggle while on /chat must not render a wasted static frame
    const clearsBefore = env.stats.clearRects;
    env.emitMediaChange(true);
    assert.equal(env.stats.clearRects, clearsBefore);
    assert.equal(env.frames.size, 0);

    // Navigating back to / while reduced-motion is active renders one static frame and stays paused
    handle.instance.setRoutePaused(false);
    assert.equal(env.stats.clearRects, clearsBefore + 1);
    assert.equal(env.frames.size, 0);

    // Turning OS reduced-motion off while on / resumes rAF
    env.emitMediaChange(false);
    assert.equal(env.frames.size, 1);

    handle.destroy();
  } finally {
    env.restore();
  }
});

test('AmbientMotionCanvas responds to cai:display-quality-change and respects routePaused', async () => {
  const { mountAmbientCanvas } = await import('../../lib/scene/ambient-canvas.js');
  const env = createAmbientEnv({ width: 1920, height: 1080, dpr: 2 });
  try {
    const handle = mountAmbientCanvas();
    const balancedPixels = env.canvas.width * env.canvas.height;
    assert.ok(balancedPixels <= 1600000, `balanced pixels (${balancedPixels}) must be <= 1.6M`);

    // Switching to eco tightens backing pixel budget to <= 900K and 24 fps
    env.document.documentElement.dataset.renderQuality = 'eco';
    env.window.dispatchEvent(new Event('cai:display-quality-change'));
    const ecoPixels = env.canvas.width * env.canvas.height;
    assert.ok(ecoPixels <= 900000, `eco pixels (${ecoPixels}) must be <= 900K`);
    assert.ok(handle.instance.dpr <= 1.0, `eco dpr (${handle.instance.dpr}) must be <= 1.0`);

    // Switching to high expands backing pixel budget up to 4.0M
    env.document.documentElement.dataset.renderQuality = 'high';
    env.window.dispatchEvent(new Event('cai:display-quality-change'));
    const highPixels = env.canvas.width * env.canvas.height;
    assert.ok(highPixels > balancedPixels && highPixels <= 4000000);

    // Changing quality while reducedMotion + routePaused must not draw a static frame
    handle.instance.setRoutePaused(true);
    env.emitMediaChange(true);
    const clearsBefore = env.stats.clearRects;
    env.document.documentElement.dataset.renderQuality = 'balanced';
    env.window.dispatchEvent(new Event('cai:display-quality-change'));
    assert.equal(env.stats.clearRects, clearsBefore);

    handle.destroy();
  } finally {
    env.restore();
  }
});

test('UniverseRuntime wires usePathname to ambient canvas route pause state', () => {
  const source = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components/layout/universe-runtime.tsx'),
    'utf8'
  );
  assert.match(source, /usePathname/);
  assert.match(source, /isAmbientCanvasOccludedRoute/);
  assert.match(source, /setRoutePaused/);
});
