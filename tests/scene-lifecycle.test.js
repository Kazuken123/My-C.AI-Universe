import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const sceneDir = path.resolve(process.cwd(), 'nextjs-frontend/lib/scene');

function createBrowserGlobals({ readyState = 'complete' } = {}) {
  const listeners = { window: [], document: [] };
  const observers = [];
  const frames = new Map();
  let nextFrame = 0;

  class MockElement extends EventTarget {
    constructor(tag = 'div') {
      super();
      this.tagName = tag.toUpperCase();
      this.id = '';
      this.className = '';
      this.dataset = {};
      this.attributes = new Map();
      this.style = { cssText: '', width: '', transition: '', setProperty(k, v) { this[k] = v; } };
      this.children = [];
      this.isConnected = true;
      this.clientWidth = 1200;
      this.clientHeight = 800;
      this.offsetWidth = 100;
      this.classList = {
        _set: new Set(),
        add(...names) { names.forEach(n => this._set.add(n)); },
        remove(...names) { names.forEach(n => this._set.delete(n)); },
        toggle(name, force) {
          const on = force === undefined ? !this._set.has(name) : Boolean(force);
          if (on) this._set.add(name);
          else this._set.delete(name);
          return on;
        },
        contains(name) { return this._set.has(name); },
      };
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    hasAttribute(name) { return this.attributes.has(name); }
    prepend(el) { this.children.unshift(el); }
    querySelector(selector) {
      if (selector === '.top-loading-bar-progress') {
        if (!this._progress) this._progress = new MockElement('div');
        return this._progress;
      }
      return null;
    }
    querySelectorAll() { return []; }
    closest() { return null; }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    getContext(kind) {
      if (kind === '2d') {
        return {
          setTransform() {},
          clearRect() {},
          save() {},
          restore() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
          fill() {},
          stroke() {},
          arc() {},
          createLinearGradient() { return { addColorStop() {} }; },
        };
      }
      return null;
    }
  }

  class MockObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, options) {
      this.target = target;
      this.options = options;
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  function wrapEventTarget(target, bucket) {
    const origAdd = target.addEventListener.bind(target);
    target.addEventListener = (type, listener, options) => {
      const record = { type, listener, options, aborted: false };
      bucket.push(record);
      if (options && typeof options === 'object' && options.signal) {
        options.signal.addEventListener('abort', () => { record.aborted = true; }, { once: true });
      }
      return origAdd(type, listener, options);
    };
  }

  const elementsById = new Map();
  const doc = new MockElement('document');
  doc.readyState = readyState;
  doc.hidden = false;
  doc.documentElement = new MockElement('html');
  doc.body = new MockElement('body');
  doc.getElementById = id => elementsById.get(id) || null;
  doc.createElement = tag => {
    const el = new MockElement(tag);
    Object.defineProperty(el, 'id', {
      get() { return el._id || ''; },
      set(v) { el._id = v; if (v) elementsById.set(v, el); },
    });
    return el;
  };
  doc.querySelector = () => null;
  doc.querySelectorAll = () => [];
  wrapEventTarget(doc, listeners.document);

  const win = new EventTarget();
  win.innerWidth = 1200;
  win.innerHeight = 800;
  win.devicePixelRatio = 1;
  win.location = { href: 'http://localhost:3000/', origin: 'http://localhost:3000', pathname: '/', search: '' };
  win.matchMedia = () => ({ matches: false, addEventListener() {} });
  win.IntersectionObserver = MockObserver;
  wrapEventTarget(win, listeners.window);

  const localStorage = {
    _map: new Map(),
    getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
    setItem(k, v) { this._map.set(k, String(v)); },
    removeItem(k) { this._map.delete(k); },
  };

  const raf = callback => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  };
  const caf = id => { frames.delete(id); };

  return {
    window: win,
    document: doc,
    localStorage,
    MutationObserver: MockObserver,
    ResizeObserver: MockObserver,
    IntersectionObserver: MockObserver,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    listeners,
    observers,
    frames,
    MockElement,
  };
}

function installGlobals(env) {
  const keys = [
    'window',
    'document',
    'localStorage',
    'MutationObserver',
    'ResizeObserver',
    'IntersectionObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ];
  const previous = new Map();
  for (const key of keys) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value: env[key], configurable: true, writable: true });
  }
  return () => {
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  };
}

test('importing all four scene modules with browser globals causes zero side effects', async () => {
  const env = createBrowserGlobals({ readyState: 'loading' });
  const restore = installGlobals(env);
  try {
    const cacheBust = `?import-check=${Date.now()}-${Math.random()}`;
    for (const file of ['universe-scene.js', 'orbit-motion.js', 'ambient-canvas.js', 'loading-bar.js']) {
      await import(pathToFileURL(path.join(sceneDir, file)).href + cacheBust);
    }

    assert.equal(env.observers.length, 0, 'importing scene modules must register zero MutationObservers');
    assert.equal(env.listeners.window.length, 0, 'importing scene modules must attach zero window listeners');
    assert.equal(env.listeners.document.length, 0, 'importing scene modules must attach zero document listeners');
    assert.equal(env.frames.size, 0, 'importing scene modules must schedule zero requestAnimationFrame callbacks');
    assert.equal(env.window.__universeScenes, undefined);
    assert.equal(env.window.__orbitMotion, undefined);
    assert.equal(env.window.ambientCanvas, undefined);
    assert.equal(env.window.LoadingBar, undefined);
  } finally {
    restore();
  }
});

test('initUniverseScenes returns a non-null handle and destroy tears down observers, frames, scenes, and guard', async () => {
  const env = createBrowserGlobals();
  const restore = installGlobals(env);
  try {
    const { initUniverseScenes } = await import(pathToFileURL(path.join(sceneDir, 'universe-scene.js')).href);
    const handle = initUniverseScenes(env);
    assert.ok(handle && typeof handle.destroy === 'function', 'initUniverseScenes must return a non-null handle');
    assert.equal(env.window.__universeScenes, true);
    assert.equal(env.observers.length, 1);

    // Queue a pending scan frame before destroy to ensure it is cancelled.
    env.observers[0].callback([{ addedNodes: [{}], removedNodes: [] }]);
    assert.equal(env.frames.size, 1);

    handle.destroy();
    assert.equal(env.observers[0].disconnected, true);
    assert.equal(env.frames.size, 0);
    assert.equal(env.window.__universeScenes, undefined);
  } finally {
    restore();
  }
});

test('AmbientMotionCanvas attaches listeners via AbortController and ignores visibilitychange/resize after destroy', async () => {
  const env = createBrowserGlobals();
  const restore = installGlobals(env);
  try {
    const { mountAmbientCanvas } = await import(pathToFileURL(path.join(sceneDir, 'ambient-canvas.js')).href);
    const handle = mountAmbientCanvas();
    assert.ok(handle.instance);
    assert.equal(env.window.ambientCanvas, handle.instance);
    assert.equal(env.frames.size, 1);
    assert.ok(env.listeners.window.some(l => l.type === 'resize' && l.options?.signal));
    assert.ok(env.listeners.document.some(l => l.type === 'visibilitychange' && l.options?.signal));

    handle.destroy();
    assert.equal(env.frames.size, 0);
    assert.equal(env.window.ambientCanvas, undefined);
    assert.ok(env.listeners.window.every(l => l.aborted));
    assert.ok(env.listeners.document.every(l => l.aborted));

    // Simulate tab returning to foreground and window resize after destroy.
    env.document.hidden = false;
    env.document.dispatchEvent(new Event('visibilitychange'));
    env.window.dispatchEvent(new Event('resize'));
    handle.instance.forceStart();
    handle.instance.resume();
    assert.equal(env.frames.size, 0, 'destroyed AmbientMotionCanvas must schedule zero RAF callbacks');
  } finally {
    restore();
  }
});

test('TopLoadingBar attaches all six global listeners via AbortController and ignores events after destroy', async () => {
  const env = createBrowserGlobals({ readyState: 'loading' });
  const restore = installGlobals(env);
  try {
    const { mountLoadingBar } = await import(pathToFileURL(path.join(sceneDir, 'loading-bar.js')).href);
    const handle = mountLoadingBar();
    const { instance } = handle;
    assert.equal(env.window.LoadingBar, instance);

    const docTypes = env.listeners.document.map(l => l.type);
    const winTypes = env.listeners.window.map(l => l.type);
    for (const type of ['click', 'submit', 'visibilitychange']) {
      assert.ok(docTypes.includes(type), `expected document ${type} listener`);
    }
    for (const type of ['pageshow', 'focus', 'load']) {
      assert.ok(winTypes.includes(type), `expected window ${type} listener`);
    }
    assert.ok(env.listeners.document.every(l => l.options?.signal));
    assert.ok(env.listeners.window.every(l => l.options?.signal));

    let callsAfterDestroy = 0;
    const origStart = instance.start.bind(instance);
    const origDone = instance.done.bind(instance);

    handle.destroy();
    assert.equal(env.window.LoadingBar, undefined);
    assert.equal(instance.trickleTimer, null);
    assert.equal(instance.safetyTimeout, null);
    assert.equal(instance.finishTimeout, null);
    assert.equal(instance.resetTimeout, null);
    assert.ok(env.listeners.document.every(l => l.aborted));
    assert.ok(env.listeners.window.every(l => l.aborted));

    instance.start = (...args) => { callsAfterDestroy++; return origStart(...args); };
    instance.done = (...args) => { callsAfterDestroy++; return origDone(...args); };

    const anchor = {
      target: '',
      href: 'http://localhost:3000/chat',
      hasAttribute: () => false,
      getAttribute: name => (name === 'href' ? '/chat' : null),
    };
    const clickEvent = new Event('click');
    clickEvent.button = 0;
    Object.defineProperty(clickEvent, 'target', { value: { closest: () => anchor }, configurable: true });
    const submitEvent = new Event('submit');
    Object.defineProperty(submitEvent, 'target', { value: { target: '' }, configurable: true });
    const pageshowEvent = Object.assign(new Event('pageshow'), { persisted: true });

    env.document.dispatchEvent(clickEvent);
    env.document.dispatchEvent(submitEvent);
    env.window.dispatchEvent(pageshowEvent);
    env.window.dispatchEvent(new Event('focus'));
    env.document.hidden = false;
    env.document.dispatchEvent(new Event('visibilitychange'));
    env.window.dispatchEvent(new Event('load'));

    assert.equal(callsAfterDestroy, 0, 'destroyed TopLoadingBar must trigger zero methods on subsequent global events');
    assert.equal(instance.trickleTimer, null);
    assert.equal(instance.safetyTimeout, null);
  } finally {
    restore();
  }
});

test('OrbitHero owns its WebGL host exclusively without competing with initUniverseScenes', async () => {
  const orbitHeroSrc = readFileSync(new URL('../nextjs-frontend/components/characters/orbit-hero.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(orbitHeroSrc, /data-universe-scene/, 'OrbitHero must not carry data-universe-scene');
  assert.match(orbitHeroSrc, /mountUniverseScene\(host\)/, 'OrbitHero must still mount via mountUniverseScene(host)');

  const loadingSrc = readFileSync(new URL('../nextjs-frontend/app/(discover)/loading.tsx', import.meta.url), 'utf8');
  assert.match(loadingSrc, /className="universe-scene" data-universe-scene/, 'Discover loading placeholder must retain data-universe-scene');

  const env = createBrowserGlobals();
  const restore = installGlobals(env);
  try {
    const { mountUniverseScene, initUniverseScenes } = await import(pathToFileURL(path.join(sceneDir, 'universe-scene.js')).href);
    const host = new env.MockElement('div');
    const canvas = new env.MockElement('canvas');
    let contextRequests = 0;
    canvas.getContext = () => { contextRequests++; return null; };
    host.querySelector = selector => (selector === 'canvas' ? canvas : null);

    // Since OrbitHero no longer carries data-universe-scene, querySelectorAll('[data-universe-scene]') does not return host.
    env.document.querySelectorAll = () => [];

    const scenesHandle = initUniverseScenes(env);
    const heroHandle = mountUniverseScene(host, env);
    assert.equal(contextRequests, 1, 'only OrbitHero should mount the host controller');
    assert.equal(heroHandle.getState().disposed, false);

    // Tearing down initUniverseScenes must not destroy OrbitHero's scene.
    scenesHandle.destroy();
    assert.equal(heroHandle.getState().disposed, false);

    // Unmounting OrbitHero destroys its own scene cleanly.
    heroHandle.destroy();
    assert.equal(heroHandle.getState().disposed, true);
  } finally {
    restore();
  }
});

test('UniverseRuntime StrictMode mount -> unmount -> remount cleanly tears down and remounts all four modules', async () => {
  const env = createBrowserGlobals();
  const restore = installGlobals(env);
  try {
    const { initOrbitMotion } = await import(pathToFileURL(path.join(sceneDir, 'orbit-motion.js')).href);
    const { mountAmbientCanvas } = await import(pathToFileURL(path.join(sceneDir, 'ambient-canvas.js')).href);
    const { mountLoadingBar } = await import(pathToFileURL(path.join(sceneDir, 'loading-bar.js')).href);
    const { initUniverseScenes } = await import(pathToFileURL(path.join(sceneDir, 'universe-scene.js')).href);

    function mountAll() {
      const motion = initOrbitMotion(env);
      const ambient = mountAmbientCanvas();
      const bar = mountLoadingBar();
      const scenes = initUniverseScenes(env);
      return { motion, ambient, bar, scenes };
    }

    const first = mountAll();
    assert.ok(first.motion && first.ambient && first.bar && first.scenes);
    assert.equal(typeof env.window.orbitViewTransition, 'function');
    assert.equal(env.window.ambientCanvas, first.ambient.instance);
    assert.equal(env.window.LoadingBar, first.bar.instance);
    assert.equal(env.window.__universeScenes, true);

    // First unmount (React StrictMode cleanup)
    first.motion.destroy();
    first.ambient.destroy();
    first.bar.destroy();
    first.scenes.destroy();

    assert.equal(env.window.__orbitMotion, undefined);
    assert.equal(env.window.ambientCanvas, undefined);
    assert.equal(env.window.LoadingBar, undefined);
    assert.equal(env.window.__universeScenes, undefined);
    assert.equal(env.frames.size, 0);
    assert.ok(env.observers.every(o => o.disconnected));

    // Second mount (React StrictMode remount)
    const second = mountAll();
    assert.ok(second.motion && second.ambient && second.bar && second.scenes);
    assert.notEqual(second.motion, first.motion);
    assert.notEqual(second.ambient.instance, first.ambient.instance);
    assert.notEqual(second.bar.instance, first.bar.instance);
    assert.notEqual(second.scenes, first.scenes);
    assert.equal(env.window.ambientCanvas, second.ambient.instance);
    assert.equal(env.window.LoadingBar, second.bar.instance);
    assert.equal(env.window.__universeScenes, true);

    // Final unmount
    second.motion.destroy();
    second.ambient.destroy();
    second.bar.destroy();
    second.scenes.destroy();

    assert.equal(env.window.__orbitMotion, undefined);
    assert.equal(env.window.ambientCanvas, undefined);
    assert.equal(env.window.LoadingBar, undefined);
    assert.equal(env.window.__universeScenes, undefined);
    assert.equal(env.frames.size, 0);
    assert.ok(env.observers.every(o => o.disconnected));
  } finally {
    restore();
  }
});
