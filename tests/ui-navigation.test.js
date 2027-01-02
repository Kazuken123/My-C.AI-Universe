import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  nextSceneSpark,
  sceneSparkHref,
  bindSceneSpark,
  orbitScrollTimelinesSupported,
  createUniverseControls,
  initOrbitMotion,
} from '../nextjs-frontend/lib/scene/orbit-motion.js';

function harness({ withIsland = false, withRail = false, withCapsule = false, withDock = false } = {}) {
  let nextId = 1;
  const timers = new Map();
  const frames = new Map();
  const observations = [];
  let document;

  class Element {
    constructor() {
      this.listeners = new Map();
      this.attributes = new Map();
      this.selectors = new Map();
      this.children = [];
      this.dataset = {};
      this.isConnected = true;
      this.hidden = false;
      this.inert = false;
      this.scrollLeft = 0;
      this.style = { setProperty: (key, value) => { this.style[key] = value; } };
      const classes = new Set();
      this.classList = {
        toggle: (value, enabled) => enabled ? classes.add(value) : classes.delete(value),
        add: value => classes.add(value),
        remove: value => classes.delete(value),
        contains: value => classes.has(value),
      };
    }
    addEventListener(type, handler, options = {}) {
      const handlers = this.listeners.get(type) || new Set();
      handlers.add(handler);
      this.listeners.set(type, handlers);
      options.signal?.addEventListener('abort', () => handlers.delete(handler), { once: true });
    }
    fire(type, fields = {}) {
      const event = { type, target: this, preventDefault() { this.defaultPrevented = true; }, ...fields };
      for (const handler of this.listeners.get(type) || []) handler(event);
      return event;
    }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    hasAttribute(key) { return this.attributes.has(key); }
    querySelector(selector) { return this.selectors.get(selector) || null; }
    querySelectorAll() { return this.children; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    matches(selector) { return selector === ':hover' ? Boolean(this.hovered) : Boolean(this.focusVisible); }
    closest() { return null; }
    focus() { document.activeElement = this; }
    scrollTo({ left, behavior }) {
      if (behavior !== undefined) this.lastScrollBehavior = behavior;
      this.scrollLeft = Math.max(0, Math.min(left, this.scrollWidth - this.clientWidth));
      this.fire('scroll');
    }
    scrollBy({ left, behavior }) {
      this.lastScrollBehavior = behavior;
      this.scrollTo({ left: this.scrollLeft + left });
    }
  }

  const island = new Element();
  const trigger = new Element();
  const menu = new Element();
  const link = new Element();
  trigger.offsetHeight = 46;
  if (withCapsule) { const capsule = new Element(); capsule.offsetHeight = 58; island.selectors.set('.island-capsule', capsule); }
  menu.scrollHeight = 300;
  menu.hidden = true;
  menu.children = [link];
  menu.selectors.set('button, textarea, select, a', link);
  island.children = [trigger, menu];
  island.selectors.set('.island-trigger', trigger);
  island.selectors.set('.island-menu', menu);

  const rail = new Element();
  const track = new Element();
  const previous = new Element();
  const next = new Element();
  const status = new Element();
  track.clientWidth = 420;
  track.scrollWidth = 1250;
  track.getBoundingClientRect = () => ({ left: 0, right: 420 });
  track.children = Array.from({ length: 6 }, (_, index) => {
    const card = new Element();
    card.getBoundingClientRect = () => ({
      left: index * 210 - track.scrollLeft,
      right: index * 210 + 200 - track.scrollLeft,
      width: 200,
    });
    return card;
  });
  rail.selectors.set('.character-track', track);
  rail.selectors.set('[data-rail-prev]', previous);
  rail.selectors.set('[data-rail-next]', next);
  rail.selectors.set('[data-rail-status]', status);
  document = new Element();
  document.documentElement = { dataset: { orbitMotion: 'running' } };
  document.getElementById = () => null;
  document.querySelectorAll = selector => selector === '[data-universe-island]' ? (withIsland && island.isConnected ? [island] : []) : (withRail && rail.isConnected ? [rail] : []);
  const Observer = class {
    constructor(callback) { this.callback = callback; observations.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  };
  if (withDock) {
    const header = { getBoundingClientRect: () => ({ bottom: 70 }) };
    const nav = { getBoundingClientRect: () => ({ bottom: 132 }) };
    document.querySelector = selector => selector === '.mobile-header' ? header
      : selector.includes('atlas-discover-mode-toggle') ? nav : null;
    document.defaultView = Object.assign(new Element(), {
      ResizeObserver: Observer, MutationObserver: Observer, scrollY: 0, innerHeight: 844,
      matchMedia: () => ({ matches: true }), queueMicrotask: fn => fn(),
    });
    island.setAttribute('data-scene-spark', '');
    island.ownerDocument = document;
    island.parentElement = new Element();
    island.parentElement.getBoundingClientRect = () => ({ left: 20, width: 350 });
    island.getBoundingClientRect = () => ({ left: 212, bottom: 110 });
    island.getAnimations = () => [];
  }
  const scan = createUniverseControls({
    document, AbortController, ResizeObserver: Observer, MutationObserver: Observer,
    getComputedStyle: () => ({ maxHeight: '600px', columnGap: '10px' }),
    requestAnimationFrame: callback => { const id = nextId++; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: callback => { const id = nextId++; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
    queueMicrotask: callback => callback(),
  });
  const drain = collection => {
    while (collection.size) {
      const pending = [...collection.values()];
      collection.clear();
      pending.forEach(callback => callback());
    }
  };
  const flush = () => { drain(frames); drain(timers); };
  scan();
  return { island, trigger, menu, link, rail, track, previous, next, status, document, observations, scan, flush, Element };
}

test('Spark measures the mode switch, keeps a return band and freezes during interaction', () => {
  const h = harness({ withIsland: true, withDock: true });
  const at = y => {
    h.scan.updateDock(h.island, y);
    return h.island.classList.contains('is-docked');
  };
  assert.equal(at(61), false);
  assert.equal(at(62), true);
  assert.equal(at(47), true);
  assert.equal(at(46), false);
  h.island.fire('pointerdown', { pointerId: 4 });
  assert.equal(at(100), false);
  h.document.fire('pointercancel', { pointerId: 4 });
  assert.equal(at(100), true);
  h.document.fire('compositionstart');
  assert.equal(at(0), true);
  h.document.fire('compositionend');
  h.trigger.fire('click');
  assert.equal(h.island.style['--panel-space'], '718px');
  assert.equal(h.island.style['--panel-left'], '-192px');
  assert.equal(at(0), true);
  h.island.fire('keydown', { key: 'Escape' });
  assert.equal(at(0), true);
  h.document.activeElement = null;
  h.document.fire('focusout');
  assert.equal(at(0), false);
  // Focus Spark at top, press Escape, then scroll past crossing: collapsed trigger must dock out of search path while keeping focus.
  h.trigger.focus();
  h.island.fire('keydown', { key: 'Escape' });
  assert.equal(h.document.activeElement, h.trigger);
  assert.equal(at(0), false);
  assert.equal(at(90), true);
  assert.equal(at(120), true);
  assert.equal(h.document.activeElement, h.trigger);
  h.document.activeElement = null;
  h.document.fire('focusout');
  assert.equal(at(0), false);
  h.scan.destroy();
  assert.equal(at(100), false);
});

test('island expands on mouse hover and closes after pointer departure', () => {
  const h = harness({ withIsland: true });
  h.island.fire('pointerenter', { pointerType: 'mouse' });
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.inert, false);
  assert.equal(h.island.classList.contains('is-open'), true);
  h.island.fire('pointerleave');
  h.flush();
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(h.menu.inert, true);
  assert.equal(h.menu.hidden, true);
});

test('tap pins the island; Escape closes it and returns keyboard focus', () => {
  const h = harness({ withIsland: true });
  h.trigger.fire('click');
  h.island.fire('pointerleave');
  h.flush();
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
  h.island.fire('keydown', { key: 'Escape' });
  h.flush();
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(h.document.activeElement, h.trigger);
});

test('keyboard can enter island controls and an outside click dismisses them', () => {
  const h = harness({ withIsland: true });
  h.island.fire('keydown', { key: 'ArrowDown', target: h.trigger });
  assert.equal(h.document.activeElement, h.link);
  h.document.fire('pointerdown', { target: new h.Element() });
  h.flush();
  assert.equal(h.menu.hidden, true);
});

test('carousel advances by visible cards and hides arrows at its boundaries', () => {
  const h = harness({ withRail: true });
  h.flush();
  assert.equal(h.previous.hidden, true);
  assert.equal(h.next.hidden, false);
  assert.equal(h.status.textContent, 'Characters 1\u20132 of 6');
  h.next.fire('click');
  assert.equal(h.rail.classList.contains('is-swiping'), true);
  assert.equal(h.rail.dataset.swipeDir, 'next');
  assert.match(fs.readFileSync(new URL('../nextjs-frontend/lib/scene/orbit-motion.js', import.meta.url), 'utf8'), /--swipe-order/);
  h.flush();
  assert.equal(h.rail.classList.contains('is-swiping'), false);
  assert.equal(h.track.scrollLeft, 420);
  assert.equal(h.status.textContent, 'Characters 3\u20134 of 6');
  assert.equal(h.previous.hidden, false);
  h.previous.fire('click');
  assert.equal(h.rail.classList.contains('is-swiping'), true);
  assert.equal(h.rail.dataset.swipeDir, 'prev');
  h.flush();
  assert.equal(h.rail.classList.contains('is-swiping'), false);
  h.track.fire('keydown', { key: 'End' });
  h.flush();
  assert.equal(h.track.scrollLeft, 830);
  assert.equal(h.next.hidden, true);
  h.track.fire('keydown', { key: 'Home' });
  h.flush();
  assert.equal(h.previous.hidden, true);
});

test('carousel respects orbitMotion pause state, jumps immediately on End/Home, and handles loading, resize and cleanup', () => {
  const h = harness({ withRail: true });
  h.document.documentElement.dataset.orbitMotion = 'paused';
  h.next.fire('click');
  assert.equal(h.track.lastScrollBehavior, 'instant');
  assert.equal(h.rail.classList.contains('is-swiping'), false);
  h.track.fire('keydown', { key: 'End' });
  assert.equal(h.track.lastScrollBehavior, 'instant');
  assert.equal(h.track.scrollLeft, 830);
  h.track.fire('keydown', { key: 'Home' });
  assert.equal(h.track.lastScrollBehavior, 'instant');
  assert.equal(h.track.scrollLeft, 0);
  h.document.documentElement.dataset.orbitMotion = 'running';
  h.next.fire('click');
  assert.equal(h.track.lastScrollBehavior, 'smooth');
  h.track.setAttribute('aria-busy', 'true');
  h.observations.forEach(observer => observer.callback());
  h.flush();
  assert.equal(h.previous.hidden, true);
  assert.equal(h.next.hidden, true);
  h.track.setAttribute('aria-busy', 'false');
  h.track.clientWidth = 1400;
  h.observations.forEach(observer => observer.callback());
  h.flush();
  assert.equal(h.next.hidden, true);
  h.rail.isConnected = false;
  h.scan();
  assert.equal(h.observations.every(observer => observer.disconnected), true);
});

test('expanded island uses a fixed panel width and clamps height to the viewport', () => {
  const h = harness({ withIsland: true, withCapsule: true });
  h.island.fire('pointerenter', { pointerType: 'mouse' });
  assert.equal(h.island.style['--island-height'], '348px');
  h.menu.scrollHeight = 900;
  h.observations[0].callback();
  h.flush();
  assert.equal(h.island.style['--island-height'], '648px');
});

test('touch pins the island; starting a scene closes it and detached islands release handlers', () => {
  const h = harness({ withIsland: true, withCapsule: true });
  h.island.fire('pointerenter', { pointerType: 'touch' });
  assert.equal(h.island.classList.contains('is-open'), false);
  h.trigger.fire('click');
  const navigation = new h.Element();
  navigation.closest = () => ({ getAttribute: () => null });
  h.menu.fire('click', { target: navigation });
  h.flush();
  assert.equal(h.menu.hidden, true);
  h.island.isConnected = false;
  h.scan();
  assert.equal(h.observations[0].disconnected, true);
  assert.equal(h.trigger.listeners.get('click').size, 0);
});

test('scene moods reroll without immediately repeating and encode draft URLs safely', () => {
  const first = nextSceneSpark('mystery', -1, () => 0);
  const next = nextSceneSpark('mystery', 0, () => 0);
  assert.notEqual(first.text, next.text);
  assert.match(first.text, /letter/);
  const href = sceneSparkHref('/chat/', 'name/&?', 'Keep <this> & that?');
  const url = new URL(href, 'https://example.test');
  assert.equal(url.pathname, '/chat/name%2F%26%3F');
  assert.equal(url.searchParams.get('opener'), 'Keep <this> & that?');
  const staticHref = sceneSparkHref('/chat.html', 'char&1', 'hello');
  assert.equal(new URL(staticHref, 'https://example.test').searchParams.get('id'), 'char&1');
  assert.equal(sceneSparkHref('/chat/', 'char', '   '), '');
  assert.equal(sceneSparkHref('https://external.test', 'char', 'hello'), '');
});

test('orbit motion honors OS reduced-motion on init and live media query changes', () => {
  const listeners = new Set();
  const preference = {
    matches: true,
    addEventListener(type, fn) { if (type === 'change') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'change') listeners.delete(fn); },
  };
  const document = {
    readyState: 'complete', documentElement: { dataset: {} },
    body: {}, querySelectorAll: () => [], addEventListener() {},
  };
  const win = { addEventListener() {}, removeEventListener() {}, matchMedia: () => preference };
  const motion = initOrbitMotion({
    document, window: win,
    MutationObserver: class { observe() {} disconnect() {} }, requestAnimationFrame() { return 1; },
  });
  assert.equal(document.documentElement.dataset.orbitMotion, 'paused');

  preference.matches = false;
  for (const fn of listeners) fn({ matches: false });
  assert.equal(document.documentElement.dataset.orbitMotion, 'running');

  motion.destroy();
  win.__motionController?.destroy?.();
});

test('Scene Spark uses loaded characters, edits a draft, handles copy failure and cleans up', async () => {
  class Control {
    constructor() { this.listeners = {}; this.attributes = {}; this.dataset = {}; this.value = ''; this.children = []; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    setAttribute(key, value) { this.attributes[key] = value; }
    getAttribute(key) { return this.attributes[key] || null; }
    querySelector(selector) { return this.selectors?.[selector] || null; }
    querySelectorAll() { return this.children; }
    replaceChildren(...children) { this.children = children; this.value = ''; }
    append(child) { this.children.push(child); }
    focus() { this.focused = true; }
    select() { this.selected = true; }
  }
  const island = new Control(), prompt = new Control(), select = new Control(), start = new Control(), status = new Control(), reroll = new Control(), copy = new Control(), grid = new Control();
  const label = new Control();
  start.selectors = { span: label };
  prompt.value = 'Opening draft';
  island.dataset.chatBase = '/chat/';
  island.selectors = { '[data-spark-prompt]': prompt, '[data-spark-character]': select, '[data-spark-start]': start, '[data-spark-status]': status, '[data-spark-reroll]': reroll, '[data-spark-copy]': copy };
  const cozy = new Control(), mystery = new Control();
  cozy.dataset.sparkMood = 'cozy'; mystery.dataset.sparkMood = 'mystery'; island.children = [cozy, mystery];
  const card = new Control(), name = new Control();
  card.dataset.charCard = 'character-1'; name.textContent = 'Character One'; card.selectors = { '.cai-card-name': name }; grid.children = [card];
  let onMutation, disconnected = false;
  const cleanup = bindSceneSpark(island, new AbortController().signal, {
    navigator: { clipboard: { async writeText() { throw Error('clipboard unavailable'); } } },
    document: { getElementById: () => grid, createElement: () => new Control() },
    MutationObserver: class { constructor(callback) { onMutation = callback; } observe() {} disconnect() { disconnected = true; } },
  });
  assert.equal(select.children.length, 2);
  select.value = 'character-1'; select.listeners.change();
  assert.equal(label.textContent, 'Use this scene');
  assert.equal(new URL(start.href, 'https://example.test').searchParams.get('opener'), 'Opening draft');
  prompt.value = 'My custom opener'; prompt.listeners.input();
  assert.equal(new URL(start.href, 'https://example.test').searchParams.get('opener'), 'My custom opener');
  mystery.listeners.click();
  assert.equal(mystery.attributes['aria-pressed'], 'true');
  assert.equal(cozy.attributes['aria-pressed'], 'false');
  const before = prompt.value; reroll.listeners.click(); assert.notEqual(prompt.value, before);
  await copy.listeners.click();
  assert.equal(prompt.selected, true);
  assert.match(status.textContent, /manual copying/);
  prompt.value = ' '; prompt.listeners.input();
  let prevented = false;
  start.listeners.click({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  grid.children = []; onMutation();
  assert.equal(select.disabled, true);
  assert.equal(start.href, '#character-roster');
  cleanup(); assert.equal(disconnected, true);
});

test('pointer return during the closing morph cancels the hide timer', () => {
  const h = harness({ withIsland: true });
  h.trigger.fire('click');
  h.island.fire('keydown', { key: 'Escape' });
  h.island.fire('pointerenter', { pointerType: 'mouse' });
  h.flush();
  assert.equal(h.menu.hidden, false);
  assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
});

test('shared Orbit styles use single-source shims and no Next public/js mirrors remain', () => {
  for (const name of ['orbit', 'atlas', 'atlas-chat', 'atlas-scene', 'atlas-motion']) {
    const nextCss = fs.readFileSync(new URL(`../nextjs-frontend/app/${name}.css`, import.meta.url), 'utf8').trim();
    assert.equal(nextCss, `@import '../styles/${name}.css';`);
    assert.equal(fs.existsSync(new URL(`../nextjs-frontend/styles/${name}.css`, import.meta.url)), true);
  }
  for (const file of ['ambient-canvas.js', 'loading-bar.js', 'orbit-motion.js', 'universe-scene.js']) {
    assert.equal(fs.existsSync(new URL(`../nextjs-frontend/public/js/${file}`, import.meta.url)), false);
  }
});

test('Scene Spark preserves canonical Express query routes and encoded Next paths', () => {
  for (const base of ['/chat', '/chat.html', '/chat/']) {
    const href = sceneSparkHref(base, 'character/&?', '  An opening & a question?  ');
    const url = new URL(href, 'https://example.test');
    assert.equal(url.pathname, base === '/chat/' ? '/chat/character%2F%26%3F' : '/chat');
    assert.equal(url.searchParams.get('opener'), 'An opening & a question?');
    if (base !== '/chat/') assert.equal(url.searchParams.get('id'), 'character/&?');
  }
});

test('orbit motion clears legacy non-higgsfield themes and removes theme toggle controls', () => {
  const fullSource = fs.readFileSync(new URL('../nextjs-frontend/lib/scene/orbit-motion.js', import.meta.url), 'utf8');
  assert.doesNotMatch(fullSource, /createAtmosphereControls|data-atmosphere-toggle/);
  for (const legacyTheme of ['era-day', 'vanguard', 'editorial', 'telemetry']) {
    let removedKey = null;
    const document = {
      readyState: 'complete',
      documentElement: { dataset: { theme: legacyTheme } },
      body: {},
      querySelectorAll: () => [],
      addEventListener() {},
    };
    const motion = initOrbitMotion({
      document,
      window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
      localStorage: {
        getItem: key => (key === 'cai_skill_theme' ? legacyTheme : null),
        removeItem: key => { if (key === 'cai_skill_theme') removedKey = key; },
      },
      MutationObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame() { return 1; },
    });
    assert.equal(document.documentElement.dataset.theme, 'higgsfield');
    assert.equal(removedKey, 'cai_skill_theme');
    motion.destroy();
  }
});

test('scroll updates run regardless of native timeline support and CSS enables scroll timelines', () => {
  assert.equal(typeof orbitScrollTimelinesSupported, 'function');
  const source = fs.readFileSync(new URL('../nextjs-frontend/lib/scene/orbit-motion.js', import.meta.url), 'utf8');
  assert.match(source, /window\.addEventListener\('scroll', queueScrollUpdate/);
  assert.match(source, /'--orbit-parallax'/);
  const css = fs.readFileSync(new URL('../nextjs-frontend/styles/orbit.css', import.meta.url), 'utf8');
  assert.match(css, /@supports \(\(animation-timeline: view\(\)\) and \(animation-range: entry\)\)/);
  assert.match(css, /animation-timeline: scroll\(block nearest\)/);
  assert.match(css, /animation-timeline: view\(\)/);
  assert.match(css, /animation-timeline: view\(inline\)/);
});

test('single-mode higgsfield theme removes extra theme rules and toggle buttons', () => {
  const forbiddenThemeRe = /\[data-theme="(era-day|vanguard|editorial|telemetry)"\]/;
  for (const file of [
    'nextjs-frontend/styles/orbit.css',
    'nextjs-frontend/app/orbit.css',
    'nextjs-frontend/styles/chat.css',
    'nextjs-frontend/app/chat.css',
    'nextjs-frontend/styles/base.css',
    'nextjs-frontend/app/base.css',
    'nextjs-frontend/styles/dashboard.css',
    'nextjs-frontend/app/dashboard.css',
    'nextjs-frontend/styles/auth.css',
    'nextjs-frontend/styles/personas.css',
    'nextjs-frontend/app/personas.css',
    'nextjs-frontend/app/globals.css',
  ]) {
    const css = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(css, forbiddenThemeRe, `${file} must not contain removed themes`);
  }
  const chat = fs.readFileSync(new URL('../nextjs-frontend/styles/chat.css', import.meta.url), 'utf8');
  assert.ok(chat.includes('.era-chat-drawer { transform: none; }'));
  for (const html of [
    'nextjs-frontend/app/layout.tsx',
    'nextjs-frontend/components/layout/shell-layout.tsx',
    'nextjs-frontend/components/layout/sidebar.tsx',
    'nextjs-frontend/components/layout/mobile-header.tsx',
  ]) {
    const src = fs.readFileSync(new URL('../' + html, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /themeToggleBtn|mobileThemeBtn|handleCycleTheme|onCycleTheme/, `${html} must not contain theme toggle buttons`);
  }
});

test('initOrbitMotion cleanly remounts after destroy (StrictMode lifecycle)', () => {
  const document = {
    readyState: 'complete',
    documentElement: { dataset: {}, classList: { toggle() {} } },
    body: {},
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const win = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const env = {
    document,
    window: win,
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
  };
  const first = initOrbitMotion(env);
  assert.equal(win.__orbitMotion, first);
  first.destroy();
  assert.equal(win.__orbitMotion, undefined);
  const second = initOrbitMotion(env);
  assert.notEqual(second, first);
  assert.equal(win.__orbitMotion, second);
  second.destroy();
});
