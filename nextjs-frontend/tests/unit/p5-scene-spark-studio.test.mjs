import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import * as formA11yMod from '../../lib/form-a11y.ts';
import * as routesMod from '../../lib/routes.ts';
import * as resilienceMod from '../../lib/client-resilience.ts';
import * as authMod from '../../lib/auth.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
    entries: () => Array.from(store.entries()),
  };
}

function installDomShim(initialUrl = 'http://localhost/create?from=scene-spark') {
  class NodeShim {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.nodeName = tagName.toUpperCase();
      this.tagName = tagName.toUpperCase();
      this.childNodes = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.style = { setProperty() {}, removeProperty() {} };
      this.dataset = {};
      this._listeners = new Map();
      this.className = '';
      this.value = '';
      this.disabled = false;
      this.id = '';
      this.type = '';
      this.href = '';
      this.options = [];
    }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, before) {
      if (!before) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(before);
      child.parentNode = this;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) {
      const key = String(k);
      const val = String(v);
      this.attributes.set(key, val);
      if (key === 'id') this.id = val;
      if (key === 'type') this.type = val;
      if (key === 'href') this.href = val;
      if (key === 'disabled') this.disabled = true;
    }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
    removeAttribute(k) {
      const key = String(k);
      this.attributes.delete(key);
      if (key === 'disabled') this.disabled = false;
    }
    hasAttribute(k) { return this.attributes.has(String(k)); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(evt) {
      for (const fn of this._listeners.get(evt.type) || []) fn(evt);
      return true;
    }
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
    }
    closest() { return null; }
    scrollTo() {}
  }

  const parsedInitial = new URL(initialUrl);
  const windowListeners = new Map();
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const historyState = { current: null };

  const doc = {
    nodeType: 9,
    activeElement: null,
    referrer: '',
    documentElement: new NodeShim(1, 'html'),
    body: new NodeShim(1, 'body'),
    createElement: (tag) => {
      const n = new NodeShim(1, tag);
      n.ownerDocument = doc;
      return n;
    },
    createElementNS: (_ns, tag) => {
      const n = new NodeShim(1, tag);
      n.ownerDocument = doc;
      return n;
    },
    createTextNode: (text) => {
      const n = new NodeShim(3);
      n.ownerDocument = doc;
      n.nodeValue = String(text);
      return n;
    },
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  doc.body.ownerDocument = doc;
  doc.documentElement.ownerDocument = doc;

  const locationObj = {
    href: parsedInitial.href,
    pathname: parsedInitial.pathname,
    search: parsedInitial.search,
    hash: parsedInitial.hash,
    origin: parsedInitial.origin,
  };

  const win = {
    document: doc,
    Node: NodeShim,
    Element: NodeShim,
    HTMLElement: NodeShim,
    HTMLIFrameElement: class HTMLIFrameElement extends NodeShim {},
    SVGElement: NodeShim,
    location: locationObj,
    localStorage,
    sessionStorage,
    history: {
      get state() { return historyState.current; },
      pushState(state, _title, url) {
        historyState.current = state;
        if (url) setWindowUrl(url);
      },
      replaceState(state, _title, url) {
        historyState.current = state;
        if (url) setWindowUrl(url);
      },
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of Array.from(windowListeners.get(evt.type) || [])) {
        fn(evt);
      }
      return true;
    },
    setTimeout,
    clearTimeout,
  };
  doc.defaultView = win;

  function setWindowUrl(nextUrl) {
    const u = new URL(nextUrl, 'http://localhost');
    locationObj.href = u.href;
    locationObj.pathname = u.pathname;
    locationObj.search = u.search;
    locationObj.hash = u.hash;
    locationObj.origin = u.origin;
  }

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.Node = NodeShim;
  globalThis.Element = NodeShim;
  globalThis.HTMLElement = NodeShim;
  globalThis.SVGElement = NodeShim;
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    doc,
    win,
    localStorage,
    sessionStorage,
    setWindowUrl,
    cleanup() {
      delete globalThis.window;
      delete globalThis.document;
      delete globalThis.Node;
      delete globalThis.Element;
      delete globalThis.HTMLElement;
      delete globalThis.SVGElement;
      delete globalThis.localStorage;
      delete globalThis.sessionStorage;
    },
  };
}

function collectText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  const childText = (node.childNodes || []).map(collectText).join('');
  return childText || node.textContent || '';
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.childNodes || []) findAll(c, pred, out);
  return out;
}

function reactProps(node) {
  const k = Object.keys(node || {}).find((key) => key.startsWith('__reactProps$'));
  return k ? node[k] : null;
}

function transpileCjs(filePath, customRequire) {
  const code = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)(customRequire, mod, mod.exports);
  return mod.exports;
}

function loadCharacterCatalog({ apiMock, searchRef, authRef = { current: { user: null, loading: false } } }) {
  const catalogPath = path.join(frontendRoot, 'components', 'characters', 'character-catalog.tsx');
  const mod = transpileCjs(catalogPath, (id) => {
    if (id === 'react') return React;
    if (id === 'react-dom') return { flushSync: (fn) => fn() };
    if (id === 'next/link') {
      return function MockLink({ href, children, onClick, className, scroll: _scroll, ...rest }) {
        return React.createElement('a', { href, onClick, className, ...rest }, children);
      };
    }
    if (id === 'next/navigation') {
      return {
        useRouter: () => ({ push() {} }),
        useSearchParams: () => new URLSearchParams(searchRef.current),
      };
    }
    if (id === '@/components/layout/discover-mode-nav') return { DiscoverModeNav: () => React.createElement('nav', null, 'ModeNav') };
    if (id === '@/lib/discover-transition') return { consumeDiscoverTransition: () => 'none' };
    if (id === '@/lib/catalog-filters') {
      return {
        CHARACTER_CATEGORY_TABS: [
          { label: 'All Canon', href: '/' },
          { label: 'Anime', href: '/?category=anime' },
        ],
        resolveCharacterCategory: (raw) => (raw === 'anime' ? 'Anime' : 'All Canon'),
      };
    }
    if (id === './character-card') {
      return {
        CharacterCard: ({ character }) => React.createElement('div', { 'data-char-card': character.id }, character.name),
      };
    }
    if (id === './orbit-hero') {
      return {
        OrbitHero: () => React.createElement(React.Fragment, null, [
          React.createElement('section', { key: 'hero', 'data-orbit-hero': 'true', className: 'orbit-hero universe-hero' }, [
            React.createElement('a', { key: 'explore', href: '#character-roster' }, 'Explore characters'),
            React.createElement('a', { key: 'create', href: '/create', id: 'hero-create-btn' }, 'Create a character'),
          ]),
          React.createElement('div', { key: 'strip', className: 'orbit-strip universe-strip' }, 'Memories that stay'),
        ]),
      };
    }
    if (id === '@/lib/api') return { api: apiMock };
    if (id === '@/context/auth-context') return { useAuth: () => { authRef.reads = (authRef.reads || 0) + 1; return authRef.current; } };
    if (id === '@/lib/routes') return routesMod;
    if (id === '@/lib/utils') return { cn: (...xs) => xs.filter(Boolean).join(' ') };
    if (id === '@/lib/keyboard-shortcuts') {
      return { getShortcutMode: () => 'default', resolveNavigationShortcutAction: () => null };
    }
    return require(id);
  });
  return mod.CharacterCatalog;
}

async function loadCharacterStudioSuite({ apiMock, authRef, searchRef, routerPush }) {
  const sceneSparkPrompts = await import('../../lib/scene/scene-spark-prompts.js');
  const sceneSparkDraftMod = await import('../../lib/scene-spark-draft.ts');
  const guidePath = path.join(frontendRoot, 'components', 'characters', 'studio', 'scene-spark-guide.tsx');
  const studioPath = path.join(frontendRoot, 'components', 'characters', 'character-studio.tsx');

  const Icon = () => null;
  const lucideMock = {
    Sparkles: Icon,
    Shuffle: Icon,
    ArrowRight: Icon,
    Loader2: Icon,
    CheckCircle2: Icon,
    AlertCircle: Icon,
    Mic: Icon,
    X: Icon,
    RefreshCw: Icon,
    Lock: Icon,
  };

  const sharedRequire = (id) => {
    if (id === 'react') return React;
    if (id === 'next/link') {
      return function MockLink({ href, children, className, ...rest }) {
        return React.createElement('a', { href, className, ...rest }, children);
      };
    }
    if (id === 'next/navigation') {
      return {
        useRouter: () => ({ push: routerPush || (() => {}), back: () => {} }),
        useSearchParams: () => new URLSearchParams(searchRef.current),
      };
    }
    if (id === '@/context/auth-context') return { useAuth: () => authRef.current };
    if (id === '@/lib/api') return { api: apiMock };
    if (id === '@/lib/auth') return authMod;
    if (id === '@/lib/routes') return routesMod;
    if (id === '@/lib/form-a11y') return formA11yMod;
    if (id === '@/lib/client-resilience') return resilienceMod;
    if (id === '@/lib/scene/scene-spark-prompts' || id === '@/lib/scene/scene-spark-prompts.js') return sceneSparkPrompts;
    if (id === '@/lib/scene-spark-draft') return sceneSparkDraftMod;
    if (id === '@/lib/character-utils') {
      return {
        RELATIONSHIP_STAGE_PRESETS: [{ stage: 'Stranger / Neutral', affinity: 0 }],
        PRESET_AVATAR_SEEDS: ['seed1'],
        resolveAvatarUrl: (u) => u || '/favicon.svg',
      };
    }
    if (id === '@/lib/utils') return { cn: (...xs) => xs.filter(Boolean).join(' ') };
    if (id === 'lucide-react') return lucideMock;
    if (id === '@/components/ui/double-bezel') return { DoubleBezel: ({ children }) => React.createElement('div', null, children) };
    if (id === '@/components/ui/editor-skeleton') return { EditorSkeleton: () => React.createElement('div', null, 'Loading') };
    if (id === '@/components/ui/form-field') {
      return {
        FormField: ({ label, id: explicitId, hint, children }) => {
          const cid = explicitId || `field-${String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
          const hintId = hint ? `${cid}-hint` : undefined;
          return React.createElement('div', null, [
            React.createElement('label', { key: 'lbl', htmlFor: cid }, label),
            typeof children === 'function' ? children({ id: cid, describedBy: hintId }) : children,
          ]);
        },
      };
    }
    if (id === '@/components/ui/status-banner') {
      return {
        StatusBanner: ({ id: bannerId, children }) => React.createElement('div', { id: bannerId, role: 'status' }, children),
      };
    }
    if (id === './voice-picker-modal' || id === '@/components/characters/voice-picker-modal') return { VoicePickerModal: () => null };
    if (id === './studio/synthesis-accelerators') return { SynthesisAccelerators: () => null };
    if (id === './studio/expression-pack-panel') return { ExpressionPackPanel: () => null };
    if (id === './studio/character-form-fields') return { CharacterDeepFields: () => null };
    if (id === './studio/character-live-preview') {
      return {
        CharacterLivePreview: ({ name, greeting }) =>
          React.createElement('aside', { id: 'studio-preview' }, [
            React.createElement('h3', { key: 'n' }, name || 'New Character'),
            React.createElement('p', { key: 'g', 'data-preview-greeting': 'true' }, greeting || '*Scene awaits first line...*'),
          ]),
      };
    }
    if (id === './studio/scene-spark-guide') {
      return transpileCjs(guidePath, sharedRequire);
    }
    return require(id);
  };

  const studioMod = transpileCjs(studioPath, sharedRequire);
  return { CharacterStudio: studioMod.CharacterStudio, sceneSparkDraftMod };
}

test('CharacterCatalog shows visible "Start with a scene" action on both unfiltered and filtered Discover without mutable seed inputs', async () => {
  const dom = installDomShim('http://localhost/');
  const searchRef = { current: '' };
  const apiMock = {
    getCharacters: async () => [{ id: 'c1', name: 'Kana Arima' }],
  };
  const authRef = { current: { user: null, loading: false } };
  const CharacterCatalog = loadCharacterCatalog({ apiMock, searchRef, authRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(CharacterCatalog));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const sparkLinks = findAll(
      container,
      (n) => n.tagName === 'A' && collectText(n).includes('Start with a scene')
    );
    assert.equal(sparkLinks.length, 1, 'Expected visible "Start with a scene" action on unfiltered Discover');
    assert.equal(sparkLinks[0].getAttribute('href'), '/create?from=scene-spark');

    // Hero plain /create link still preserved when unfiltered
    const heroCreate = findAll(container, (n) => n.tagName === 'A' && n.getAttribute('href') === '/create');
    assert.ok(heroCreate.length >= 1, 'Expected existing plain /create hero link on unfiltered Discover');

    // No mutable seed textarea on Discover
    assert.equal(findAll(container, (n) => n.tagName === 'TEXTAREA').length, 0);

    // A parent auth hydration re-render must leave first-paint geometry and
    // visible interaction targets unchanged. The catalog should not read auth
    // merely to choose its hero size; account-specific actions stay elsewhere.
    const journeyNode = () => findAll(container, (n) => n.getAttribute('data-discover-journey'))[0];
    const heroNode = () => findAll(container, (n) => n.getAttribute('data-orbit-hero') === 'true')[0];
    const stripNode = () => findAll(container, (n) => n.getAttribute('class') === 'orbit-strip universe-strip')[0];
    const initialHero = heroNode();
    const initialStrip = stripNode();
    assert.ok(initialHero && initialStrip);
    const initialClasses = [journeyNode().getAttribute('class'), initialHero.getAttribute('class'), initialStrip.getAttribute('class')];
    sparkLinks[0].focus();
    for (const authState of [
      { user: null, loading: true },
      { user: { id: 'writer-1' }, loading: false },
      { user: { id: 'writer-1' }, loading: true },
      { user: null, loading: false },
    ]) {
      authRef.current = authState;
      await act(async () => root.render(React.createElement(CharacterCatalog)));
      assert.equal(journeyNode().getAttribute('data-discover-journey'), 'compact');
      assert.deepEqual([journeyNode().getAttribute('class'), heroNode().getAttribute('class'), stripNode().getAttribute('class')], initialClasses);
      assert.equal(heroNode(), initialHero);
      assert.equal(stripNode(), initialStrip);
      assert.equal(dom.doc.activeElement, sparkLinks[0]);
      assert.equal(findAll(container, (n) => n.tagName === 'A' && collectText(n).includes('Start with a scene')).length, 1);
    }
    assert.equal(authRef.reads || 0, 0);
    const css = fs.readFileSync(path.join(frontendRoot, 'styles', 'orbit.css'), 'utf8');
    assert.doesNotMatch(css, /data-discover-journey=["'](?:returning|guest)["']/);
    assert.doesNotMatch(css, /data-discover-journey="compact"[^{}]*\.universe-strip[^{}]*\{[^}]*display:\s*none/);

    // Apply search filter (unmounts OrbitHero): Start with a scene must stay visible
    const searchInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'discoverSearch')[0];
    await act(async () => {
      reactProps(searchInput).onChange({ target: { value: 'Kana' } });
    });
    assert.equal(findAll(container, (n) => n.getAttribute('data-orbit-hero') === 'true').length, 0);
    const filteredSparkLinks = findAll(
      container,
      (n) => n.tagName === 'A' && collectText(n).includes('Start with a scene')
    );
    assert.equal(filteredSparkLinks.length, 1, 'Expected "Start with a scene" to stay visible when search filter is active');
    assert.equal(filteredSparkLinks[0].getAttribute('href'), '/create?from=scene-spark');

    // Apply category filter without search: Start with a scene must stay visible
    await act(async () => {
      reactProps(searchInput).onChange({ target: { value: '' } });
    });
    searchRef.current = 'category=anime';
    await act(async () => {
      root.render(React.createElement(CharacterCatalog));
    });
    const catFilteredSparkLinks = findAll(
      container,
      (n) => n.tagName === 'A' && collectText(n).includes('Start with a scene')
    );
    assert.equal(catFilteredSparkLinks.length, 1, 'Expected "Start with a scene" to stay visible when category filter is active');
    assert.equal(catFilteredSparkLinks[0].getAttribute('href'), '/create?from=scene-spark');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Scene Spark seed validation enforces 1..1000 UTF-16 units, CRLF normalization, control chars, surrogates, and plain HTML text', async () => {
  const {
    SCENE_SPARK_MAX_LENGTH,
    validateSceneSparkSeed,
    resolveStudioQuery,
  } = await import('../../lib/scene-spark-draft.ts');

  assert.equal(SCENE_SPARK_MAX_LENGTH, 1000);

  // Blank / whitespace-only
  assert.equal(validateSceneSparkSeed('').ok, false);
  assert.equal(validateSceneSparkSeed('   \n\t \r\n  ').ok, false);

  // CRLF / CR normalization, preserving interior spaces, tabs, and newlines
  const multi = validateSceneSparkSeed('  Line 1  \r\n\tLine 2\rLine 3  ');
  assert.equal(multi.ok, true);
  assert.equal(multi.value, 'Line 1  \n\tLine 2\nLine 3');

  // Exact 1,000 and 1,001 UTF-16 boundaries (ASCII and astral surrogate pairs)
  const exactAscii = validateSceneSparkSeed('a'.repeat(1000));
  assert.equal(exactAscii.ok, true);
  assert.equal(exactAscii.value.length, 1000);

  const overAscii = validateSceneSparkSeed('a'.repeat(1001));
  assert.equal(overAscii.ok, false);
  assert.equal(overAscii.code, 'too-long');

  const exactAstral = validateSceneSparkSeed('a'.repeat(998) + '\u{1F30C}'); // 998 + 2 = 1000 UTF-16 units
  assert.equal(exactAstral.ok, true);
  assert.equal(exactAstral.value.length, 1000);

  const overAstral = validateSceneSparkSeed('a'.repeat(999) + '\u{1F30C}'); // 999 + 2 = 1001 UTF-16 units
  assert.equal(overAstral.ok, false);
  assert.equal(overAstral.code, 'too-long');

  // Malformed surrogates
  assert.equal(validateSceneSparkSeed('hello \uD83D world').ok, false);
  assert.equal(validateSceneSparkSeed('hello \uDE00 world').ok, false);
  assert.equal(validateSceneSparkSeed('\uDE00\uD83D').ok, false);

  // Control characters other than LF/tab (including leading VT/FF that .trim() would otherwise eat)
  for (const bad of ['\u0000abc', 'abc\u0007', '\u000Babc', 'abc\u000C', 'abc\u001B[31m', 'abc\u007F', 'abc\u0085']) {
    const res = validateSceneSparkSeed(bad);
    assert.equal(res.ok, false, `Expected control character sample ${JSON.stringify(bad)} to be rejected`);
    assert.equal(res.code, 'control-chars');
  }

  // Literal HTML-like seed preserved as plain text
  const htmlSeed = '<script>alert(1)</script><img src=x onerror=1>';
  const htmlRes = validateSceneSparkSeed(htmlSeed);
  assert.equal(htmlRes.ok, true);
  assert.equal(htmlRes.value, htmlSeed);

  // Query resolution boundaries
  assert.equal(resolveStudioQuery(null).mode, 'pending');
  assert.deepEqual(resolveStudioQuery('from=scene-spark'), {
    mode: 'create',
    editId: null,
    hasEditParam: false,
    sceneSparkRequested: true,
    queryKey: 'from=scene-spark',
  });
  assert.equal(resolveStudioQuery('').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=other').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=scene-spark&from=scene-spark').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=scene-spark&edit=char_1').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=scene-spark&edit=char_1').mode, 'edit');
  assert.equal(resolveStudioQuery('from=scene-spark&edit=').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=scene-spark&edit=').mode, 'edit');
  assert.equal(resolveStudioQuery('from=scene-spark&edit=a&edit=b').sceneSparkRequested, false);
  assert.equal(resolveStudioQuery('from=scene-spark&edit=a&edit=b').mode, 'edit');
});

test('Signed-in clean create journey applies once, focuses greeting, updates preview, emits zero network/storage/URL/log leaks, and only writes on explicit Save', async () => {
  const dom = installDomShim('http://localhost/create?from=scene-spark');
  const sentinel = 'SENTINEL_SPARK_PRIVATE_7391 <img src=x>';
  const networkCalls = [];
  const pushedRoutes = [];
  const capturedLogs = [];
  const origConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const key of Object.keys(origConsole)) {
    console[key] = (...args) => capturedLogs.push(args.map(String).join(' '));
  }

  const searchRef = { current: 'from=scene-spark' };
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_a1');
  const authRef = { current: { user: { id: 'u1', username: 'alice', role: 'user' }, token: 'tok_a1', loading: false, isAuthenticated: true } };
  const apiMock = {
    getCharacter: async (...args) => { networkCalls.push(['getCharacter', ...args]); return null; },
    createCharacter: async (payload) => { networkCalls.push(['createCharacter', payload]); return { id: 'char_new_1', name: payload.name }; },
    updateCharacter: async (...args) => { networkCalls.push(['updateCharacter', ...args]); return null; },
    generateCharacterAI: async (...args) => { networkCalls.push(['generateCharacterAI', ...args]); return null; },
    parseWiki: async (...args) => { networkCalls.push(['parseWiki', ...args]); return null; },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({
    apiMock,
    authRef,
    searchRef,
    routerPush: (href) => pushedRoutes.push(href),
  });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    // Panel is shown
    const sparkSeed = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id === 'scene-spark-seed')[0];
    assert.ok(sparkSeed, 'Expected Scene Spark seed textarea on signed-in clean /create?from=scene-spark');
    assert.equal(sparkSeed.disabled, false);

    // Pick a curated mood & verify seed fills without mutating greeting yet
    const mysteryBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).trim() === 'Mystery')[0];
    assert.ok(mysteryBtn, 'Expected curated mood selector button');
    await act(async () => {
      reactProps(mysteryBtn).onClick();
    });
    assert.ok(sparkSeed.value.length > 0, 'Curated mood pick should populate seed input');

    const greetingInput = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id !== 'scene-spark-seed')[0];
    assert.equal(greetingInput.value, '', 'Picking a curated prompt must NOT overwrite greeting before explicit apply');

    // Type custom seed with sentinel and literal HTML text
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: `  ${sentinel}\r\nLine two  ` } });
    });

    // Zero network requests before explicit apply or save
    assert.equal(networkCalls.length, 0);

    // Click "Use as greeting"
    const applyBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    assert.ok(applyBtn);
    await act(async () => {
      reactProps(applyBtn).onClick();
    });

    const expectedGreeting = `${sentinel}\nLine two`;
    assert.equal(greetingInput.value, expectedGreeting);
    assert.equal(dom.doc.activeElement, greetingInput, 'Applying seed must focus the existing greeting textarea');

    // Preview updated with plain literal text (no HTML execution)
    const previewGreeting = findAll(container, (n) => n.getAttribute('data-preview-greeting') === 'true')[0];
    assert.equal(collectText(previewGreeting), expectedGreeting);

    // Unrelated fields preserved (categories stays default)
    const categoriesInput = findAll(
      container,
      (n) => n.tagName === 'INPUT' && n.value === 'Roleplay, Anime'
    )[0];
    assert.ok(categoriesInput, 'Unrelated default categories field must remain intact');

    // Panel closed / apply inert after single apply
    assert.equal(
      findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting')).length,
      0,
      'Panel apply control should close after successful single apply'
    );

    // Still ZERO network requests after apply!
    assert.equal(networkCalls.length, 0, 'Applying Scene Spark must make zero network requests');

    // Verify sentinel is absent from URL, history, referrer, storage, logs
    assert.equal(dom.win.location.href.includes(sentinel), false);
    assert.equal(JSON.stringify(dom.win.history.state || '').includes(sentinel), false);
    assert.equal(dom.doc.referrer.includes(sentinel), false);
    assert.equal(JSON.stringify(dom.localStorage.entries()).includes(sentinel), false);
    assert.equal(JSON.stringify(dom.sessionStorage.entries()).includes(sentinel), false);
    assert.equal(capturedLogs.join('\n').includes(sentinel), false);

    // Continue editing greeting + fill Name, then click explicit Save
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: 'Kurisu' } });
      reactProps(greetingInput).onChange({ target: { value: `${expectedGreeting}\nEdited by user.` } });
    });

    const form = findAll(container, (n) => n.tagName === 'FORM')[0];
    await act(async () => {
      await reactProps(form).onSubmit({ preventDefault() {} });
    });

    assert.equal(networkCalls.length, 1, 'Explicit Save must be the first and only write request');
    assert.equal(networkCalls[0][0], 'createCharacter');
    assert.equal(networkCalls[0][1].name, 'Kurisu');
    assert.equal(networkCalls[0][1].greeting, `${expectedGreeting}\nEdited by user.`);

    // Wait for post-save navigation timeout
    await act(async () => {
      await new Promise((r) => setTimeout(r, 750));
    });
    assert.deepEqual(pushedRoutes, [routesMod.characterChatHref('char_new_1')]);
  } finally {
    Object.assign(console, origConsole);
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Scene Spark fails closed on guest, auth-loading, direct /create, invalid marker, and valid/blank/duplicate edit params', async () => {
  const dom = installDomShim('http://localhost/create?from=scene-spark');
  const networkCalls = [];
  const searchRef = { current: 'from=scene-spark' };
  const authRef = { current: { user: null, token: null, loading: true, isAuthenticated: false } };
  const apiMock = {
    getCharacter: async (id) => { networkCalls.push(['getCharacter', id]); return { id, name: 'Loaded', greeting: 'Hi' }; },
    createCharacter: async () => { networkCalls.push(['createCharacter']); return { id: 'x', name: 'x' }; },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    // 1. Auth loading -> seed input not enabled
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(findAll(container, (n) => n.id === 'scene-spark-seed' && !n.disabled).length, 0);

    // 2. Guest -> sees sign-in instructions + fixed return auth link, disabled seed input and apply
    authRef.current = { user: null, token: null, loading: false, isAuthenticated: false };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.match(collectText(container), /Sign in/i);
    const authLinks = findAll(container, (n) => n.tagName === 'A' && n.getAttribute('href') === '/auth?mode=signin&return=%2Fcreate%3Ffrom%3Dscene-spark');
    assert.equal(authLinks.length, 1, 'Guest panel must link to auth with fixed return destination only');
    const guestSeed = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    assert.ok(guestSeed && guestSeed.disabled, 'Guest seed input must be disabled');
    const guestApply = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    assert.ok(guestApply && guestApply.disabled, 'Guest apply button must be disabled');

    // 3. Signed-in with direct /create, invalid marker, blank edit, duplicate edit, valid edit -> panel suppressed
    authRef.current = { user: { id: 'u1', username: 'alice' }, token: 'tok1', loading: false, isAuthenticated: true };
    for (const badQuery of [
      '',
      'from=other',
      'from=',
      'from=scene-spark&from=scene-spark',
      'from=scene-spark&edit=',
      'from=scene-spark&edit=%20%20',
      'from=scene-spark&edit=char_1&edit=char_2',
      'from=scene-spark&edit=char_1',
    ]) {
      searchRef.current = badQuery;
      dom.setWindowUrl(`http://localhost/create${badQuery ? `?${badQuery}` : ''}`);
      await act(async () => {
        root.render(React.createElement(CharacterStudio));
      });
      assert.equal(
        findAll(container, (n) => n.id === 'scene-spark-seed').length,
        0,
        `Scene Spark panel must be suppressed for query "${badQuery}"`
      );
    }
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Scene Spark blocks dirty draft (empty greeting and dirty greeting), blocks oversize/invalid seed without truncation, and handles Cancel', async () => {
  const dom = installDomShim('http://localhost/create?from=scene-spark');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok1');
  const searchRef = { current: 'from=scene-spark' };
  const authRef = { current: { user: { id: 'u1', username: 'alice' }, token: 'tok1', loading: false, isAuthenticated: true } };
  const apiMock = { createCharacter: async () => { throw new Error('must not call'); } };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    // Oversize seed (1001 chars) rejected with accessible alert and NO silent truncation
    const sparkSeed = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    const oversize = 'x'.repeat(1001);
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: oversize } });
    });
    assert.equal(sparkSeed.value.length, 1001, 'Seed input must not silently truncate oversize text');
    const applyBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    await act(async () => {
      reactProps(applyBtn).onClick();
    });
    const alertNode = findAll(container, (n) => n.getAttribute('role') === 'alert')[0];
    assert.ok(alertNode && /1,000/.test(collectText(alertNode)), 'Expected accessible oversize inline error');
    assert.equal(sparkSeed.getAttribute('aria-invalid'), 'true');
    const greetingInput = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id !== 'scene-spark-seed')[0];
    assert.equal(greetingInput.value, '');

    // Dirty draft with empty greeting (user types Name first): apply must be blocked and Name preserved
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: 'Valid opening line' } });
    });
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: 'Unsaved Hero' } });
    });
    const dirtyApplyBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    assert.equal(dirtyApplyBtn.disabled, true, 'Apply button must be disabled when create draft is dirty');
    await act(async () => {
      reactProps(dirtyApplyBtn).onClick();
    });
    assert.equal(greetingInput.value, '', 'Greeting must remain empty when draft is dirty');
    assert.equal(nameInput.value, 'Unsaved Hero', 'Existing edits must be preserved');

    // Reset name back to clean, then dirty greeting directly: apply blocked and greeting preserved
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: '' } });
      reactProps(greetingInput).onChange({ target: { value: 'Handwritten opener' } });
    });
    const dirtyGreetingApplyBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    assert.equal(dirtyGreetingApplyBtn.disabled, true);
    assert.equal(greetingInput.value, 'Handwritten opener');

    // Cancel discards pending seed and closes panel
    await act(async () => {
      reactProps(greetingInput).onChange({ target: { value: '' } });
    });
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: 'SENTINEL_CANCEL_991' } });
    });
    const cancelBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).trim() === 'Cancel' && n.getAttribute('data-spark-cancel') === 'true')[0];
    assert.ok(cancelBtn, 'Expected Scene Spark Cancel button');
    await act(async () => {
      reactProps(cancelBtn).onClick();
    });
    assert.equal(findAll(container, (n) => n.id === 'scene-spark-seed').length, 0);
    assert.equal(collectText(container).includes('SENTINEL_CANCEL_991'), false);
    assert.equal(greetingInput.value, '');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Scene Spark isolates delayed edit -> create, route change before apply, history restoration, same-user logout/relogin, and cross-tab A -> B switch', async () => {
  const dom = installDomShim('http://localhost/create?edit=char_a');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_a1');
  const searchRef = { current: 'edit=char_a' };
  const authRef = { current: { user: { id: 'u1', username: 'alice' }, token: 'tok_a1', loading: false, isAuthenticated: true } };
  let resolveEditA;
  const apiMock = {
    getCharacter: () => new Promise((resolve) => { resolveEditA = resolve; }),
    createCharacter: async () => { throw new Error('must not auto-save'); },
    updateCharacter: async () => { throw new Error('must not auto-save'); },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    // 1. Delayed edit -> create: start loading char_a, switch to /create?from=scene-spark, then char_a resolves late
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    searchRef.current = 'from=scene-spark';
    dom.setWindowUrl('http://localhost/create?from=scene-spark');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    await act(async () => {
      resolveEditA({ id: 'char_a', name: 'Stale Character A', greeting: 'Stale Greeting A' });
    });
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    const greetingInput = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id !== 'scene-spark-seed')[0];
    assert.equal(nameInput.value, '', 'Late edit response must never populate create draft');
    assert.equal(greetingInput.value, '', 'Late edit response must never populate create greeting');

    // 2. Route change synchronously before apply click -> fails closed
    const sparkSeed = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: 'SENTINEL_MID_NAV' } });
    });
    dom.setWindowUrl('http://localhost/create?edit=char_b');
    const applyBtnNav = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    await act(async () => {
      reactProps(applyBtnNav).onClick();
    });
    assert.equal(greetingInput.value, '', 'Apply must fail closed when live route changed to edit');

    // Restore route and test bfcache/pageshow restoration clears un-applied seed
    dom.setWindowUrl('http://localhost/create?from=scene-spark');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    const seedBeforeRestore = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    await act(async () => {
      reactProps(seedBeforeRestore).onChange({ target: { value: 'SENTINEL_BFCACHE' } });
    });
    await act(async () => {
      dom.win.dispatchEvent({ type: 'pageshow', persisted: true });
    });
    const seedAfterRestore = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    assert.equal(seedAfterRestore.value, '', 'pageshow restoration must clear un-applied seed');

    // 3. Logout -> relogin SAME user (u1) clears both un-applied seed and derived greeting
    await act(async () => {
      reactProps(seedAfterRestore).onChange({ target: { value: 'SENTINEL_SAME_USER_RELOGIN' } });
    });
    const applyBtnSameUser = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    await act(async () => {
      reactProps(applyBtnSameUser).onClick();
    });
    assert.equal(greetingInput.value, 'SENTINEL_SAME_USER_RELOGIN');

    // Logout u1
    dom.localStorage.removeItem(authMod.TOKEN_STORAGE_KEY);
    authRef.current = { user: null, token: null, loading: false, isAuthenticated: false };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(greetingInput.value, '', 'Logout must clear Spark-derived greeting');
    assert.equal(collectText(container).includes('SENTINEL_SAME_USER_RELOGIN'), false);

    // Relogin SAME user u1
    dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_a2');
    authRef.current = { user: { id: 'u1', username: 'alice' }, token: 'tok_a2', loading: false, isAuthenticated: true };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(greetingInput.value, '', 'Same-user relogin must not resurrect prior Spark-derived greeting');
    assert.equal(collectText(container).includes('SENTINEL_SAME_USER_RELOGIN'), false);

    // 4. Cross-tab Account A -> Account B switch clears seed & derived greeting
    const seedForSwitch = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    await act(async () => {
      reactProps(seedForSwitch).onChange({ target: { value: 'SENTINEL_ACCOUNT_A_SECRET' } });
    });
    const applyBtnSwitch = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    await act(async () => {
      reactProps(applyBtnSwitch).onClick();
    });
    assert.equal(greetingInput.value, 'SENTINEL_ACCOUNT_A_SECRET');

    // Simulate cross-tab token change event + Account B state
    dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_b1');
    await act(async () => {
      dom.win.dispatchEvent({ type: 'storage', key: authMod.TOKEN_STORAGE_KEY, newValue: 'tok_b1' });
    });
    authRef.current = { user: { id: 'u2', username: 'bob' }, token: 'tok_b1', loading: false, isAuthenticated: true };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(greetingInput.value, '', 'Cross-tab A -> B switch must clear Account A derived greeting');
    assert.equal(collectText(container).includes('SENTINEL_ACCOUNT_A_SECRET'), false);
    const seedForB = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    assert.ok(seedForB && seedForB.value === '', 'Account B should get a fresh empty Scene Spark seed');

    // 5. Auth-pending clears un-applied seed; popstate clears un-applied seed
    await act(async () => {
      reactProps(seedForB).onChange({ target: { value: 'SENTINEL_AUTH_PENDING_SEED' } });
    });
    authRef.current = { user: null, token: null, loading: true, isAuthenticated: false };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(collectText(container).includes('SENTINEL_AUTH_PENDING_SEED'), false);
    authRef.current = { user: { id: 'u2', username: 'bob' }, token: 'tok_b1', loading: false, isAuthenticated: true };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    const seedAfterPending = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    assert.equal(seedAfterPending.value, '', 'Auth-pending transition must clear un-applied seed');

    // popstate back/forward clears un-applied seed and reopens empty panel on fixed marker
    await act(async () => {
      reactProps(seedAfterPending).onChange({ target: { value: 'SENTINEL_POPSTATE_SEED' } });
    });
    await act(async () => {
      dom.win.dispatchEvent({ type: 'popstate' });
    });
    const seedAfterPop = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    assert.equal(seedAfterPop.value, '', 'popstate must clear un-applied seed');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Completed edit -> create wipes edit values, invalid edit params fail closed on submit, and greeting >3000 cap is enforced', async () => {
  const dom = installDomShim('http://localhost/create?edit=char_loaded');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok1');
  const searchRef = { current: 'edit=char_loaded' };
  const authRef = { current: { user: { id: 'u1', username: 'alice' }, token: 'tok1', loading: false, isAuthenticated: true } };
  const writes = [];
  const apiMock = {
    getCharacter: async (id) => ({
      id,
      name: 'Loaded Edit Character',
      tagline: 'Loaded Tagline',
      greeting: 'Loaded Edit Greeting',
    }),
    createCharacter: async (payload) => { writes.push(['create', payload]); return { id: 'new_id', name: payload.name }; },
    updateCharacter: async (id, payload) => { writes.push(['update', id, payload]); return { id, name: payload.name }; },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    // 1. Load character in edit mode
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    const greetingInput = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id === 'character-greeting')[0];
    assert.equal(nameInput.value, 'Loaded Edit Character');
    assert.equal(greetingInput.value, 'Loaded Edit Greeting');

    // 2. Navigate edit -> create?from=scene-spark: edit values must be wiped cleanly
    searchRef.current = 'from=scene-spark';
    dom.setWindowUrl('http://localhost/create?from=scene-spark');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(nameInput.value, '', 'Edit name must not leak into create draft');
    assert.equal(greetingInput.value, '', 'Edit greeting must not leak into create draft');
    assert.ok(findAll(container, (n) => n.id === 'scene-spark-seed')[0], 'Clean create after edit should show Scene Spark');

    // 3. Greeting > 3,000 chars rejected before calling createCharacter
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: 'Over Cap Hero' } });
      reactProps(greetingInput).onChange({ target: { value: 'g'.repeat(3001) } });
    });
    const form = findAll(container, (n) => n.tagName === 'FORM')[0];
    await act(async () => {
      await reactProps(form).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Greeting exceeding 3,000-character backend limit must not submit');
    assert.match(collectText(container), /3,000/);

    // 4. Duplicate/blank edit param fails closed on submit (never creates a character)
    searchRef.current = 'from=scene-spark&edit=char_1&edit=char_2';
    dom.setWindowUrl('http://localhost/create?from=scene-spark&edit=char_1&edit=char_2');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: 'Should Not Create' } });
      reactProps(greetingInput).onChange({ target: { value: 'Valid greeting' } });
    });
    await act(async () => {
      await reactProps(form).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Duplicate/blank edit URL must fail closed on submit');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Regression #1: Enter in single-line inputs prevents implicit form submit while preserving textarea newline and explicit Save button', async () => {
  const dom = installDomShim('http://localhost/create?from=scene-spark');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_enter_1');
  const searchRef = { current: 'from=scene-spark' };
  const authRef = { current: { user: { id: 'u1', username: 'alice' }, token: 'tok_enter_1', loading: false, isAuthenticated: true } };
  const writes = [];
  const apiMock = {
    createCharacter: async (payload) => { writes.push(payload); return { id: 'char_enter_1', name: payload.name }; },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    const form = findAll(container, (n) => n.tagName === 'FORM' && n.id === 'studio-fields')[0];
    assert.ok(form, 'Expected #studio-fields form');
    const onKeyDown = reactProps(form)?.onKeyDown;
    assert.equal(typeof onKeyDown, 'function', 'Form must define scoped onKeyDown to prevent implicit Enter submission');

    // Enter in Character Name single-line <input> must call preventDefault()
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    let nameEnterPrevented = false;
    onKeyDown({ key: 'Enter', target: nameInput, preventDefault() { nameEnterPrevented = true; } });
    assert.equal(nameEnterPrevented, true, 'Enter in Character Name input must be prevented from implicit submission');

    // Enter in other single-line text inputs (e.g. Tagline) must also be prevented
    const taglineInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id !== 'character-name')[0];
    let taglineEnterPrevented = false;
    onKeyDown({ key: 'Enter', target: taglineInput, preventDefault() { taglineEnterPrevented = true; } });
    assert.equal(taglineEnterPrevented, true, 'Enter in other single-line text inputs must be prevented');

    // Enter in greeting <textarea> must NOT be prevented (newline preserved)
    const greetingTextarea = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id === 'character-greeting')[0];
    let textareaEnterPrevented = false;
    onKeyDown({ key: 'Enter', target: greetingTextarea, preventDefault() { textareaEnterPrevented = true; } });
    assert.equal(textareaEnterPrevented, false, 'Enter in greeting textarea must preserve newline');

    // Enter on the actual Save <button type="submit"> must NOT be prevented
    const submitBtn = findAll(container, (n) => n.tagName === 'BUTTON' && n.type === 'submit')[0];
    let submitBtnEnterPrevented = false;
    onKeyDown({ key: 'Enter', target: submitBtn, preventDefault() { submitBtnEnterPrevented = true; } });
    assert.equal(submitBtnEnterPrevented, false, 'Enter on Save button must allow deliberate keyboard submit');
    assert.equal(writes.length, 0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Regression #2: Submit rejects live URL mismatch (synthetic history to edit/invalid/other route) and stale auth/token state before mutation', async () => {
  const dom = installDomShim('http://localhost/create?from=scene-spark');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_submit_a');
  const searchRef = { current: 'from=scene-spark' };
  const authRef = { current: { user: { id: 'u1', username: 'alice' }, token: 'tok_submit_a', loading: false, isAuthenticated: true } };
  const writes = [];
  const apiMock = {
    getCharacter: async (id) => ({ id, name: 'Remote', greeting: 'Remote greeting' }),
    createCharacter: async (payload) => { writes.push(['create', payload]); return { id: 'created_1', name: payload.name }; },
    updateCharacter: async (id, payload) => { writes.push(['update', id, payload]); return { id, name: payload.name }; },
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    // Apply Spark seed and fill Character Name
    const sparkSeed = findAll(container, (n) => n.id === 'scene-spark-seed')[0];
    await act(async () => {
      reactProps(sparkSeed).onChange({ target: { value: 'SENTINEL_STALE_SUBMIT_GUARD' } });
    });
    const applyBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n).includes('Use as greeting'))[0];
    await act(async () => {
      reactProps(applyBtn).onClick();
    });
    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    await act(async () => {
      reactProps(nameInput).onChange({ target: { value: 'Draft Hero' } });
    });

    const form = findAll(container, (n) => n.tagName === 'FORM' && n.id === 'studio-fields')[0];

    // 1. Synthetic history change to /create?edit=review-slow BEFORE React query sync -> Save must fail closed!
    dom.win.history.replaceState(null, '', '/create?edit=review-slow');
    await act(async () => {
      await reactProps(form).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Save must fail closed when live URL switched to /create?edit=review-slow before React sync');

    // 2. Restore clean create state, then test synthetic route exit to /stories before Save -> fail closed!
    searchRef.current = 'from=scene-spark';
    dom.setWindowUrl('http://localhost/create?from=scene-spark');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    const nameInput2 = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    const greetingInput2 = findAll(container, (n) => n.tagName === 'TEXTAREA' && n.id === 'character-greeting')[0];
    const form2 = findAll(container, (n) => n.tagName === 'FORM' && n.id === 'studio-fields')[0];
    await act(async () => {
      reactProps(nameInput2).onChange({ target: { value: 'Draft Hero 2' } });
      reactProps(greetingInput2).onChange({ target: { value: 'Hello world' } });
    });
    dom.win.history.replaceState(null, '', '/stories');
    await act(async () => {
      await reactProps(form2).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Save must fail closed when live URL exited /create');

    // 3. Restore /create?from=scene-spark, then mutate localStorage token to foreign account before Save -> fail closed!
    dom.setWindowUrl('http://localhost/create?from=scene-spark');
    dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_foreign_b');
    await act(async () => {
      await reactProps(form2).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Save must fail closed when live storage token diverges from active React auth token');

    // 4. Guest / auth-pending must also fail closed on submit
    dom.localStorage.removeItem(authMod.TOKEN_STORAGE_KEY);
    authRef.current = { user: null, token: null, loading: false, isAuthenticated: false };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    const form3 = findAll(container, (n) => n.tagName === 'FORM' && n.id === 'studio-fields')[0];
    await act(async () => {
      await reactProps(form3).onSubmit({ preventDefault() {} });
    });
    assert.equal(writes.length, 0, 'Guest submit must fail closed without mutation');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});

test('Regression #3: Edit deep link settles cleanly when auth hydration or auth scope resolves before delayed character response', async () => {
  const dom = installDomShim('http://localhost/create?edit=review-slow');
  dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_edit_1');
  const searchRef = { current: 'edit=review-slow' };
  const authRef = { current: { user: null, token: null, loading: true, isAuthenticated: false } };
  const resolvers = [];
  const apiMock = {
    getCharacter: (id) => new Promise((resolve) => {
      resolvers.push({ id, resolve });
    }),
    updateCharacter: async (id, payload) => ({ id, name: payload.name }),
  };

  const { CharacterStudio } = await loadCharacterStudioSuite({ apiMock, authRef, searchRef });
  const container = dom.doc.createElement('div');
  const root = createRoot(container);

  try {
    // 1. Deep link opens while auth is still hydrating (loading: true)
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    // 2. Auth resolves BEFORE any delayed character response finishes
    authRef.current = { user: { id: 'u1', username: 'alice' }, token: 'tok_edit_1', loading: false, isAuthenticated: true };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });

    assert.ok(resolvers.length >= 1, 'Expected active getCharacter request after auth hydration');
    // Resolve every issued getCharacter call (if an earlier pending one existed, resolve oldest first then latest)
    for (const item of resolvers) {
      await act(async () => {
        item.resolve({ id: item.id, name: 'Recovered Slow Edit', greeting: 'Recovered Greeting' });
      });
    }

    const nameInput = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    assert.ok(nameInput, 'Edit deep link must settle out of loading skeleton after auth hydration resolves');
    assert.equal(nameInput.value, 'Recovered Slow Edit');

    // 3. Mid-load auth scope switch (guest -> signed:u2) while getCharacter is delayed restarts & settles cleanly, ignoring stale first response
    const beforeCount = resolvers.length;
    searchRef.current = 'edit=review-mid-switch';
    dom.setWindowUrl('http://localhost/create?edit=review-mid-switch');
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(resolvers.length, beforeCount + 1);
    const firstMidReq = resolvers[beforeCount];

    // Switch account while firstMidReq is still pending!
    dom.localStorage.setItem(authMod.TOKEN_STORAGE_KEY, 'tok_edit_2');
    authRef.current = { user: { id: 'u2', username: 'bob' }, token: 'tok_edit_2', loading: false, isAuthenticated: true };
    await act(async () => {
      root.render(React.createElement(CharacterStudio));
    });
    assert.equal(resolvers.length, beforeCount + 2, 'Authoritative auth scope change must restart pending edit load');
    const secondMidReq = resolvers[beforeCount + 1];

    // Stale first response resolves first -> must be ignored (stay loading until fresh response arrives)
    await act(async () => {
      firstMidReq.resolve({ id: 'review-mid-switch', name: 'Stale Prior Scope', greeting: 'Stale' });
    });
    assert.equal(collectText(container).includes('Stale Prior Scope'), false, 'Stale prior-scope edit response must be ignored');

    // Fresh second response resolves -> settles cleanly with fresh data!
    await act(async () => {
      secondMidReq.resolve({ id: 'review-mid-switch', name: 'Fresh Bob Scope', greeting: 'Fresh Greeting' });
    });
    const nameInputAfterSwitch = findAll(container, (n) => n.tagName === 'INPUT' && n.id === 'character-name')[0];
    assert.ok(nameInputAfterSwitch, 'Edit view must settle cleanly after mid-load auth switch');
    assert.equal(nameInputAfterSwitch.value, 'Fresh Bob Scope');
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.cleanup();
  }
});
