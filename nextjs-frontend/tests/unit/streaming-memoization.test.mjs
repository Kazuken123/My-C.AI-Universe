import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React, { act, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as storyFolio from '../../lib/story-folio-slip.ts';
import { createStreamingBufferStore } from '../../lib/streaming-buffer-store.ts';
import { getErrorMessage, isAbortError, runAsyncAction } from '../../lib/client-resilience.ts';
import { ChatSessionModel } from '../../../shared/client/chat-session-model.js';
import {
  MAX_STORY_REGEN_INSTRUCTION_CHARS,
  STORY_WRITING_STYLE_BY_ID,
  normalizeStoryWritingStyle,
} from '../../../shared/domain/story-style.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Minimal DOM shim so React 18 createRoot + act runs natively in Node tests
// ---------------------------------------------------------------------------
function installDomShim() {
  class NodeShim {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.nodeName = tagName.toUpperCase();
      this.tagName = tagName.toUpperCase();
      this.childNodes = [];
      if (this.tagName === 'SELECT') this.options = this.childNodes;
      this.parentNode = null;
      this.attributes = new Map();
      this.style = {
        setProperty(name, value) {
          this[name] = value;
        },
        removeProperty(name) {
          delete this[name];
        },
      };
      this.dataset = {};
      this._listeners = new Map();
      this.scrollTop = 0;
      this.scrollHeight = 1200;
      this.clientHeight = 400;
      this.className = '';
      this.value = '';
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] || null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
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
      child.parentNode = this;
      const idx = this.childNodes.indexOf(before);
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'class') this.className = String(v);
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(ev) {
      for (const fn of this._listeners.get(ev.type) || []) fn(ev);
      return true;
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue ?? '';
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      if (this.nodeType === 3) {
        this.nodeValue = String(v);
      } else {
        this.childNodes = [];
        if (v) this.appendChild(globalThis.document.createTextNode(String(v)));
      }
    }
    querySelectorAll(selector) {
      const results = [];
      const visit = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (selector === '[data-turn-id]' && child.attributes.has('data-turn-id')) {
              results.push(child);
            }
            visit(child);
          }
        }
      };
      visit(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    getBoundingClientRect() {
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    }
    focus() {}
  }

  const doc = new NodeShim(9, '#document');
  doc.documentElement = new NodeShim(1, 'html');
  doc.body = new NodeShim(1, 'body');
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => {
    const el = new NodeShim(1, tag);
    el.ownerDocument = doc;
    return el;
  };
  doc.createElementNS = (_, tag) => doc.createElement(tag);
  doc.createTextNode = (txt) => {
    const n = new NodeShim(3, '#text');
    n.nodeValue = String(txt);
    n.ownerDocument = doc;
    return n;
  };
  doc.createComment = (txt) => {
    const n = new NodeShim(8, '#comment');
    n.nodeValue = String(txt);
    n.ownerDocument = doc;
    return n;
  };
  doc.defaultView = globalThis;

  globalThis.window = globalThis;
  globalThis.document = doc;
  globalThis.HTMLElement = NodeShim;
  globalThis.HTMLIFrameElement = class HTMLIFrameElement {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText: () => {} } },
      configurable: true,
    });
  }
  return doc;
}

const stableAuthMock = { user: { id: 'u1', displayName: 'Traveler' }, loading: false };
const stableLiveAnnouncerMock = { announce: () => {}, clear: () => {} };
const stableUserPreferencesMock = {
  accountPreferences: {
    chat: {
      style: 'modern',
      readingWidth: 'auto',
      textSize: 'md',
      proseFont: 'sans',
      enterToSend: true,
      autoScroll: true,
      showSuggestedActions: true,
      showExpressionBadges: true,
    },
    storyDefaults: {
      defaultProvider: 'gemini',
      writingStyle: 'default',
      outputLength: 'default',
      thinkingDepth: 'off',
      directorEffort: 'medium',
      globalUserNote: '',
    },
    audio: {
      autoTTS: false,
      voiceVolume: 0.85,
      speechRate: 1.0,
      soundEffects: false,
    },
  },
  hydrated: true,
};

// ---------------------------------------------------------------------------
// Transpile TSX components in-memory with lightweight module resolver
// ---------------------------------------------------------------------------
function loadTsxModule(relPath, customMocks = {}) {
  const fullPath = path.resolve(frontendRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(customMocks, specifier)) {
      return customMocks[specifier];
    }
    if (specifier === 'react') return React;
    if (specifier === 'lucide-react') {
      return new Proxy(
        {},
        {
          get: (_, prop) => (props) =>
            React.createElement('span', { 'data-icon': String(prop), className: props?.className }),
        }
      );
    }
    if (specifier === '@/lib/utils') {
      return { cn: (...args) => args.filter(Boolean).join(' ') };
    }
    if (specifier === '@/components/ui/accent-button') {
      return loadTsxModule('components/ui/accent-button.tsx');
    }
    if (specifier === '@/components/chat/inline-roleplay-text') {
      return loadTsxModule('components/chat/inline-roleplay-text.tsx');
    }
    if (specifier === '@/lib/character-utils') {
      return { resolveAvatarUrl: (url) => url || '/avatar.png' };
    }
    if (specifier === '@/lib/chat-utils') {
      return {
        getInitials: (name = 'TR') => String(name).slice(0, 2).toUpperCase(),
        stripStreamingRelState: (text = '') =>
          String(text).replace(/\[\[REL_STATE:[\s\S]*?(?:\]\]|$)/g, '').trim(),
        stripStreamingStateTags: (text = '') =>
          String(text).replace(/\[\[(?:REL_STATE|STORY_STATE):[\s\S]*?(?:\]\]|$)/g, '').trim(),
        clearActiveSessionForStory: () => {},
        getActiveSessionForStory: () => null,
        getAvailableProviders: () => [{ id: 'gemini', label: 'Gemini' }],
        GLM_REASONING_LEVELS: [{ id: 'off', label: 'Off' }],
        normalizeReasoningLevel: (v) => v || 'off',
        resolveSupportedProvider: (v) => v || 'gemini',
        setActiveSessionForStory: () => {},
      };
    }
    if (specifier === './story-folio-slip') return loadTsxModule('components/story/story-folio-slip.tsx');
    if (specifier === '@/lib/story-folio-slip') return storyFolio;
    if (specifier === './story-folio-slip.module.css') {
      return { transcript: 'folio-transcript', seam: 'folio-seam', count: 'folio-count', clip: 'folio-clip',
        returnButton: 'folio-return', dismiss: 'folio-dismiss' };
    }
    if (specifier === '@/lib/streaming-buffer-store') {
      return { createStreamingBufferStore };
    }
    if (specifier.endsWith('character-expressions.js')) {
      return {
        resolveCharacterExpressionAvatar: (char) => char?.avatar || '/avatar.png',
        resolveStorySpeakerAvatar: (member) => ({
          avatar: member?.avatar || '',
          expression: 'neutral',
        }),
      };
    }
    if (specifier.endsWith('chat-session-model.js')) {
      return { ChatSessionModel };
    }
    if (specifier === './story-studio-editors') {
      return { safeStoryImgSrc: (src) => src || '/cover.png' };
    }
    if (specifier === 'next/link') {
      return {
        __esModule: true,
        default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children),
      };
    }
    if (specifier === '@/lib/routes') {
      return { storyChatHref: (id) => `/chat/story/${id}`, storyLobbyHref: (id) => `/stories/${id}` };
    }
    if (specifier === '@/lib/api') {
      return { api: {} };
    }
    if (specifier === '@/lib/client-resilience') {
      return { getErrorMessage, isAbortError, runAsyncAction };
    }
    if (specifier === '@/context/auth-context') {
      return { useAuth: () => stableAuthMock };
    }
    if (specifier === '@/context/live-announcer-context') {
      return { useLiveAnnouncer: () => stableLiveAnnouncerMock };
    }
    if (specifier === '@/context/user-preferences-context') {
      return { useUserPreferences: () => stableUserPreferencesMock };
    }
    if (specifier === '@/lib/sound-effects') {
      return { playUiCue: () => {} };
    }
    if (specifier.endsWith('story-style.js')) {
      return {
        MAX_STORY_REGEN_INSTRUCTION_CHARS,
        STORY_WRITING_STYLE_BY_ID,
        normalizeStoryWritingStyle,
      };
    }
    if (specifier === '@/components/ui/modal-dialog') {
      return {
        ModalDialog: ({ isOpen, children, ...rest }) =>
          isOpen ? React.createElement('dialog', { open: true, ...rest }, children) : null,
      };
    }
    if (specifier === '@/components/ui/status-banner') {
      return {
        StatusBanner: ({ children, ...rest }) => React.createElement('div', rest, children),
      };
    }
    return require(specifier);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
test('createStreamingBufferStore notifies subscribers on append/set/reset and deduplicates no-ops', () => {
  const store = createStreamingBufferStore();
  let notifications = 0;
  const unsub = store.subscribe(() => {
    notifications += 1;
  });

  assert.equal(store.getSnapshot(), '');
  store.reset(); // already empty -> no-op
  assert.equal(notifications, 0);

  store.append(''); // empty token -> no-op
  assert.equal(notifications, 0);

  store.append('Hello');
  store.append(' world');
  assert.equal(store.getSnapshot(), 'Hello world');
  assert.equal(notifications, 2);

  store.set('Hello world'); // identical -> no-op
  assert.equal(notifications, 2);

  store.reset();
  assert.equal(store.getSnapshot(), '');
  assert.equal(notifications, 3);

  unsub();
  store.append('after unsub');
  assert.equal(notifications, 3);
});

test('ChatMessages isolates streaming tokens so historical ChatMessageRow and FormattedRoleplayText execute zero re-renders', () => {
  const doc = installDomShim();
  const chatMessagesMod = loadTsxModule('components/chat/chat-messages.tsx');
  const { ChatMessages, ChatMessageRow, FormattedRoleplayText } = chatMessagesMod;

  // Verify React.memo wrappers exist
  const REACT_MEMO_TYPE = Symbol.for('react.memo');
  assert.equal(ChatMessageRow.$$typeof, REACT_MEMO_TYPE, 'ChatMessageRow must be wrapped with React.memo');
  assert.equal(FormattedRoleplayText.$$typeof, REACT_MEMO_TYPE, 'FormattedRoleplayText must be wrapped with React.memo');

  // Wrap underlying memo .type to count actual renders of each historical row and formatter
  const rowRenderCounts = new Map();
  const origRowType = ChatMessageRow.type;
  ChatMessageRow.type = function TrackedChatMessageRow(props) {
    rowRenderCounts.set(props.msg.id, (rowRenderCounts.get(props.msg.id) || 0) + 1);
    return origRowType(props);
  };

  let formatterCalls = 0;
  const origFormatterType = FormattedRoleplayText.type;
  FormattedRoleplayText.type = function TrackedFormattedRoleplayText(props) {
    formatterCalls += 1;
    return origFormatterType(props);
  };

  const character = { id: 'char_1', name: 'Aurelia', avatar: '/aurelia.png' };
  const initialMessages = Array.from({ length: 30 }, (_, i) => ({
    id: `msg_${i}`,
    role: i % 2 === 0 ? 'user' : 'model',
    content: `*Turn ${i}* **bold** dialogue line.`,
    selectedVariantIndex: 0,
    variants:
      i === 29
        ? [
            { id: 'v0', text: '*Turn 29* **take 1**', createdAt: '2026-01-01T00:00:00Z' },
            { id: 'v1', text: '*Turn 29* **take 2**', createdAt: '2026-01-01T00:00:01Z' },
          ]
        : [],
    isPinned: false,
    rating: 0,
    createdAt: '2026-01-01T00:00:00Z',
  }));

  const streamingStore = createStreamingBufferStore();
  let setHarnessState;
  const noop = () => {};

  function Harness() {
    const [state, setState] = useState({ messages: initialMessages, isStreaming: true });
    setHarnessState = setState;
    const stableSelect = useCallback(noop, []);
    const stableRegen = useCallback(noop, []);
    const stablePin = useCallback(noop, []);
    const stableEdit = useCallback(noop, []);
    const stableRewind = useCallback(noop, []);
    const stableSpeak = useCallback(noop, []);

    return React.createElement(ChatMessages, {
      character,
      messages: state.messages,
      userPersonaName: 'Traveler',
      isStreaming: state.isStreaming,
      streamingStore,
      onSelectVariant: stableSelect,
      onRegenerate: stableRegen,
      onPinMessage: stablePin,
      onEditMessage: stableEdit,
      onRewindMessage: stableRewind,
      onSpeakText: stableSpeak,
    });
  }

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(React.createElement(Harness));
  });

  // Initial mount renders 28 visible turns (pageSize = 28)
  assert.equal(rowRenderCounts.size, 28);
  const baselineRowCounts = new Map(rowRenderCounts);
  const baselineFormatterCalls = formatterCalls;

  // Stream 25 SSE tokens into the external streaming store
  const tokens = Array.from({ length: 25 }, (_, i) => (i === 0 ? '*waves* ' : `token${i} `));
  for (const tok of tokens) {
    act(() => {
      streamingStore.append(tok);
    });
  }

  // CRITICAL: Zero historical rows re-rendered across all 25 tokens!
  for (const [msgId, initialCount] of baselineRowCounts.entries()) {
    assert.equal(
      rowRenderCounts.get(msgId),
      initialCount,
      `Historical row ${msgId} re-rendered during token streaming`
    );
  }
  // Formatter ran ONLY for the 25 streaming bubble updates (zero historical formatter passes)
  assert.equal(
    formatterCalls - baselineFormatterCalls,
    tokens.length,
    'FormattedRoleplayText must run only for active streaming bubble updates'
  );
  assert.ok(container.textContent.includes('token24'), 'Streaming bubble rendered latest token');

  // Stream completion (onDone): commit finalized AI message and clear streaming bubble
  const finalizedAiMsg = {
    id: 'msg_30',
    role: 'model',
    content: tokens.join(''),
    selectedVariantIndex: 0,
    variants: [{ id: 'v_final', text: tokens.join(''), createdAt: '2026-01-01T00:01:00Z' }],
    isPinned: false,
    rating: 0,
    createdAt: '2026-01-01T00:01:00Z',
  };

  act(() => {
    setHarnessState((prev) => ({
      messages: [...prev.messages, finalizedAiMsg],
      isStreaming: false,
    }));
    streamingStore.reset();
  });

  // Earlier historical rows (msg_3 .. msg_28) stayed untouched even on stream commit!
  for (let i = 3; i <= 28; i += 1) {
    assert.equal(
      rowRenderCounts.get(`msg_${i}`),
      1,
      `Committed historical row msg_${i} should not re-render when new AI turn commits`
    );
  }
  assert.equal(rowRenderCounts.get('msg_30'), 1, 'Finalized AI turn rendered cleanly');
  assert.ok(!container.textContent.includes('STREAMING'), 'Streaming bubble cleared on done');

  // Variant swipe on msg_29 updates ONLY msg_29
  act(() => {
    setHarnessState((prev) => ({
      ...prev,
      messages: prev.messages.map((m) =>
        m.id === 'msg_29' ? { ...m, selectedVariantIndex: 1, content: m.variants[1].text } : m
      ),
    }));
  });
  assert.ok(container.textContent.includes('take 2'), 'Variant swipe updated targeted row');
  assert.equal(rowRenderCounts.get('msg_28'), 1, 'Untargeted row msg_28 stayed un-rendered on variant swipe');

  act(() => {
    root.unmount();
  });
});

function loadStoryView(mocks = {}) {
  return loadTsxModule('components/story/story-chat-view.tsx', {
    './multi-speaker-content': mocks['./multi-speaker-content'] ?? loadTsxModule('components/story/multi-speaker-content.tsx'),
    '../chat/chat-skeleton': loadTsxModule('components/chat/chat-skeleton.tsx'),
    '@/components/ui/double-bezel': { DoubleBezel: ({ children }) => React.createElement('div', null, children) },
    './story-hud': { StoryHud: () => null },
    './story-slash-bar': { StorySlashBar: () => null },
    './story-drawer': { StoryDrawer: () => null },
    ...mocks,
  });
}

test('Story and character messages render one, two and three asterisks safely', () => {
  const { StoryMessageRow } = loadStoryView();
  const { FormattedRoleplayText } = loadTsxModule('components/chat/chat-messages.tsx');
  const text = '*knock on the door* **Hello** ***Louder*** <b>plain</b> ___BOLD_START___ ***unfinished**';
  const story = { title: 'Scene', cast: [] };
  const row = (role, content) => React.createElement(StoryMessageRow, {
    msg: { id: 'm1', role, content }, story, userPersonaName: 'Traveler',
  });
  for (const view of [
    row('user', text),
    row('model', '**Alex**: ' + text),
    row('model', text),
    React.createElement(FormattedRoleplayText, { text }),
  ]) {
    const html = renderToStaticMarkup(view);
    assert.match(html, /<em[^>]*>knock on the door<\/em>/);
    assert.match(html, /<strong[^>]*>Hello<\/strong>/);
    assert.match(html, /<strong[^>]*><em[^>]*>Louder<\/em><\/strong>/);
    assert.match(html, /&lt;b&gt;plain&lt;\/b&gt; ___BOLD_START___ \*\*\*unfinished\*\*/);
  }
});

test('StoryChatView restores an unsaved action after stream recovery and lets the user retry', async () => {
  const doc = installDomShim();
  const container = doc.createElement('div');
  const root = createRoot(container);
  const story = { id: 'story', title: 'Scene', cast: [] };
  const session = { id: 's', mode: 'story', storyId: story.id, messages: [] };
  let composer;
  let attempts = 0;
  const api = {
    getStory: async () => ({ story }),
    getPersonas: async () => [],
    getChatSession: async () => structuredClone(session),
    sendStoryTurnStream: async ({ message }, callbacks) => {
      if (++attempts === 1) {
        const error = new Error('Generation failed');
        callbacks.onError?.(error);
        throw error;
      }
      const userMessage = { id: 'u' + attempts, role: 'user', content: message };
      const aiMessage = { id: 'a' + attempts, role: 'model', content: 'Come in.' };
      session.messages = [...session.messages, userMessage, aiMessage];
      if (attempts === 3) throw new Error('Connection closed after the server saved the turn');
      await callbacks.onDone({ userMessage, aiMessage });
    },
  };
  const { StoryChatView } = loadStoryView({
    '@/lib/api': { api },
    './story-slash-bar': { StorySlashBar: props => { composer = props; return null; } },
  });
  try {
    await act(async () => root.render(React.createElement(StoryChatView, { storyId: story.id, initialSessionId: session.id })));
    act(() => composer.onChange('*knock*'));
    await act(async () => composer.onSend(composer.value));
    assert.equal(composer.isStreaming, false);
    assert.equal(composer.value, '*knock*');
    assert.match(container.textContent, /Generation failed/);
    assert.equal(container.querySelectorAll('[data-turn-id]').length, 0);
    await act(async () => composer.onSend(composer.value));
    assert.equal(composer.value, '');
    assert.doesNotMatch(container.textContent, /Generation failed/);
    assert.match(container.textContent, /Come in/);
    assert.equal(container.querySelectorAll('[data-turn-id]').length, 2);
    // A later identical action was committed, but its completion frame was lost.
    await act(async () => composer.onSend('*knock*'));
    assert.equal(container.querySelectorAll('[data-turn-id]').length, 4);
    assert.equal(composer.value, '');
    assert.doesNotMatch(container.textContent, /Connection closed/);
  } finally {
    act(() => root.unmount());
  }
});

test('StoryChatView isolates ChatSessionModel token emissions so historical StoryMessageRow and MultiSpeakerContent execute zero re-renders', async () => {
  const doc = installDomShim();
  const multiSpeakerMod = loadTsxModule('components/story/multi-speaker-content.tsx');
  const { MultiSpeakerContent } = multiSpeakerMod;

  const storyViewMod = loadStoryView({ './multi-speaker-content': multiSpeakerMod });
  const { StoryMessageRow, StoryStreamingBubble } = storyViewMod;

  const REACT_MEMO_TYPE = Symbol.for('react.memo');
  assert.equal(MultiSpeakerContent.$$typeof, REACT_MEMO_TYPE, 'MultiSpeakerContent must be wrapped with React.memo');
  assert.equal(StoryMessageRow.$$typeof, REACT_MEMO_TYPE, 'StoryMessageRow must be wrapped with React.memo');
  assert.equal(StoryStreamingBubble.$$typeof, REACT_MEMO_TYPE, 'StoryStreamingBubble must be wrapped with React.memo');

  const rowRenderCounts = new Map();
  const origStoryRowType = StoryMessageRow.type;
  StoryMessageRow.type = function TrackedStoryMessageRow(props) {
    rowRenderCounts.set(props.msg.id, (rowRenderCounts.get(props.msg.id) || 0) + 1);
    return origStoryRowType(props);
  };

  let multiSpeakerCalls = 0;
  const origMultiSpeakerType = MultiSpeakerContent.type;
  MultiSpeakerContent.type = function TrackedMultiSpeakerContent(props) {
    multiSpeakerCalls += 1;
    return origMultiSpeakerType(props);
  };

  const story = {
    id: 'story_1',
    title: 'Starfall Abbey',
    originType: 'original',
    coverImage: '/cover.png',
    cast: [
      { id: 'c1', name: 'Lyra', avatar: '/lyra.png' },
      { id: 'c2', name: 'Kael', avatar: '/kael.png' },
    ],
  };

  const initialMessages = Array.from({ length: 12 }, (_, i) => ({
    id: `smsg_${i}`,
    role: i % 2 === 0 ? 'user' : 'model',
    content: i % 2 === 0 ? `Player turn ${i}` : `**Lyra**: *smiles* Line ${i}.\n**Kael**: Ready ${i}.`,
    selectedVariantIndex: 0,
    variants: [],
    isPinned: false,
    rating: 0,
    createdAt: '2026-01-01T00:00:00Z',
  }));

  let emitToken;
  let finishStream;
  const fakeClient = {
    sendStoryTurnStream: async (_payload, { onToken, onDone }) => {
      await new Promise((resolve) => {
        emitToken = (tok) => onToken(tok);
        finishStream = async (finalText) => {
          await onDone({
            sessionId: 'sess_story_1',
            response: finalText,
            aiMessage: {
              id: 'smsg_final',
              role: 'model',
              content: finalText,
              selectedVariantIndex: 0,
              variants: [{ id: 'sv1', text: finalText, createdAt: '2026-01-01T00:02:00Z' }],
              isPinned: false,
              rating: 0,
              createdAt: '2026-01-01T00:02:00Z',
            },
          });
          resolve();
        };
      });
    },
  };

  const model = new ChatSessionModel({
    client: fakeClient,
    setActiveSession: () => {},
    clearActiveSession: () => {},
  });
  model.setStory(story);
  model.setSession({
    id: 'sess_story_1',
    mode: 'story',
    storyId: story.id,
    messages: initialMessages,
    narrativeState: { story: { presentCastNames: ['Lyra', 'Kael'] } },
  });

  let shellRenders = 0;
  const noop = () => {};

  function StoryHarness() {
    shellRenders += 1;
    const [session, setSession] = useState(model.getState().session);
    const [storyState, setStoryState] = useState(model.getState().storyState);
    const [isStreaming, setIsStreaming] = useState(Boolean(model.getState().isStreaming));
    const scrollUpdatesRef = useRef(0);

    useEffect(() => {
      let lastSession = model.getState().session;
      let lastStoryState = model.getState().storyState || lastSession?.narrativeState?.story || null;
      let lastIsStreaming = Boolean(model.getState().isStreaming);
      return model.subscribe((st) => {
        const nextStoryState = st.storyState || st.session?.narrativeState?.story || null;
        const nextIsStreaming = Boolean(st.isStreaming);
        if (st.session !== lastSession) {
          lastSession = st.session;
          setSession(st.session);
        }
        if (nextStoryState !== lastStoryState) {
          lastStoryState = nextStoryState;
          setStoryState(nextStoryState);
        }
        if (nextIsStreaming !== lastIsStreaming) {
          lastIsStreaming = nextIsStreaming;
          setIsStreaming(nextIsStreaming);
        }
      });
    }, []);

    const onStreamUpdate = useCallback(() => {
      scrollUpdatesRef.current += 1;
    }, []);
    const stableNoop = useCallback(noop, []);

    const messages = session?.messages || [];
    return React.createElement(
      'div',
      null,
      messages.map((msg, idx) =>
        React.createElement(StoryMessageRow, {
          key: msg.id,
          msg,
          isLatest: idx === messages.length - 1,
          isStreaming: isStreaming && (idx === messages.length - 1 || (msg.variants?.length ?? 0) > 1),
          story,
          storyState,
          userPersonaName: 'Traveler',
          userInitials: 'TR',
          isEditing: false,
          editText: '',
          isCopied: false,
          onEditTextChange: stableNoop,
          onStartEdit: stableNoop,
          onCancelEdit: stableNoop,
          onSaveEdit: stableNoop,
          onCopy: stableNoop,
          onSwipeVariant: stableNoop,
          onRegenerateVariant: stableNoop,
          onTogglePin: stableNoop,
          onRewind: stableNoop,
        })
      ),
      isStreaming
        ? React.createElement(StoryStreamingBubble, {
            model,
            story,
            storyState,
            onStreamUpdate,
          })
        : null
    );
  }

  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(React.createElement(StoryHarness));
  });

  // Start a streaming story turn via ChatSessionModel
  let sendPromise;
  act(() => {
    sendPromise = model.sendMessage('What happens next?');
  });

  const shellRendersBeforeTokens = shellRenders;
  const rowCountsBeforeTokens = new Map(rowRenderCounts);
  const multiSpeakerBeforeTokens = multiSpeakerCalls;

  const streamTokens = [
    '**Lyra**: ',
    '*looks up* ',
    'The ',
    'stars ',
    'are ',
    'aligning.\n',
    '**Kael**: ',
    'Hold ',
    'the ',
    'gate!',
  ];
  for (const tok of streamTokens) {
    act(() => {
      emitToken(tok);
    });
  }

  // CRITICAL: Parent shell and all historical StoryMessageRows executed ZERO re-renders on tokens!
  assert.equal(
    shellRenders,
    shellRendersBeforeTokens,
    'StoryChatView shell must not re-render on token arrival'
  );
  for (const [msgId, countBefore] of rowCountsBeforeTokens.entries()) {
    assert.equal(
      rowRenderCounts.get(msgId),
      countBefore,
      `Historical StoryMessageRow ${msgId} re-rendered during token streaming`
    );
  }
  assert.equal(
    multiSpeakerCalls - multiSpeakerBeforeTokens,
    streamTokens.length,
    'MultiSpeakerContent must run only for the active StoryStreamingBubble on token arrival'
  );
  assert.ok(container.textContent.includes('gate!'), 'StoryStreamingBubble rendered streamed tokens');

  // Finalize stream cleanly via onDone
  await act(async () => {
    await finishStream(streamTokens.join(''));
    await sendPromise;
  });

  assert.equal(rowRenderCounts.get('smsg_final'), 1, 'Finalized story turn rendered once');
  assert.equal(rowRenderCounts.get('smsg_0'), 1, 'Historical story row smsg_0 never re-rendered');

  act(() => {
    root.unmount();
    model.destroy();
  });
});

test('ChatView, StoryChatView, and chrome components preserve streaming isolation invariants', () => {
  const chatViewSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/chat/chat-view.tsx'), 'utf8');
  const storyViewSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/story/story-chat-view.tsx'), 'utf8');
  const chatHeaderSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/chat/chat-header.tsx'), 'utf8');
  const chatInputSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/chat/chat-input.tsx'), 'utf8');
  const storyHudSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/story/story-hud.tsx'), 'utf8');
  const storySlashBarSrc = fs.readFileSync(path.resolve(frontendRoot, 'components/story/story-slash-bar.tsx'), 'utf8');

  // ChatView must not hold streamingBuffer in React state
  assert.doesNotMatch(chatViewSrc, /useState\s*\([^)]*\)\s*;?\s*\/\/.*streamingBuffer|\[streamingBuffer,\s*setStreamingBuffer\]/);
  assert.match(chatViewSrc, /createStreamingBufferStore\(/);
  assert.match(chatViewSrc, /streamingStore=\{streamingBufferStoreRef\.current\}/);

  // StoryChatView must not store streamingBuffer in top-level state or set it in model.subscribe
  assert.doesNotMatch(storyViewSrc, /\[streamingBuffer,\s*setStreamingBuffer\]/);
  assert.doesNotMatch(storyViewSrc, /setStreamingBuffer\(/);
  assert.match(storyViewSrc, /<StoryStreamingBubble/);

  // Chrome components wrapped with React.memo
  assert.match(chatHeaderSrc, /export const ChatHeader = React\.memo\(/);
  assert.match(chatInputSrc, /export const ChatInput = React\.memo\(/);
  assert.match(storyHudSrc, /export const StoryHud = React\.memo\(/);
  assert.match(storySlashBarSrc, /export const StorySlashBar = React\.memo\(/);
});


test('Character and Story use the same reader loading shell with Story-specific HUD placeholder', () => {
  const { ChatSkeleton } = loadTsxModule('components/chat/chat-skeleton.tsx');
  const character = renderToStaticMarkup(React.createElement(ChatSkeleton));
  const story = renderToStaticMarkup(React.createElement(ChatSkeleton, { story: true }));
  for (const page of [character, story]) {
    assert.match(page, /class="atlas-chat-reader atlas-chat-loading" aria-busy="true"/);
    assert.match(page, /atlas-chat-load-composer/);
    assert.equal((page.match(/atlas-chat-load-turn/g) || []).length, 3);
  }
  assert.match(character, /role="status">Opening chat/);
  assert.doesNotMatch(character, /atlas-chat-load-story-hud/);
  assert.match(story, /role="status">Entering ensemble Story World/);
  assert.match(story, /atlas-chat-load-story-hud" aria-hidden="true"/);
});

test('Chat pair shares reading rail gutter without replacing account reading width or Story controls', () => {
  const read = file => fs.readFileSync(path.resolve(frontendRoot, file), 'utf8');
  const css = read('styles/atlas-chat.css');
  const character = read('components/chat/chat-input.tsx');
  const story = read('components/story/story-slash-bar.tsx');
  for (const composer of [character, story]) {
    assert.match(composer, /className="atlas-chat-composer [^"\n]*pt-3 pb-3\.5 md:pt-3\.5 md:pb-4/);
    assert.match(composer, /className="[^"\n]*atlas-chat-composer-inner/);
  }
  assert.match(css, /\.atlas-chat-reader \.atlas-chat-composer,\s*\.atlas-chat-reader \.atlas-chat-transcript\s*\{\s*padding-inline: var\(--atlas-chat-gutter\);/);
  assert.match(css, /scrollbar-gutter: stable both-edges/);
  assert.match(css, /\.story-suggested-actions\s*\{[^}]*width: min\(100%, calc\(var\(--atlas-reading-width, 55rem\) \+ 2 \* var\(--atlas-chat-gutter\)\)\)/);
  assert.match(story, /story-slash-palette/);
  assert.match(story, /story-autoplay-btn/);
  assert.match(read('components/story/story-chat-view.tsx'), /if \(authLoading \|\| \(user && loading\)\) return <ChatSkeleton story \/>/);
});


test('Pair shares identity type and recovery surfaces while retaining distinct action semantics', () => {
  const read = file => fs.readFileSync(path.resolve(frontendRoot, file), 'utf8');
  const characterHeader = read('components/chat/chat-header.tsx');
  const character = read('components/chat/chat-view.tsx');
  const story = read('components/story/story-chat-view.tsx');
  for (const header of [characterHeader, story]) {
    assert.match(header, /<h1 className="atlas-chat-title">/);
    assert.match(header, /<p className="atlas-chat-subtitle/);
  }
  for (const page of [character, story]) {
    assert.match(page, /<StatusBanner variant="error" unstyled className="flex min-h-\[400px\] items-center justify-center p-4">/);
    assert.match(page, /<DoubleBezel coreClassName="p-8 text-center space-y-4 max-w-md">/);
    assert.match(page, /<button type="button" className="btn-ghost btn-sm" onClick=\{\(\) => setActionError\(''\)\}/);
  }
  assert.match(character, /!needsTurnCheck && <button/);
  assert.match(character, /Check conversation/);
  assert.match(story, /Story Lobby/);
  assert.match(story, /<StoryHud/);
  assert.match(characterHeader, /Relationship dynamics/);
});


test('Character rows reserve avatar and gap room, wrap long content/actions and keep touch targets', () => {
  const read = file => fs.readFileSync(path.resolve(frontendRoot, file), 'utf8');
  const css = read('styles/atlas-chat.css');
  const messages = read('components/chat/chat-messages.tsx');
  assert.match(css, /\.atlas-turn-bubble-wrap\s*\{[^}]*max-inline-size: min\(calc\(100% - 2\.75rem\), calc\(var\(--atlas-reading-width, 55rem\) - 4\.25rem\)\);[^}]*min-inline-size: 0;[^}]*overflow-wrap: anywhere;/s);
  assert.match(css, /\.atlas-turn-bubble-wrap > :is\(div, span\)\s*\{[^}]*max-inline-size: 100%/s);
  assert.match(css, /\.atlas-character-turn-actions,\s*\.atlas-character-take-switcher\s*\{[^}]*flex-wrap: wrap;/s);
  assert.match(css, /\.atlas-chat-reader \.atlas-character-turn-actions button,\s*\.atlas-chat-reader \.atlas-character-take-switcher button\s*\{[^}]*min-inline-size: 44px;[^}]*min-block-size: 44px;/s);
  assert.equal((messages.match(/atlas-turn-bubble-wrap flex min-w-0/g) || []).length, 3, 'User, AI and streaming flex child can shrink');
  assert.equal((messages.match(/atlas-turn-actions atlas-character-turn-actions/g) || []).length, 2, 'Both user and AI action groups opt in');
  assert.match(messages, /atlas-character-take-switcher/);
  assert.doesNotMatch(messages, /<span>&bull;<\/span>/, 'Decorative separators are hidden from accessibility and on touch rows');
});
