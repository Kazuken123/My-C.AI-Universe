import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import * as chatSessionModelMod from '../../../shared/client/chat-session-model.js';
import { UniverseClient } from '../../../shared/client/universe-client.js';
import * as resilienceMod from '../../lib/client-resilience.ts';
import * as streamingStoreMod from '../../lib/streaming-buffer-store.ts';
import * as chatUtilsMod from '../../lib/chat-utils.ts';
import * as routesMod from '../../lib/routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function installDomShim(initialUrl = 'http://localhost/chat/char_1?session=sess_a&opener=Opening%20spark') {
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
      this.scrollHeight = 40;
    }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
    }
    showModal() { this.open = true; }
    close() { this.open = false; }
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
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
    removeAttribute(k) { this.attributes.delete(String(k)); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(event) {
      for (const fn of this._listeners.get(event.type) || []) fn(event);
      return true;
    }
  }

  const doc = {
    nodeType: 9,
    activeElement: null,
    documentElement: new NodeShim(1, 'html'),
    body: new NodeShim(1, 'body'),
    createElement: (tag) => {
      const n = new NodeShim(1, tag);
      n.ownerDocument = doc;
      return n;
    },
    createElementNS: (_namespace, tag) => doc.createElement(tag),
    createTextNode: (text) => {
      const n = new NodeShim(3);
      n.ownerDocument = doc;
      n.nodeValue = String(text);
      return n;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.body.ownerDocument = doc;
  doc.documentElement.ownerDocument = doc;

  const storageMap = new Map();
  const win = {
    document: doc,
    Node: NodeShim,
    Element: NodeShim,
    HTMLElement: NodeShim,
    HTMLIFrameElement: class HTMLIFrameElement extends NodeShim {},
    SVGElement: NodeShim,
    location: { href: initialUrl },
    history: {
      state: null,
      replaceState(_state, _title, nextUrl) {
        win.location.href = String(nextUrl);
      },
    },
    localStorage: {
      getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: (k) => storageMap.delete(String(k)),
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView = win;

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = win.localStorage;
  globalThis.Node = NodeShim;
  globalThis.Element = NodeShim;
  globalThis.HTMLElement = NodeShim;
  globalThis.SVGElement = NodeShim;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  return { win, doc };
}

function loadChatModules({ apiMock, onRenderMessages, onRenderMemories, inputApiRef, authRef,
  renderHistory = false, defaultProvider = 'gemini' }) {
  const inputPath = path.join(frontendRoot, 'components', 'chat', 'chat-input.tsx');
  const viewPath = path.join(frontendRoot, 'components', 'chat', 'chat-view.tsx');

  const inputCode = ts.transpileModule(fs.readFileSync(inputPath, 'utf8'), {
    fileName: inputPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const inputMod = { exports: {} };
  new Function('require', 'module', 'exports', inputCode)((id) => {
    if (id === 'react') return React;
    if (id === 'lucide-react') {
      const Icon = () => null;
      return { Send: Icon, Sparkles: Icon, Loader2: Icon };
    }
    if (id === '@/context/user-preferences-context') {
      return { useUserPreferences: () => ({ accountPreferences: { chat: { enterToSend: true } } }) };
    }
    return require(id);
  }, inputMod, inputMod.exports);

  const WrappedChatInput = (props) => {
    inputApiRef.current = props;
    return React.createElement(inputMod.exports.ChatInput, props);
  };

  const viewCode = ts.transpileModule(fs.readFileSync(viewPath, 'utf8'), {
    fileName: viewPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const viewMod = { exports: {} };
  new Function('require', 'module', 'exports', viewCode)((id) => {
    if (id === 'react') return React;
    if (id === 'next/link') {
      return function MockLink({ children }) {
        return React.createElement('a', null, children);
      };
    }
    if (id === 'lucide-react') {
      const Icon = () => null;
      return { AlertCircle: Icon, ArrowLeft: Icon, Sparkles: Icon };
    }
    if (id === '@/lib/api') return { api: apiMock };
    if (id === '@/context/auth-context') {
      return { useAuth: () => (authRef ? authRef.current : { user: { id: 'user-1', role: 'user' }, loading: false }) };
    }
    if (id === '@/context/user-preferences-context') {
      return {
        useUserPreferences: () => ({
          accountPreferences: {
            storyDefaults: { defaultProvider },
            audio: { autoTTS: false, soundEffects: false, voiceVolume: 0.5 },
          },
        }),
      };
    }
    if (id === '@/lib/client-resilience') return resilienceMod;
    if (id === '@/lib/streaming-buffer-store') return streamingStoreMod;
    if (id === '@/lib/chat-utils') return chatUtilsMod;
    if (id === '@/lib/routes') return routesMod;
    if (id === '@/lib/audio' || id === '@/lib/sound-effects') return { playUiCue() {} };
    if (id === '@/lib/active-session') return { setActiveSessionForCharacter() {} };
    if (id === '@/lib/voice-utils') return { sanitizeTextForSpeech: (t) => t };
    if (id === '../../shared/client/chat-session-model.js') return chatSessionModelMod;
    if (id === './chat-header') {
      return { ChatHeader: (props) => {
        inputApiRef.headerProps = props;
        return null;
      } };
    }
    if (id === './chat-messages') {
      return {
        ChatMessages: (props) => {
          inputApiRef.messageProps = props;
          onRenderMessages(props);
          return React.createElement('div', { 'data-testid': 'messages', 'data-session': props.messages?.length });
        },
      };
    }
    if (id === './chat-input') return { ChatInput: WrappedChatInput };
    if (id === './chat-drawer-memories') {
      return {
        ChatDrawerMemories: (props) => {
          inputApiRef.memoriesProps = props;
          onRenderMemories(props);
          return null;
        },
      };
    }
    if (id === './chat-drawer-history') {
      if (renderHistory) {
        const drawerPath = path.join(frontendRoot, 'components', 'chat', 'chat-drawer-history.tsx');
        const drawerCode = ts.transpileModule(fs.readFileSync(drawerPath, 'utf8'), {
          fileName: drawerPath,
          compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
        }).outputText;
        const drawerMod = { exports: {} };
        new Function('require', 'module', 'exports', drawerCode)((dependency) => {
          if (dependency === 'react') return React;
          if (dependency === '@/lib/api') return { api: apiMock };
          if (dependency === '@/lib/chat-utils') return chatUtilsMod;
          if (dependency === '@/lib/utils') return { cn: (...classes) => classes.filter(Boolean).join(' ') };
          if (dependency === '@/components/ui/accent-button') {
            return { AccentButton: (props) => React.createElement('button', props) };
          }
          return require(dependency);
        }, drawerMod, drawerMod.exports);
        return drawerMod.exports;
      }
      return {
        ChatDrawerHistory: (props) => {
          inputApiRef.historyProps = props;
          return null;
        },
      };
    }
    if (id === './chat-skeleton') return { ChatSkeleton: () => React.createElement('div', { 'data-testid': 'chat-skeleton' }, 'Loading chat...') };
    if (id === '@/components/ui/double-bezel') return { DoubleBezel: ({ children }) => React.createElement('div', null, children) };
    if (id === '@/components/ui/status-banner') return { StatusBanner: ({ children }) => React.createElement('div', null, children) };
    if (id === './relationship-director-modal') return { RelationshipDirectorModal: () => null };
    if (id === '../characters/voice-picker-modal') return { VoicePickerModal: () => null };
    return require(id);
  }, viewMod, viewMod.exports);

  return { ChatView: viewMod.exports.ChatView };
}

test('Start Fresh Storyline uses the account default instead of the active session model', async () => {
  const glm = 'z-ai/glm-5.3:free';
  for (const [activeProvider, defaultProvider] of [[glm, 'gemini'], ['gemini', glm]]) {
    const { doc } = installDomShim('http://localhost/chat/char_1?session=sess_a');
    const session = { id: 'sess_a', characterId: 'char_1', personaId: 'p1', provider: activeProvider, messages: [] };
    const requests = [];
    const apiMock = {
      getCharacter: async () => ({ id: 'char_1', name: 'Fixture', avatar: '' }),
      getPersonas: async () => [{ id: 'p1', name: 'Fixture persona', isDefault: true }],
      getChatSession: async () => session,
      getChatSessions: async () => [],
      createChatSession: async (body) => {
        requests.push(body);
        return { ...session, id: 'fresh', provider: body.provider };
      }
    };
    const inputApiRef = {};
    const { ChatView } = loadChatModules({
      apiMock, inputApiRef, renderHistory: true, defaultProvider,
      onRenderMessages() {}, onRenderMemories() {}
    });
    const container = doc.createElement('div');
    const root = createRoot(container);
    const allNodes = node => [node, ...node.childNodes.flatMap(allNodes)];
    try {
      await act(async () => root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: session.id })));
      await act(async () => new Promise(resolve => setTimeout(resolve, 30)));
      assert.equal(inputApiRef.headerProps.aiProvider, activeProvider);
      await act(async () => inputApiRef.headerProps.onOpenHistoryDrawer());
      const label = allNodes(container).find(node => node.tagName === 'SPAN' && node.textContent === 'Start Fresh Storyline');
      assert.equal(label?.parentNode?.tagName, 'BUTTON');
      const button = label.parentNode;
      const propsKey = Object.keys(button).find(key => key.startsWith('__reactProps$'));
      await act(async () => button[propsKey].onClick());
      assert.deepEqual(requests, [{ characterId: 'char_1', provider: defaultProvider, personaId: 'p1' }]);
      assert.equal(inputApiRef.headerProps.aiProvider, defaultProvider);
    } finally {
      await act(async () => root.unmount());
    }
  }
});

test('ChatView isolates A->B->A sessions, distinct sibling keys, drafts, committed vs uncommitted stream drops, and stale callbacks', async () => {
  const { win, doc } = installDomShim();

  const sessionsDb = {
    sess_a: {
      id: 'sess_a',
      characterId: 'char_1',
      personaId: 'p1',
      provider: 'gemini',
      messages: [{ id: 'a0', role: 'model', content: 'Greeting A', selectedVariantIndex: 0, variants: [{ id: 'va0', text: 'Greeting A' }] }],
    },
    sess_b: {
      id: 'sess_b',
      characterId: 'char_1',
      personaId: 'p1',
      provider: 'gemini',
      messages: [{ id: 'b0', role: 'model', content: 'Greeting B', selectedVariantIndex: 0, variants: [{ id: 'vb0', text: 'Greeting B' }] }],
    },
  };

  let streamBehavior = 'committed_drop';
  let getSessionShouldFail = false;
  let failedSessionId = 'sess_a';
  let heldRewind = null;
  const authRef = { current: { user: { id: 'user-1', role: 'user' }, loading: false } };
  let streamDeferred = null;
  let capturedCallbacks = null;
  let sendCalls = 0;
  let continueCalls = 0;
  let readCalls = 0;
  let rowWrites = 0;
  let continueFails = false;
  let heldRead = null;
  const apiMock = {
    getCharacter: async () => ({ id: 'char_1', name: 'Test Char', avatar: '' }),
    getPersonas: async () => [{ id: 'p1', name: 'Traveler', isDefault: true }],
    getChatSessions: async () => [sessionsDb.sess_a, sessionsDb.sess_b],
    getChatSession: async (id) => {
      readCalls += 1;
      if (heldRead && id === 'sess_a') { const read = heldRead; heldRead = null; return await read; }
      if (getSessionShouldFail && id === failedSessionId) {
        throw new Error('Read failed');
      }
      return structuredClone(sessionsDb[id]);
    },
    sendChatMessage: async (payload) => {
      if (payload?.message?.startsWith('/update ')) {
        sessionsDb[payload.sessionId].messages.push({ id: 'command_update', role: 'model', content: 'Updated synthetic command', selectedVariantIndex: 0, variants: [{ id: 'cmd_v', text: 'Updated synthetic command' }] });
        return {};
      }
      continueCalls += 1;
      if (continueFails) throw new Error('Connection failed');
      return {};
    },
    updateChatMessage: async () => { rowWrites += 1; return {message: sessionsDb.sess_a.messages[0]}; },
    rewindChatSession: async () => { rowWrites += 1; return heldRewind ? await heldRewind : structuredClone(sessionsDb.sess_a); },
    sendChatMessageStream: async (payload, onToken, onDone, opts) => {
      sendCalls += 1;
      capturedCallbacks = { payload, onToken, onDone, opts };
      if (streamBehavior === 'done') {
        const userMessage = { id: 'done_u', role: 'user', content: payload.message, selectedVariantIndex: 0, variants: [{ id: 'done_vu', text: payload.message }] };
        const aiMessage = { id: 'done_m', role: 'model', content: 'Final synthetic reply', selectedVariantIndex: 0, variants: [{ id: 'done_vm', text: 'Final synthetic reply' }] };
        sessionsDb[payload.sessionId].messages.push(userMessage, aiMessage);
        await onDone({ sessionId: payload.sessionId, response: aiMessage.content, userMessage, aiMessage });
        return;
      }
      if (streamBehavior === 'committed_drop') {
        const nextUserId = sessionsDb.sess_a.messages.some(message => message.id === 'a_u1') ? 'a_u2' : 'a_u1';
        const nextModelId = nextUserId === 'a_u1' ? 'a_m1' : 'a_m2';
        sessionsDb.sess_a.messages.push(
          { id: nextUserId, role: 'user', content: payload.message, selectedVariantIndex: 0, variants: [{ id: 'vu1', text: payload.message }] },
          { id: nextModelId, role: 'model', content: 'Saved Reply A', selectedVariantIndex: 0, variants: [{ id: 'vm1', text: 'Saved Reply A' }] }
        );
        throw new Error('SSE stream dropped before done');
      }
      if (streamBehavior === 'uncommitted_drop') {
        throw new Error('Connection failed before commit');
      }
      if (streamBehavior === 'deferred') {
        return await new Promise((resolve, reject) => {
          streamDeferred = { resolve, reject, payload };
        });
      }
    },
  };

  const renderedMessages = [];
  const inputApiRef = { current: null, historyProps: null };
  const { ChatView } = loadChatModules({
    apiMock,
    onRenderMessages: (props) => renderedMessages.push(props.messages.map((m) => m.id)),
    onRenderMemories: () => {},
    inputApiRef, authRef,
  });

  const container = doc.createElement('div');
  const root = createRoot(container);

  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  // 1. Verify opener was consumed once into A and removed from URL
  assert.equal(win.location.href.includes('opener='), false);
  const findByTag = (tag) => {
    const walk = (node) => {
      if (node.tagName === tag) return node;
      for (const c of node.childNodes || []) {
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return walk(container);
  };
  const reactProps = (node) => {
    const k = Object.keys(node).find((key) => key.startsWith('__reactProps$'));
    return k ? node[k] : null;
  };
  const taA = findByTag('TEXTAREA');
  assert.ok(taA);
  assert.equal(taA.value, 'Opening spark');

  // 2. Switch A -> B -> A: exactly one active transcript rendered per switch, A's draft stays isolated from B, B untouched
  await act(async () => {
    await inputApiRef.historyProps.onSelectSession('sess_b');
  });
  assert.deepEqual(renderedMessages.at(-1), ['b0']);
  assert.equal(findByTag('TEXTAREA').value, '', 'A opener/draft must not follow B');

  await act(async () => {
    await inputApiRef.historyProps.onSelectSession('sess_a');
  });
  assert.deepEqual(renderedMessages.at(-1), ['a0']);
  assert.equal(findByTag('TEXTAREA').value, 'Opening spark', 'A draft restores on return to A');

  // 3. Committed stream drop (missing terminal event): persisted 1 turn, rendered once, NO duplicate restorable draft
  streamBehavior = 'committed_drop';
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Committed turn' } });
  });
  await act(async () => {
    await reactProps(findByTag('BUTTON')).onClick();
  });
  assert.equal(sessionsDb.sess_a.messages.filter((m) => m.content === 'Committed turn').length, 1);
  assert.deepEqual(renderedMessages.at(-1), ['a0', 'a_u1', 'a_m1']);
  assert.equal(findByTag('TEXTAREA').value, '', 'Committed turn must NOT refill ChatInput');
  assert.deepEqual(sessionsDb.sess_b.messages.map((m) => m.id), ['b0']);

  // 4. Truly uncommitted stream drop: ChatInput recovers draft once, persisted A has no duplicate, B untouched
  streamBehavior = 'uncommitted_drop';
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Uncommitted draft' } });
  });
  await act(async () => {
    await reactProps(findByTag('BUTTON')).onClick();
  });
  assert.equal(sessionsDb.sess_a.messages.some((m) => m.content === 'Uncommitted draft'), false);
  assert.equal(findByTag('TEXTAREA').value, 'Uncommitted draft', 'Uncommitted turn must restore draft once');
  assert.deepEqual(sessionsDb.sess_b.messages.map((m) => m.id), ['b0']);

  // 5. Switch A -> B while A in-flight, settle A as PERSISTED (missing terminal), return B -> A: 1 turn, NO duplicate draft, B untouched
  streamBehavior = 'deferred';
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Switched Persisted' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  // Switch to B while A stream is pending
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.deepEqual(renderedMessages.at(-1), ['b0']);
  assert.equal(findByTag('TEXTAREA').value, '');
  // Now A commits on server and drops without terminal event while user is on B
  sessionsDb.sess_a.messages.push(
    { id: 'a_sw_u', role: 'user', content: 'Switched Persisted', selectedVariantIndex: 0, variants: [{ id: 'vswu', text: 'Switched Persisted' }] },
    { id: 'a_sw_m', role: 'model', content: 'Switched Reply', selectedVariantIndex: 0, variants: [{ id: 'vswm', text: 'Switched Reply' }] }
  );
  await act(async () => {
    streamDeferred.reject(new Error('Stream dropped while on B'));
    await new Promise((r) => setTimeout(r, 20));
  });
  // Late A callbacks must not affect B
  assert.deepEqual(renderedMessages.at(-1), ['b0']);
  assert.deepEqual(sessionsDb.sess_b.messages.map((m) => m.id), ['b0']);
  // Return B -> A: persisted turn appears once, no duplicate draft
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(sessionsDb.sess_a.messages.filter((m) => m.content === 'Switched Persisted').length, 1);
  assert.deepEqual(renderedMessages.at(-1), ['a0', 'a_u1', 'a_m1', 'a_sw_u', 'a_sw_m']);
  assert.equal(findByTag('TEXTAREA').value, '', 'Persisted turn after A->B->A must NOT restore draft');

  // 6. Switch A -> B while A in-flight, settle A as NEVER-PERSISTED, return B -> A: A recovers draft ONCE, B untouched
  streamBehavior = 'deferred';
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Switched Uncommitted' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.deepEqual(renderedMessages.at(-1), ['b0']);
  assert.equal(findByTag('TEXTAREA').value, '');
  await act(async () => {
    streamDeferred.reject(new Error('Aborted before commit'));
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(findByTag('TEXTAREA').value, '', 'Uncommitted A draft must not appear on B');
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(findByTag('TEXTAREA').value, 'Switched Uncommitted', 'Returning B->A must recover uncommitted draft once');
  assert.deepEqual(sessionsDb.sess_b.messages.map((m) => m.id), ['b0']);

  // 7. Ambiguous read failure during reconciliation does not claim no commit
  streamBehavior = 'uncommitted_drop';
  getSessionShouldFail = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Ambiguous Send' } });
  });
  await act(async () => {
    await reactProps(findByTag('BUTTON')).onClick();
  });
  const walkText = (node) => (node.nodeType === 3 ? (node.nodeValue || '') : (node.childNodes || []).map(walkText).join('') || node.textContent || '');
  assert.match(walkText(container), /Could not confirm whether your message was saved/);
  assert.equal(findByTag('TEXTAREA').value, '', 'Ambiguous failure must not blindly refill Send');

  const allNodes = node => [node, ...node.childNodes.flatMap(allNodes)];
  const getButton = label => allNodes(container).find(node => node.tagName === 'BUTTON' && walkText(node) === label);
  const sendBeforeCheck = sendCalls;
  const continueBeforeCheck = continueCalls;
  assert.equal(inputApiRef.current.disabled, true);
  assert.equal(getButton('Dismiss'), undefined, 'Ambiguous recovery cannot be dismissed while still unsafe');
  await act(async () => {
    await assert.rejects(inputApiRef.current.onSendMessage('Duplicate'), /busy/);
    await inputApiRef.current.onContinueScene();
  });
  assert.equal(sendCalls, sendBeforeCheck);
  assert.equal(continueCalls, continueBeforeCheck);
  assert.equal(inputApiRef.messageProps.mutationsPaused, true);
  assert.equal(inputApiRef.memoriesProps.mutationsPaused, true);
  await act(async () => {
    inputApiRef.messageProps.onSelectVariant('a0', 0);
    await inputApiRef.messageProps.onPinMessage('a0');
    await inputApiRef.messageProps.onEditMessage('a0', 'changed');
    await inputApiRef.messageProps.onRewindMessage('a0');
    await inputApiRef.messageProps.onRegenerate('a0');
    assert.equal(inputApiRef.memoriesProps.beginMutation(), null);
    await inputApiRef.memoriesProps.onRefreshSession();
  });
  assert.equal(rowWrites, 0, 'Unresolved turn blocks mutations which could erase its matching evidence');
  assert.equal(continueCalls, continueBeforeCheck);

  // A failed explicit read preserves the blocked operation, including its text.
  const readsBeforeFailure = readCalls;
  await act(async () => {
    const check = reactProps(getButton('Check conversation')).onClick;
    await Promise.all([check(), check()]);
  });
  assert.equal(readCalls, readsBeforeFailure + 1, 'Double click must make one read');
  assert.equal(inputApiRef.current.disabled, true);
  assert.match(walkText(container), /Could not check the conversation/);
  assert.equal(findByTag('TEXTAREA').value, '');

  // Confirm the message was not visible: restore it, but never resend automatically.
  getSessionShouldFail = false;
  const readsBeforeSuccess = readCalls;
  await act(async () => {
    await reactProps(getButton('Check conversation')).onClick();
  });
  assert.equal(readCalls, readsBeforeSuccess + 1);
  assert.equal(findByTag('TEXTAREA').value, 'Ambiguous Send');
  assert.equal(inputApiRef.current.disabled, false);
  assert.equal(sendCalls, sendBeforeCheck, 'A check is not a retry/send');
  assert.equal(continueCalls, continueBeforeCheck);
  assert.match(walkText(container), /may still be saved later/);

  // Same-event duplicate Send is blocked before a state render; then a committed
  // ambiguous operation is found by the explicit check and not restored as draft.
  streamBehavior = 'committed_drop';
  getSessionShouldFail = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Found after check' } });
  });
  const composerButton = allNodes(container).find(node => node.tagName === 'BUTTON' && reactProps(node)?.['data-mode'] === 'send');
  const sendsBeforeDouble = sendCalls;
  await act(async () => {
    const send = reactProps(composerButton).onClick;
    await Promise.all([send(), send()]);
  });
  assert.equal(sendCalls, sendsBeforeDouble + 1);
  assert.equal(inputApiRef.current.disabled, true);
  getSessionShouldFail = false;
  await act(async () => {
    await reactProps(getButton('Check conversation')).onClick();
  });
  assert.equal(inputApiRef.current.disabled, false);
  assert.equal(findByTag('TEXTAREA').value, '');
  assert.equal(sessionsDb.sess_a.messages.filter(message => message.content === 'Found after check').length, 1);
  assert.equal(sendCalls, sendsBeforeDouble + 1, 'Already saved turn must never be submitted again');
  assert.match(walkText(container), /Your message is already in the conversation/);

  // Same-tick send, regeneration, and continuation use one parent operation lock.
  streamBehavior = 'deferred';
  const callsBeforeCross = [sendCalls, continueCalls];
  await act(async () => {
    void inputApiRef.current.onSendMessage('Cross-control turn');
    void inputApiRef.messageProps.onRegenerate('a0');
    void inputApiRef.current.onContinueScene();
  });
  assert.deepEqual([sendCalls, continueCalls], [callsBeforeCross[0] + 1, callsBeforeCross[1]]);
  await act(async () => { streamDeferred.reject(new Error('Cancelled fixture')); await new Promise(r => setTimeout(r, 20)); });

  // Same-tick continuation is single-shot and failed reconciliation blocks both controls.
  continueFails = true;
  getSessionShouldFail = true;
  const callsBeforeContinue = [sendCalls, continueCalls];
  await act(async () => {
    const continuation = inputApiRef.current.onContinueScene;
    await Promise.all([continuation(), continuation(), inputApiRef.messageProps.onRegenerate('a0')]);
  });
  assert.deepEqual([sendCalls, continueCalls], [callsBeforeContinue[0], callsBeforeContinue[1] + 1]);
  assert.equal(inputApiRef.current.disabled, true);
  assert.match(walkText(container), /Could not confirm whether the continuation was saved/);
  getSessionShouldFail = false;
  let completeRead;
  heldRead = new Promise(resolve => { completeRead = resolve; });
  await act(async () => { void reactProps(getButton('Check conversation')).onClick(); });
  await act(async () => {
    await inputApiRef.messageProps.onPinMessage('a0');
    await inputApiRef.messageProps.onEditMessage('a0', 'changed');
    await inputApiRef.memoriesProps.onRefreshSession();
    assert.equal(inputApiRef.memoriesProps.beginMutation(), null);
    assert.equal(rowWrites, 0);
    completeRead(structuredClone(sessionsDb.sess_a));
    heldRead = null;
  });
  assert.equal(inputApiRef.current.disabled, false);
  assert.match(walkText(container), /No new reply was in the latest conversation/);
  assert.deepEqual([sendCalls, continueCalls], [callsBeforeContinue[0], callsBeforeContinue[1] + 1]);

  // A successful reconciliation GET does not prove that an absent Continue
  // failed to commit; the user still must explicitly check before repeating.
  const callsBeforeAbsentContinuation = continueCalls;
  await act(async () => { await inputApiRef.current.onContinueScene(); });
  assert.equal(continueCalls, callsBeforeAbsentContinuation + 1);
  assert.equal(inputApiRef.current.disabled, true);
  assert.match(walkText(container), /No new reply was in the latest conversation, but it may still be saved later/);
  await act(async () => { await reactProps(getButton('Check conversation')).onClick(); });
  assert.equal(inputApiRef.current.disabled, false);
  assert.equal(continueCalls, callsBeforeAbsentContinuation + 1);

  // A successful Send updates React while the shared model may still have the
  // same session ID but an older transcript. Swiping an old row may not remove the turn.
  streamBehavior = 'done';
  await act(async () => { await inputApiRef.current.onSendMessage('Keep this turn'); });
  assert.ok(renderedMessages.at(-1).includes('done_u'));
  assert.ok(renderedMessages.at(-1).includes('done_m'));

  // A prior debounced swipe holds the operation gate until its write has settled.
  await act(async () => {
    inputApiRef.messageProps.onSelectVariant('a0', 0);
    await assert.rejects(inputApiRef.current.onSendMessage('No race with swipe'), /busy/);
  });
  await act(async () => { await new Promise(r => setTimeout(r, 280)); });
  assert.equal(rowWrites, 1);
  assert.ok(renderedMessages.at(-1).includes('done_u'));
  assert.ok(renderedMessages.at(-1).includes('done_m'));

  // A newly restored draft must never erase content already in the composer.
  streamBehavior = 'uncommitted_drop';
  getSessionShouldFail = true;
  await act(async () => { await inputApiRef.current.onSendMessage('Earlier uncertain text'); });
  const composer = () => allNodes(container).find(node => node.tagName === 'TEXTAREA' && reactProps(node)?.['aria-label'] === 'Message');
  await act(async () => {
    // Simulates a newer draft retained before the stale render disabled input.
    reactProps(composer()).onChange({ target: { value: 'Newer draft' } });
  });
  getSessionShouldFail = false;
  await act(async () => { await reactProps(getButton('Check conversation')).onClick(); });
  const earlier = () => allNodes(container).find(node => node.tagName === 'TEXTAREA' && reactProps(node)?.['aria-label'] === 'Earlier recovered message');
  assert.equal(composer().value, 'Newer draft');
  assert.equal(earlier().value, 'Earlier uncertain text');
  const blockedSubmit = allNodes(container).find(node => node.tagName === 'BUTTON' && reactProps(node)?.['data-mode'] === 'send');
  assert.equal(reactProps(blockedSubmit).disabled, true);
  await act(async () => { reactProps(getButton('Keep current draft and discard earlier text')).onClick(); });
  assert.equal(composer().value, 'Newer draft');
  assert.equal(earlier(), undefined);

  // A delayed read from A may not clear B's draft or resolve A after a route change.
  getSessionShouldFail = true;
  await act(async () => { await inputApiRef.current.onSendMessage('Delayed uncertain text'); });
  getSessionShouldFail = false;
  let resolveOldRead;
  heldRead = new Promise(resolve => { resolveOldRead = resolve; });
  await act(async () => { void reactProps(getButton('Check conversation')).onClick(); });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  assert.equal(inputApiRef.current.sessionId, 'sess_b');
  await act(async () => { reactProps(composer()).onChange({ target: { value: 'B draft' } }); });
  await act(async () => { resolveOldRead(structuredClone(sessionsDb.sess_a)); heldRead = null; });
  assert.equal(composer().value, 'B draft');
  assert.equal(inputApiRef.current.disabled, false);
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  assert.equal(inputApiRef.current.disabled, true, 'Stale A read cannot resolve A recovery');
  assert.match(walkText(container), /Send and Continue are paused/);

  // Two scopes can simultaneously retain an earlier uncertain message and a
  // newer composer draft; B recovery must not overwrite A's recovery slot.
  await act(async () => { await reactProps(getButton('Check conversation')).onClick(); });
  assert.equal(composer().value, 'Newer draft');
  assert.equal(earlier().value, 'Delayed uncertain text');
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_b'); });
  assert.equal(composer().value, 'B draft');
  failedSessionId = 'sess_b';
  getSessionShouldFail = true;
  await act(async () => { await inputApiRef.current.onSendMessage('B earlier uncertain text'); });
  getSessionShouldFail = false;
  await act(async () => { await reactProps(getButton('Check conversation')).onClick(); });
  assert.equal(composer().value, 'B draft');
  assert.equal(earlier().value, 'B earlier uncertain text');
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_a'); });
  assert.equal(composer().value, 'Newer draft');
  assert.equal(earlier().value, 'Delayed uncertain text');
  // Once a conflict was shown, clearing the newer draft is not an implicit
  // acknowledgement, even after another scope's conflict replaced the visible panel.
  await act(async () => { reactProps(composer()).onChange({ target: { value: '' } }); });
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_b'); });
  assert.equal(earlier().value, 'B earlier uncertain text');
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_a'); });
  assert.equal(composer().value, '');
  assert.equal(earlier().value, 'Delayed uncertain text');
  await act(async () => { reactProps(composer()).onChange({ target: { value: 'Newer draft' } }); });
  // Consume exact A ID only.
  await act(async () => { reactProps(getButton('Keep current draft and discard earlier text')).onClick(); });
  assert.equal(composer().value, 'Newer draft');
  assert.equal(earlier(), undefined);
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_b'); });
  assert.equal(composer().value, 'B draft');
  assert.equal(earlier().value, 'B earlier uncertain text');
  // Explicit restore moves earlier text only if the writer has emptied the composer.
  await act(async () => { reactProps(composer()).onChange({ target: { value: '' } }); });
  await act(async () => { reactProps(getButton('Use earlier text in empty composer')).onClick(); });
  assert.equal(composer().value, 'B earlier uncertain text');
  assert.equal(earlier(), undefined);

  // Serialize disruptive row writes, including a held rewind competing with edit/pin.
  await act(async () => { await inputApiRef.historyProps.onSelectSession('sess_a'); });
  let resolveRewind;
  heldRewind = new Promise(resolve => { resolveRewind = resolve; });
  const beforeRewind = rowWrites;
  globalThis.confirm = () => true;
  await act(async () => {
    void inputApiRef.messageProps.onRewindMessage('a0');
    assert.equal(await inputApiRef.messageProps.onEditMessage('a0', 'Cannot race rewind'), false);
    await inputApiRef.messageProps.onPinMessage('a0');
    assert.equal(inputApiRef.memoriesProps.beginMutation(), null);
  });
  assert.equal(rowWrites, beforeRewind + 1);
  await act(async () => { resolveRewind(structuredClone(sessionsDb.sess_a)); heldRewind = null; });
  delete globalThis.confirm;
  assert.equal(inputApiRef.current.disabled, false);

  // A manual refresh started before /update must not overwrite the
  // command's newer transaction result when its old GET finally returns.
  getSessionShouldFail = false;
  streamBehavior = 'uncommitted_drop';
  await act(async () => { await inputApiRef.current.onSendMessage('Show recovery actions'); });
  if (earlier()) await act(async () => { reactProps(getButton('Keep current draft and discard earlier text')).onClick(); });
  assert.ok(getButton('Refresh'));
  const staleSnapshot = structuredClone(sessionsDb.sess_a);
  let resolveStaleRefresh;
  heldRead = new Promise(resolve => { resolveStaleRefresh = resolve; });
  await act(async () => { void reactProps(getButton('Refresh')).onClick(); });
  await act(async () => { await inputApiRef.current.onSendMessage('/update mood: Calm'); });
  assert.ok(renderedMessages.at(-1).includes('command_update'));
  await act(async () => { resolveStaleRefresh(staleSnapshot); });
  assert.ok(renderedMessages.at(-1).includes('command_update'), 'Old GET must never erase newer command result');

  // Account transition drops both recovered and ordinary drafts, even if route IDs coincide.
  failedSessionId = 'sess_a';
  getSessionShouldFail = true;
  await act(async () => { await inputApiRef.current.onSendMessage('Prior account only'); });
  getSessionShouldFail = false;
  await act(async () => { await reactProps(getButton('Check conversation')).onClick(); });
  assert.equal(earlier().value, 'Prior account only');
  authRef.current = { user: { id: 'user-new', role: 'user' }, loading: false };
  await act(async () => { root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' })); });
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  assert.equal(composer().value, '');
  assert.equal(earlier(), undefined);




  await act(async () => {
    root.unmount();
  });
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.localStorage;
  delete globalThis.Node;
  delete globalThis.Element;
  delete globalThis.HTMLElement;
  delete globalThis.SVGElement;
});

test('ChatView gates first new-account render, keeps drafts across route loading, and delivers recovery on fast B->A return', async () => {
  const { win, doc } = installDomShim();

  const sessionsDb = {
    sess_a: {
      id: 'sess_a',
      characterId: 'char_1',
      personaId: 'p1',
      provider: 'gemini',
      messages: [{ id: 'a0', role: 'model', content: 'Greeting A', selectedVariantIndex: 0, variants: [{ id: 'va0', text: 'Greeting A' }] }],
    },
    sess_b: {
      id: 'sess_b',
      characterId: 'char_1',
      personaId: 'p1',
      provider: 'gemini',
      messages: [{ id: 'b0', role: 'model', content: 'Greeting B', selectedVariantIndex: 0, variants: [{ id: 'vb0', text: 'Greeting B' }] }],
    },
    sess_u2: {
      id: 'sess_u2',
      characterId: 'char_1',
      personaId: 'p1',
      provider: 'gemini',
      messages: [{ id: 'u2_0', role: 'model', content: 'Greeting User 2', selectedVariantIndex: 0, variants: [{ id: 'vu20', text: 'Greeting User 2' }] }],
    },
  };

  let ignoreAbort = false;
  let holdGetSession = null;
  let streamDeferred = null;
  let reconcileDeferred = null;
  let failGetCharacter = false;
  const authRef = { current: { user: { id: 'user-1', role: 'user' }, loading: false } };
  const renderedMessages = [];

  const apiMock = {
    getCharacter: async () => {
      if (failGetCharacter) throw new Error('Character unavailable');
      return { id: 'char_1', name: 'Ayla', initialAffinity: 0 };
    },
    getPersonas: async () => [{ id: 'p1', name: 'Traveler', isDefault: true }],
    getChatSessions: async () => [authRef.current.user.id === 'user-2' ? sessionsDb.sess_u2 : sessionsDb.sess_a],
    getChatSession: async (id) => {
      if (holdGetSession) {
        await holdGetSession;
      }
      if (reconcileDeferred && id === 'sess_a') {
        const p = reconcileDeferred.promise;
        reconcileDeferred = null;
        return p;
      }
      return structuredClone(sessionsDb[id]);
    },
    createChatSession: async () => structuredClone(sessionsDb.sess_a),
    sendChatMessageStream: async (_payload, _onToken, onDone, opts) => {
      return new Promise((resolve, reject) => {
        streamDeferred = { resolve, reject, onDone };
        opts?.abortController?.signal?.addEventListener('abort', () => {
          if (ignoreAbort) return;
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    },
  };

  const inputApiRef = { current: null, historyProps: null };
  const { ChatView } = loadChatModules({
    apiMock,
    onRenderMessages: (props) => renderedMessages.push(props.messages.map((m) => m.id)),
    onRenderMemories: () => {},
    inputApiRef,
    authRef,
  });

  const container = doc.createElement('div');
  const root = createRoot(container);
  const findByTag = (tag) => {
    const walk = (node) => {
      if (node.tagName === tag) return node;
      for (const child of node.childNodes || []) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    return walk(container);
  };
  const reactProps = (node) => {
    const k = Object.keys(node).find((key) => key.startsWith('__reactProps$'));
    return k ? node[k] : null;
  };
  const walkText = (node) => (node.nodeType === 3 ? (node.nodeValue || '') : (node.childNodes || []).map(walkText).join('') || node.textContent || '');

  // 1. Load sess_a for user-1, type draft, then unmount ChatInput via route switch loading (A -> B -> A)
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Route reload draft' } });
  });
  // Trigger route-level session switch (causes loading=true and unmounts ChatInput briefly)
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(findByTag('TEXTAREA').value, '');
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(findByTag('TEXTAREA').value, 'Route reload draft', 'Draft must survive ChatInput unmount during route loading');

  // 2. Fast B -> A return BEFORE A reconciliation settles:
  //    Send on A, switch A -> B, return B -> A while reconcileDeferred is still pending, then settle as persisted
  let resolveReconcile;
  reconcileDeferred = {
    promise: new Promise((resolve) => {
      resolveReconcile = resolve;
    }),
  };
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.deepEqual(renderedMessages.at(-1), ['b0']);
  // Return to A via route immediately while reconcileDeferred is still pending
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_a' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.deepEqual(renderedMessages.at(-1), ['a0']);
  // Now A's original send reconciliation settles as PERSISTED while A is already active again
  sessionsDb.sess_a.messages.push(
    { id: 'a_fast_u', role: 'user', content: 'Route reload draft', selectedVariantIndex: 0, variants: [{ id: 'vfu', text: 'Route reload draft' }] },
    { id: 'a_fast_m', role: 'model', content: 'Fast reply', selectedVariantIndex: 0, variants: [{ id: 'vfm', text: 'Fast reply' }] }
  );
  await act(async () => {
    resolveReconcile(structuredClone(sessionsDb.sess_a));
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.deepEqual(renderedMessages.at(-1), ['a0', 'a_fast_u', 'a_fast_m']);
  assert.equal(findByTag('TEXTAREA').value, '', 'Persisted fast B->A return must not restore draft');
  assert.match(walkText(container), /Connection interrupted after your message was saved/);

  // 3. Switch user-1 -> user-2 with user-2 load held: first render must show ChatSkeleton, never user-1 transcript!
  let releaseUser2;
  holdGetSession = new Promise((resolve) => {
    releaseUser2 = resolve;
  });
  const countBeforeAccountSwitch = renderedMessages.length;
  authRef.current = { user: { id: 'user-2', role: 'user' }, loading: false };
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  assert.equal(renderedMessages.length, countBeforeAccountSwitch, 'First render of user-2 must NOT render user-1 ChatMessages');
  assert.match(walkText(container), /Loading chat/);

  await act(async () => {
    releaseUser2();
    holdGetSession = null;
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.deepEqual(renderedMessages.at(-1), ['u2_0']);

  // 4. Deleted recovered draft must not reappear after ChatInput remounts
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Recover once then delete' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    streamDeferred.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(findByTag('TEXTAREA').value, 'Recover once then delete');
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: '' } });
  });
  assert.equal(findByTag('TEXTAREA').value, '');
  // Remount ChatInput via route switch B -> A
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(findByTag('TEXTAREA').value, '', 'Deleted recovered draft must not reappear after remount');

  // 5. Late non-aborting SSE onDone after A -> B -> A reconciles persisted turn into active A
  ignoreAbort = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Late onDone msg' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    await streamDeferred.onDone({
      sessionId: 'sess_u2',
      response: 'Late SSE reply',
      userMessage: { id: 'u2_late_u', role: 'user', content: 'Late onDone msg', selectedVariantIndex: 0, variants: [{ id: 'vl1', text: 'Late onDone msg' }] },
      aiMessage: { id: 'u2_late_m', role: 'model', content: 'Late SSE reply', selectedVariantIndex: 0, variants: [{ id: 'vl2', text: 'Late SSE reply' }] },
    });
    streamDeferred.resolve();
    await new Promise((r) => setTimeout(r, 20));
  });
  ignoreAbort = false;
  assert.deepEqual(renderedMessages.at(-1), ['u2_0', 'u2_late_u', 'u2_late_m']);

  // 5b. Late onDone arriving WHILE A is reloading with a held pre-commit snapshot still delivers the turn upon activation
  ignoreAbort = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Reload race onDone' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  let releaseReloadU2;
  holdGetSession = new Promise((resolve) => {
    releaseReloadU2 = resolve;
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  // onDone arrives while B is still active and sess_u2 reload is held
  await act(async () => {
    await streamDeferred.onDone({
      sessionId: 'sess_u2',
      response: 'Reload race reply',
      userMessage: { id: 'u2_race_u', role: 'user', content: 'Reload race onDone', selectedVariantIndex: 0, variants: [{ id: 'vru', text: 'Reload race onDone' }] },
      aiMessage: { id: 'u2_race_m', role: 'model', content: 'Reload race reply', selectedVariantIndex: 0, variants: [{ id: 'vrm', text: 'Reload race reply' }] },
    });
    streamDeferred.resolve();
  });
  await act(async () => {
    releaseReloadU2();
    holdGetSession = null;
    await new Promise((r) => setTimeout(r, 30));
  });
  ignoreAbort = false;
  assert.deepEqual(renderedMessages.at(-1), ['u2_0', 'u2_race_u', 'u2_race_m']);

  // 5c. Uncommitted non-AbortError after A remounts still recovers draft into the current ChatInput
  ignoreAbort = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Non-abort remount draft' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await act(async () => {
    streamDeferred.reject(new Error('Network dropped'));
    await new Promise((r) => setTimeout(r, 20));
  });
  ignoreAbort = false;
  assert.equal(findByTag('TEXTAREA').value, 'Non-abort remount draft', 'Uncommitted non-AbortError after remount must recover draft in current composer');
  assert.match(walkText(container), /Network dropped/);
  const dismissBtn = (() => {
    const walk = (node) => {
      if (node.tagName === 'BUTTON' && walkText(node) === 'Dismiss') return node;
      for (const child of node.childNodes || []) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    return walk(container);
  })();
  await act(async () => {
    reactProps(dismissBtn).onClick();
  });

  // 5d. Missing-terminal committed recovery while A reload is held with pre-commit snapshot still renders persisted turn
  ignoreAbort = true;
  await act(async () => {
    reactProps(findByTag('TEXTAREA')).onChange({ target: { value: 'Reload race drop' } });
  });
  await act(async () => {
    void reactProps(findByTag('BUTTON')).onClick();
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_b' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  let releasePreCommitReload;
  holdGetSession = new Promise((resolve) => {
    releasePreCommitReload = resolve;
  });
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
  // Persist on server and drop stream without terminal event while A's reload is held on pre-commit snapshot
  const preCommitU2 = structuredClone(sessionsDb.sess_u2);
  sessionsDb.sess_u2.messages.push(
    { id: 'u2_drop_u', role: 'user', content: 'Reload race drop', selectedVariantIndex: 0, variants: [{ id: 'vdu', text: 'Reload race drop' }] },
    { id: 'u2_drop_m', role: 'model', content: 'Drop race reply', selectedVariantIndex: 0, variants: [{ id: 'vdm', text: 'Drop race reply' }] }
  );
  await act(async () => {
    holdGetSession = null; // allow recovery GET inside catch to read latest committed sess_u2 immediately
    streamDeferred.reject(new Error('Stream dropped during reload'));
    await new Promise((r) => setTimeout(r, 20));
  });
  // Now release the held pre-commit snapshot for A's initWorkspace (getChatSession reads preCommitU2 after holdGetSession resolves)
  sessionsDb.sess_u2 = preCommitU2;
  await act(async () => {
    releasePreCommitReload();
    await new Promise((r) => setTimeout(r, 30));
  });
  ignoreAbort = false;
  assert.deepEqual(renderedMessages.at(-1), ['u2_0', 'u2_drop_u', 'u2_drop_m']);

  // 6. Initial load failure for a new account must show Unable to Load Scene + Try again, not endless skeleton
  failGetCharacter = true;
  authRef.current = { user: { id: 'user-3', role: 'user' }, loading: false };
  await act(async () => {
    root.render(React.createElement(ChatView, { characterId: 'char_1', initialSessionId: 'sess_u2' }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.match(walkText(container), /Unable to Load Scene/);
  assert.match(walkText(container), /Try again/);

  await act(async () => {
    root.unmount();
  });
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.localStorage;
  delete globalThis.Node;
  delete globalThis.Element;
  delete globalThis.HTMLElement;
  delete globalThis.SVGElement;
});


test('a fresh Character chat keeps its first draft after a pre-turn 429 and resends without reloading', async () => {
  const { doc } = installDomShim('http://localhost/chat?id=char_1');
  const session = { id: 'fresh', characterId: 'char_1', provider: 'gemini', messages: [] };
  const requests = [];
  let blocked = true;
  let recoveryReads = 0;
  const client = new UniverseClient({
    baseUrl: 'http://localhost',
    bindChatRequestIds: true,
    fetchImpl: async (url, init) => {
      assert.equal(url, 'http://localhost/api/chat?stream=true');
      const payload = JSON.parse(init.body);
      requests.push(payload);
      if (blocked) {
        return Response.json({
          error: 'API rate limit exceeded.',
          rateLimited: true,
          retryAfter: 1,
        }, { status: 429 });
      }
      const done = { requestId: payload.requestId, done: true, sessionId: session.id, response: 'Welcome.' };
      return new Response(`data: ${JSON.stringify(done)}\n\n`, {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  const apiMock = {
    getCharacter: async () => ({ id: 'char_1', name: 'Fixture', avatar: '' }),
    getPersonas: async () => [],
    getChatSessions: async () => [],
    createChatSession: async () => session,
    getChatSession: async () => {
      recoveryReads++;
      throw new Error('API rate limit exceeded.');
    },
    sendChatMessageStream: client.sendChatMessageStream.bind(client),
  };
  const renderedMessages = [];
  const { ChatView } = loadChatModules({
    apiMock,
    onRenderMessages: props => renderedMessages.push(props.messages.map(message => message.content)),
    onRenderMemories() {},
    inputApiRef: {},
  });
  const container = doc.createElement('div');
  const root = createRoot(container);
  const allNodes = node => [node, ...node.childNodes.flatMap(allNodes)];
  const props = node => node[Object.keys(node).find(key => key.startsWith('__reactProps$'))];
  try {
    await act(async () => root.render(React.createElement(ChatView, { characterId: 'char_1' })));
    await act(async () => new Promise(resolve => setTimeout(resolve, 30)));
    const composer = allNodes(container).find(node => node.tagName === 'TEXTAREA');
    assert.ok(composer);
    const send = () => props(composer).onKeyDown({
      key: 'Enter', nativeEvent: {}, preventDefault() {},
    });

    await act(async () => props(composer).onChange({ target: { value: 'First message' } }));
    await act(async () => send());
    assert.equal(composer.value, 'First message');
    assert.deepEqual(renderedMessages.at(-1), []);
    assert.equal(recoveryReads, 0);
    assert.equal(requests.length, 1);

    blocked = false;
    await act(async () => send());
    assert.equal(composer.value, '');
    assert.deepEqual(renderedMessages.at(-1), ['First message', 'Welcome.']);
    assert.deepEqual(requests.map(({ sessionId, message }) => [sessionId, message]), [
      [session.id, 'First message'], [session.id, 'First message'],
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});
