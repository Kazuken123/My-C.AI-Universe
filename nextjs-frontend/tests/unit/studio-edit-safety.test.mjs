import { characterStudioFrameModule, storyStudioFrameModule } from './workspace-header.fixture.mjs';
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
import * as sceneSparkDraftMod from '../../lib/scene-spark-draft.ts';
import * as studioPreviewReturnMod from '../../lib/studio-preview-return.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function installDomShim() {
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
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.get(String(k)) ?? null; }
    removeAttribute(k) { this.attributes.delete(String(k)); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent() { return true; }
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
  const win = {
    document: doc,
    Node: NodeShim,
    Element: NodeShim,
    HTMLElement: NodeShim,
    HTMLIFrameElement: class HTMLIFrameElement extends NodeShim {},
    SVGElement: NodeShim,
    location: { href: 'http://localhost/stories/create' },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView = win;

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.Node = NodeShim;
  globalThis.Element = NodeShim;
  globalThis.HTMLElement = NodeShim;
  globalThis.SVGElement = NodeShim;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return { doc };
}

function collectText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  const childText = (node.childNodes || []).map(collectText).join('');
  return childText || node.textContent || '';
}

function findAll(node, pred, out = []) {
  if (pred(node)) out.push(node);
  for (const c of node.childNodes || []) findAll(c, pred, out);
  return out;
}

function reactProps(node) {
  const k = Object.keys(node).find((key) => key.startsWith('__reactProps$'));
  return k ? node[k] : null;
}

function loadStoryStudio({ apiMock, authRef, searchRef }) {
  const studioPath = path.join(frontendRoot, 'components', 'story', 'story-studio.tsx');
  const code = ts.transpileModule(fs.readFileSync(studioPath, 'utf8'), {
    fileName: studioPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)((id) => {
    if (id === 'react') return React;
    if (id === 'next/link') {
      return function MockLink({ href, children, onClick }) {
        return React.createElement('a', { href, onClick }, children);
      };
    }
    if (id === 'next/navigation') {
      return {
        useRouter: () => ({ push() {} }),
        useSearchParams: () => new URLSearchParams(searchRef.current),
      };
    }
    if (id === '@/context/auth-context') return { useAuth: () => authRef.current };
    if (id === '@/lib/api') return { api: apiMock };
    if (id === '@/lib/routes') return routesMod;
    if (id === './studio/story-studio-types') {
      return {
        MAX_WIKI_ARCS: 4,
        MAX_WIKI_CAST: 6,
        createEmptyDraft: (originType = 'wiki', creator = '@you') => ({
          id: null,
          originType,
          title: '',
          tagline: '',
          worldPremise: '',
          worldRules: '',
          toneStyle: 'Cinematic ensemble drama',
          coverImage: '',
          wikiSourceUrl: '',
          creator,
          cast: [],
          arcs: [],
          eventDeck: [],
          canonOverrides: [],
          lorebooks: [],
          startingHooks: [],
          genreTags: [],
        }),
        normalizeDraft: (story, originType = 'wiki', creator = '@you') => ({
          id: story.id ?? null,
          originType: story.originType || originType,
          title: story.title || '',
          tagline: story.tagline || '',
          worldPremise: story.worldPremise || '',
          worldRules: story.worldRules || '',
          toneStyle: story.toneStyle || 'Cinematic ensemble drama',
          coverImage: story.coverImage || '',
          wikiSourceUrl: story.wikiSourceUrl || '',
          creator: story.creator || creator,
          cast: story.cast || [],
          arcs: story.arcs || [],
          eventDeck: story.eventDeck || [],
          canonOverrides: story.canonOverrides || [],
          lorebooks: story.lorebooks || [],
          startingHooks: story.startingHooks || [],
          genreTags: story.genreTags || [],
        }),
      };
    }
    if (id === './story-studio-editors') {
      return {
        ImportCharactersModal: () => null,
        safeStoryImgSrc: (src, fb) => src || fb,
      };
    }
    if (id === './studio/story-studio-frame') return storyStudioFrameModule;
    if (id === './studio/wiki-import-stage') {
      return {
        StoryOriginLanding: ({ onSelectOriginal }) =>
          React.createElement('button', { type: 'button', onClick: onSelectOriginal }, 'Select Original'),
        WikiCompileStage: () => null,
        WikiDiscoverStage: () => null,
      };
    }
    if (id === './studio/wiki-alter-stage') return { WikiAlterStage: () => null };
    if (id === './studio/original-wizard-stage') {
      return {
        OriginalWizardStage: ({ draft, setDraft }) =>
          React.createElement('div', null, [
            React.createElement('span', { key: 'title' }, draft.title),
            React.createElement('button', {
              key: 'edit',
              type: 'button',
              onClick: () => setDraft((d) => ({ ...d, title: 'Unsaved Title' })),
            }, 'Type Draft'),
            React.createElement('button', {
              key: 'tag',
              type: 'button',
              onClick: () => setDraft((d) => ({ ...d, genreTags: ['Mystery'] })),
            }, 'Add Tag Only'),
          ]),
      };
    }
    return require(id);
  }, mod, mod.exports);
  return mod.exports.StoryStudio;
}

function loadCharacterStudio({ apiMock, searchRef }) {
  const studioPath = path.join(frontendRoot, 'components', 'characters', 'character-studio.tsx');
  const code = ts.transpileModule(fs.readFileSync(studioPath, 'utf8'), {
    fileName: studioPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', code)((id) => {
    if (id === 'react') return React;
    if (id === 'next/link') {
      return function MockLink({ href, children }) {
        return React.createElement('a', { href }, children);
      };
    }
    if (id === 'next/navigation') {
      return {
        useRouter: () => ({ push() {} }),
        useSearchParams: () => new URLSearchParams(searchRef.current),
      };
    }
    if (id === '@/context/auth-context') return { useAuth: () => ({ user: { id: 'u1', role: 'user' }, loading: false }) };
    if (id === '@/lib/api') return { api: apiMock };
    if (id === '@/lib/auth') return authMod;
    if (id === '@/lib/routes') return routesMod;
    if (id === '@/lib/scene-spark-draft') return sceneSparkDraftMod;
    if (id === '@/lib/studio-preview-return') return studioPreviewReturnMod;
    if (id === '@/lib/form-a11y') return formA11yMod;
    if (id === '@/lib/client-resilience') return resilienceMod;
    if (id === '@/lib/character-utils') return { RELATIONSHIP_STAGE_PRESETS: ['Stranger / Neutral'], PRESET_AVATAR_SEEDS: ['seed1'] };
    if (id === '@/lib/utils') return { cn: (...xs) => xs.filter(Boolean).join(' ') };
    if (id === 'lucide-react') {
      const Icon = () => null;
      return { Sparkles: Icon, Shuffle: Icon, ArrowRight: Icon, Loader2: Icon, CheckCircle2: Icon, AlertCircle: Icon, Mic: Icon, X: Icon };
    }
    if (id === '@/components/ui/double-bezel') return { DoubleBezel: ({ children }) => React.createElement('div', null, children) };
    if (id === '@/components/ui/editor-skeleton') return { EditorSkeleton: () => React.createElement('div', null, 'Loading') };
    if (id === '@/components/ui/form-field') {
      return {
        FormField: ({ children }) =>
          React.createElement('div', null, typeof children === 'function' ? children({ id: 'mock-field' }) : children),
      };
    }
    if (id === '@/components/ui/status-banner') return { StatusBanner: () => null };
    if (id === '@/components/ui/accent-button') {
      return { AccentButton: ({ children, type, disabled }) => React.createElement('button', { type, disabled }, children) };
    }
    if (id === './voice-picker-modal' || id === '@/components/characters/voice-picker-modal') return { VoicePickerModal: () => null };
    if (id === './studio/ai-assistant-panel' || id === './studio/synthesis-accelerators') return { AiAssistantPanel: () => null, SynthesisAccelerators: () => null };
    if (id === './studio/avatar-expressions-panel') return { AvatarExpressionsPanel: () => null };
    if (id === './studio/expression-pack-panel') return { ExpressionPackPanel: () => null };
    if (id === './studio/character-form-fields') {
      return {
        CharacterDeepFields: () => null,
        CharacterFormFields: ({ name, onNameChange }) =>
          React.createElement('input', { value: name, onChange: (e) => onNameChange(e.target.value) }),
      };
    }
    if (id === './studio/character-studio-frame') return characterStudioFrameModule;
    if (id === './studio/character-live-preview') return { CharacterLivePreview: () => null };
    if (id === './studio/character-preview-panel') return { CharacterPreviewPanel: () => null };
    if (id === './studio/scene-spark-guide') return { SceneSparkGuide: () => null };
    return require(id);
  }, mod, mod.exports);
  return mod.exports.CharacterStudio;
}

test('StoryStudio blocks failed edit from updating old ID, renders guest sign-in immediately, and confirms Switch Mode before discarding draft', async () => {
  const { doc } = installDomShim();
  const updateCalls = [];
  const authRef = { current: { user: null, loading: false } };
  const searchRef = { current: 'id=story_old' };
  const apiMock = {
    getStory: async () => { throw new Error('Story fetch failed'); },
    updateStory: async (id, payload) => { updateCalls.push({ id, payload }); return { story: { id } }; },
    createStory: async () => ({ story: { id: 'story_new' } }),
  };

  const StoryStudio = loadStoryStudio({ apiMock, authRef, searchRef });
  const container = doc.createElement('div');
  const root = createRoot(container);

  // 1. Guest with ?id=story_old sees Sign In immediately, never stuck loading
  await act(async () => {
    root.render(React.createElement(StoryStudio));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  assert.match(collectText(container), /Sign in to build Story Worlds/);

  // 2. Signed-in user whose getStory('story_old') fails sees Retry + New Story, never falls through to landing/updateStory
  authRef.current = { user: { id: 'u1', username: 'alice' }, loading: false };
  await act(async () => {
    root.render(React.createElement(StoryStudio));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.match(collectText(container), /Could not load Story for editing/);
  assert.equal(updateCalls.length, 0);

  // 3. New Original story with unsaved draft prompts confirmation before Switch Mode discards it
  searchRef.current = '';
  const newStoryLink = findAll(container, (n) => n.tagName === 'A' && collectText(n) === 'New Story')[0];
  await act(async () => {
    reactProps(newStoryLink).onClick({ preventDefault() {} });
  });
  const selectOrigBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Select Original')[0];
  await act(async () => {
    reactProps(selectOrigBtn).onClick();
  });
  const typeBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Type Draft')[0];
  await act(async () => {
    reactProps(typeBtn).onClick();
  });
  assert.match(collectText(container), /Unsaved Title/);

  const switchBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Switch Mode')[0];
  await act(async () => {
    reactProps(switchBtn).onClick();
  });
  assert.match(collectText(container), /Switching modes will discard your current draft/);
  assert.match(collectText(container), /Unsaved Title/);

  const discardBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Discard & Switch')[0];
  await act(async () => {
    reactProps(discardBtn).onClick();
  });
  assert.match(collectText(container), /Select Original/);

  // Tags-only draft must also trigger Switch Mode confirmation
  const selectOrigBtn2 = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Select Original')[0];
  await act(async () => {
    reactProps(selectOrigBtn2).onClick();
  });
  const tagBtn = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Add Tag Only')[0];
  await act(async () => {
    reactProps(tagBtn).onClick();
  });
  const switchBtn2 = findAll(container, (n) => n.tagName === 'BUTTON' && collectText(n) === 'Switch Mode')[0];
  await act(async () => {
    reactProps(switchBtn2).onClick();
  });
  assert.match(collectText(container), /Switching modes will discard your current draft/);

  await act(async () => {
    root.unmount();
  });
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.Node;
  delete globalThis.Element;
  delete globalThis.HTMLElement;
  delete globalThis.SVGElement;
});

test('CharacterStudio ignores delayed Character A response after route switches to B and saves to B only', async () => {
  const { doc } = installDomShim();
  const searchRef = { current: 'edit=char_a' };
  let resolveA;
  let resolveB;
  const updateCalls = [];
  const apiMock = {
    getCharacter: (id) => new Promise((resolve) => {
      if (id === 'char_a') resolveA = resolve;
      else resolveB = resolve;
    }),
    updateCharacter: async (id, payload) => {
      updateCalls.push({ id, name: payload.name });
      return { id, name: payload.name };
    },
  };

  const CharacterStudio = loadCharacterStudio({ apiMock, searchRef });
  const container = doc.createElement('div');
  const root = createRoot(container);

  await act(async () => {
    root.render(React.createElement(CharacterStudio));
  });
  // Switch route to char_b BEFORE char_a finishes loading
  searchRef.current = 'edit=char_b';
  await act(async () => {
    root.render(React.createElement(CharacterStudio));
  });

  await act(async () => {
    resolveB({ id: 'char_b', name: 'Character B', greeting: 'Hi B' });
  });
  // Now delayed char_a resolves: must be ignored!
  await act(async () => {
    resolveA({ id: 'char_a', name: 'Character A', greeting: 'Hi A' });
  });

  const nameInput = findAll(container, (n) => n.tagName === 'INPUT')[0];
  assert.equal(nameInput.value, 'Character B');

  const form = findAll(container, (n) => n.tagName === 'FORM')[0];
  await act(async () => {
    await reactProps(form).onSubmit({ preventDefault() {} });
  });
  assert.deepEqual(updateCalls, [{ id: 'char_b', name: 'Character B' }]);

  // Switching from Character B while save is in flight must not leave Character C stuck in Saving
  searchRef.current = 'edit=char_c';
  await act(async () => {
    root.render(React.createElement(CharacterStudio));
  });
  await act(async () => {
    resolveB({ id: 'char_c', name: 'Character C', greeting: 'Hi C' });
  });
  const submitBtnC = findAll(container, (n) => n.tagName === 'BUTTON' && n.type === 'submit')[0];
  assert.equal(Boolean(submitBtnC?.disabled), false, 'Character C must not remain stuck in Saving');

  await act(async () => {
    root.unmount();
  });
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.Node;
  delete globalThis.Element;
  delete globalThis.HTMLElement;
  delete globalThis.SVGElement;
});
