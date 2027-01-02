import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';

// Minimal DOM for React 18. Use the real dialog, focus helpers and delegated tab events.
class Element {
  constructor(tag, nodeType = 1) {
    this.tagName = this.nodeName = tag.toUpperCase();
    this.nodeType = nodeType;
    this.ownerDocument = globalThis.document;
    this.childNodes = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { setProperty() {}, removeProperty() {} };
    this.dataset = {};
  }
  get firstChild() { return this.childNodes[0]; }
  get lastChild() { return this.childNodes.at(-1); }
  get options() { return this.childNodes; }
  get isConnected() { return document.body.contains(this); }
  get all() { return this.childNodes.flatMap(n => [n, ...n.all]); }
  get textContent() { return this.nodeValue ?? this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) {
    this.childNodes = [];
    if (value) this.appendChild(document.createTextNode(value));
  }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, before) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    return node;
  }
  removeChild(node) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
  }
  setAttribute(key, value) {
    this.attributes.set(key, String(value));
    if (key === 'data-tab-value') this.dataset.tabValue = String(value);
  }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  removeAttribute(key) { this.attributes.delete(key); }
  contains(node) { return node === this || this.all.includes(node); }
  closest(selector) { return selector === '[role="tab"]' && this.getAttribute('role') === 'tab' ? this : null; }
  querySelectorAll(selector) {
    return selector.startsWith('[role="tab"]')
      ? this.all.filter(n => n.getAttribute('role') === 'tab')
      : this.all.filter(n => n.tagName === 'BUTTON');
  }
  focus() { document.activeElement = this; }
  showModal() { this.open = true; this.querySelectorAll('button')[0]?.focus(); }
  close() { this.open = false; }
  addEventListener(type, listener, capture) {
    if (!capture) this.listeners.set(type, listener);
  }
  removeEventListener(type) { this.listeners.delete(type); }
  fire(type, key) {
    const event = { type, key, target: this, preventDefault() {}, stopPropagation() {} };
    for (let node = this; node; node = node.parentNode) node.listeners.get(type)?.(event);
  }
}

const compiled = new Map();
export function load(file, mocks) {
  const filename = fileURLToPath(new URL('../../' + file, import.meta.url));
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React, esModuleInterop: true,
      },
    });
    compiled.set(file, new Function('require', 'exports', outputText));
  }
  const local = createRequire(filename);
  const exports = {};
  compiled.get(file)(id => mocks[id] ?? local(id), exports);
  return exports;
}

export function mountRoot(t) {
  globalThis.document = {
    nodeType: 9, addEventListener() {}, removeEventListener() {},
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode: text => Object.assign(new Element('#text', 3), { nodeValue: String(text) }),
  };
  const body = document.body = new Element('body');
  document.documentElement = new Element('html');
  globalThis.window = document.defaultView = { document, HTMLElement: Element, HTMLIFrameElement: class {} };
  globalThis.HTMLElement = Element;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const opener = body.appendChild(new Element('button'));
  opener.focus();
  const host = body.appendChild(new Element('div'));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  return { root, host, opener };
}

export function mount(t, { chat = false, initialTab = 'cast' } = {}) {
  const { root, host, opener } = mountRoot(t);
  const auth = { user: { id: 'owner' }, loading: false, isAuthenticated: true };
  const story = { id: 'book', title: 'The lighthouse', cast: [] };
  const props = { open: false, initialTab, session: { id: 'A', storyId: story.id, messages: [] } };
  const requests = [];
  const memories = [];
  const sessions = [];
  const defer = queue => (id, { signal } = {}) => {
    const pending = Promise.withResolvers();
    queue.push({ id, signal, ...pending });
    return pending.promise; // Intentionally ignore abort to exercise invalidation.
  };
  const api = {
    getStoryLedger: defer(requests), getStoryMemories: defer(memories),
    getStory: async () => ({ story }), getPersonas: async () => [], getChatSession: defer(sessions),
  };
  const mocks = {
    'next/link': ({ children, href }) => React.createElement('a', { href }, children),
    '@/lib/api': { api },
    '@/context/auth-context': { useAuth: () => auth },
    '@/context/live-announcer-context': { useLiveAnnouncer: () => ({ announce() {} }) },
    '@/context/user-preferences-context': { useUserPreferences: () => ({ accountPreferences: { chat: {}, audio: {} } }) },
    '@/lib/sound-effects': { playUiCue() {} },
    '@/components/chat/inline-roleplay-text': { InlineRoleplayText: ({ text }) => text },
    './story-studio-editors': { safeStoryImgSrc: () => '/cover.webp' },
    '../chat/chat-skeleton': load('components/chat/chat-skeleton.tsx', {}),
    '@/components/ui/double-bezel': { DoubleBezel: ({ children }) => React.createElement('div', null, children) },
    '@/components/ui/status-banner': { StatusBanner: ({ children }) => React.createElement('div', { role: 'alert' }, children) },
    './story-hud': { StoryHud: () => null }, './story-slash-bar': { StorySlashBar: () => null },
    './multi-speaker-content': { MultiSpeakerContent: () => null },
  };
  for (const file of ['lib/routes.ts', 'lib/utils.ts', 'lib/tabs-navigation.ts', 'hooks/use-modal-focus-trap.ts',
    'components/ui/tabs.tsx', 'components/ui/modal-dialog.tsx', 'lib/chat-utils.ts', 'lib/client-resilience.ts']) {
    mocks['@/' + file.split('.')[0]] = load(file, mocks);
  }
  const { StoryDrawer } = mocks['./story-drawer'] = load('components/story/story-drawer.tsx', mocks);
  if (chat) {
    mocks['@/lib/story-folio-slip'] = load('lib/story-folio-slip.ts', mocks);
    mocks['./story-folio-slip.module.css'] = { transcript: 'folio-transcript', seam: 'folio-seam', count: 'folio-count',
      clip: 'folio-clip', returnButton: 'folio-return', dismiss: 'folio-dismiss' };
    mocks['./story-folio-slip'] = load('components/story/story-folio-slip.tsx', mocks);
  }
  const View = chat ? load('components/story/story-chat-view.tsx', mocks).StoryChatView : StoryDrawer;
  const frames = [];
  function render() {
    const viewProps = chat ? { storyId: story.id, initialSessionId: props.session.id } : {
      ...props, story, storyState: null, onClose: () => { props.open = false; render(); },
    };
    // Profiler runs at commit, including the first frame before passive effects clear state.
    root.render(React.createElement(React.Profiler, { id: 'drawer', onRender: () => frames.push(host.textContent) },
      React.createElement(View, viewProps)));
  }
  const tab = value => host.all.find(n => n.dataset.tabValue === value);
  return {
    host, auth, opener, tab, requests, memories, sessions, frames,
    text: () => host.textContent,
    button: label => host.all.find(n => n.tagName === 'BUTTON' && n.textContent === label),
    async show(patch = {}) {
      frames.length = 0;
      Object.assign(props, patch);
      await act(async () => render());
      assert.ok(frames.length);
    },
    async click(node) {
      assert.ok(node, 'Expected a rendered control');
      await act(async () => { node.focus(); node.fire('click'); });
    },
    async key(key) {
      await act(async () => {
        if (key === 'Escape') host.all.find(n => n.tagName === 'DIALOG' && n.open).fire('cancel');
        else document.activeElement.fire('keydown', key);
      });
    },
  };
}
