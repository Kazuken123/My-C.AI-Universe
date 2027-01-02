import { workspaceHeaderModule } from './workspace-header.fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import { DEFAULT_ACCOUNT_PREFERENCES } from '../../../shared/domain/user-preferences.js';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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
    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
      if (k === 'data-tab-value') this.dataset.tabValue = String(v);
    }
    focus() { this.ownerDocument.activeElement = this; }
    querySelectorAll(selector) {
      assert.equal(selector, '[role="tab"]:not([disabled]):not([aria-disabled="true"])');
      return descendants(this).filter((node) => node.getAttribute('role') === 'tab' &&
        node.getAttribute('disabled') === null && node.getAttribute('aria-disabled') !== 'true');
    }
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
  return { doc, win };
}

function loadModule(relativePath, mocks, cache = new Map()) {
  const filename = path.join(frontendRoot, relativePath);
  if (cache.has(filename)) return cache.get(filename).exports;
  const loaded = { exports: {} };
  cache.set(filename, loaded);
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = (id) => {
    if (id in mocks) return mocks[id];
    if (id === '@/components/ui/workspace-header') return workspaceHeaderModule;
    if (id.startsWith('@/')) {
      const relative = id.slice(2);
      const file = [relative + '.ts', relative + '.tsx'].find((candidate) =>
        fs.existsSync(path.join(frontendRoot, candidate)));
      return loadModule(file, mocks, cache);
    }
    return createRequire(filename)(id);
  };
  new Function('require', 'module', 'exports', js)(localRequire, loaded, loaded.exports);
  return loaded.exports;
}

function descendants(node) {
  return node.childNodes.flatMap((child) => [child, ...descendants(child)]);
}

function props(node) {
  return node[Object.keys(node).find((name) => name.startsWith('__reactProps$'))];
}

function content(node) {
  return node.nodeValue ?? (node.childNodes.length ? node.childNodes.map(content).join('') : node.textContent || '');
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(t) {
  const { win, doc } = installDomShim();
  const listeners = new Set();
  const media = {
    matches: false,
    addEventListener: (type, listener) => { assert.equal(type, 'change'); listeners.add(listener); },
    removeEventListener: (type, listener) => { assert.equal(type, 'change'); listeners.delete(listener); },
  };
  win.matchMedia = (query) => {
    assert.equal(query, '(max-width: 820px)');
    return media;
  };
  win.location.search = '';
  const container = doc.createElement('div');
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    assert.equal(listeners.size, 0);
    for (const name of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'IS_REACT_ACT_ENVIRONMENT']) {
      delete globalThis[name];
    }
  });

  function userFor(id) {
    return id ? { id, username: 'user-' + id, displayName: 'Account ' + id } : null;
  }
  const personaFor = (id) => ({ id: 'p-' + id, name: 'Persona ' + id, avatar: 'TR', description: '', isDefault: true });
  const calls = [];
  const pending = {};
  const onCreated = (persona) => calls.push(['callback', persona]);
  const auth = {
    user: userFor('A'),
    updateProfile: async (payload) => {
      calls.push(['profile', payload]);
      return pending.profile?.promise ?? auth.user;
    },
  };
  let preferences = DEFAULT_ACCOUNT_PREFERENCES;
  const mocks = {
    react: React,
    'next/link': ({ children, ...attrs }) => React.createElement('a', attrs, children),
    'next/navigation': { usePathname: () => '/settings' },
    '@/context/auth-context': { useAuth: () => auth },
    '@/context/user-preferences-context': {
      useUserPreferences: () => ({
        accountPreferences: preferences,
        deviceProfile: { specs: {} },
        effectiveSettings: {},
        updateAccountPreferences: async (patch) => {
          calls.push(['preferences', patch]);
          preferences = { ...preferences, storyDefaults: { ...preferences.storyDefaults, ...patch.storyDefaults } };
          if (pending.preferences) await pending.preferences.promise;
        },
      }),
    },
    '@/lib/api': { api: {
      getPersonas: async () => pending.load?.promise ?? [personaFor(auth.user.id)],
      updatePersona: async (id, payload) => {
        calls.push(['persona', id, payload]);
        return pending.persona?.promise ?? { ...payload, id };
      },
      createPersona: async (payload) => {
        calls.push(['create', payload]);
        return pending.create?.promise ?? { ...payload, id: 'created' };
      },
    } },
    '@/lib/sound-effects': { playUiCue() {} },
    '@/lib/keyboard-shortcuts': { getShortcutMode: () => 'single' },
    '@/lib/chat-utils': { getAvailableProviders: () => [] },
    '@/components/chat/inline-roleplay-text': { InlineRoleplayText: () => null },
    '@/components/ui/double-bezel': { DoubleBezel: ({ children }) => React.createElement('div', null, children) },
    '@/components/profile/avatar-uploader': {
      AvatarUploader: ({ currentAvatar, onAvatarChange, disabled }) =>
        React.createElement('button', {
          id: 'mockAvatarUploader',
          type: 'button',
          disabled,
          'data-avatar': currentAvatar,
          onClick: () => { if (!disabled) onAvatarChange('✨'); },
        }, currentAvatar),
    },
    '@/components/settings/settings-display-panel': { SettingsDisplayPanel: () => null },
    '@/components/settings/settings-chat-panel': { SettingsChatPanel: () => null },
  };
  const { SettingsWorkspace } = loadModule('components/settings/settings-workspace.tsx', mocks);
  const { PersonaForm } = loadModule('components/personas/persona-form.tsx', mocks);
  const render = (workspaceProps = {}) => act(async () => root.render(React.createElement(React.Fragment, null,
    React.createElement(SettingsWorkspace, { mode: 'page', onSaved: () => calls.push(['saved']), ...workspaceProps }),
    React.createElement(PersonaForm, { onCreated }),
  )));
  const find = (predicate) => {
    const node = descendants(container).find((child) => child.nodeType === 1 && predicate(child));
    assert.ok(node, 'Expected DOM element');
    return node;
  };
  const field = (id) => find((el) => el.getAttribute('id') === id);
  const tab = (id) => find((el) => el.getAttribute('data-tab-value') === id);
  const select = (id) => act(async () => props(tab(id)).onClick({}));
  const change = (id, value) => act(async () => props(field(id)).onChange({ target: { value } }));
  const submit = (index = 0) => act(async () => {
    props(descendants(container).filter((el) => el.tagName === 'FORM')[index]).onSubmit({ preventDefault() {} });
  });
  const switchAccount = async (id) => {
    auth.user = userFor(id);
    preferences = DEFAULT_ACCOUNT_PREFERENCES;
    await render();
  };
  return {
    calls, pending, field, container, doc, media, listeners, find, tab, select, change, submit, switchAccount, render,
  };
}

test('Account AvatarUploader stays enabled on a clean Account tab while Save Changes stays disabled until dirty', async (t) => {
  const f = fixture(t);
  await f.render();
  const uploader = f.field('mockAvatarUploader');
  const saveButton = f.find((el) => el.tagName === 'BUTTON' && el.getAttribute('type') === 'submit' && content(el).includes('Save Changes'));
  assert.equal(Boolean(props(uploader).disabled), false, 'AvatarUploader must be interactive before other fields are edited');
  assert.equal(Boolean(props(saveButton).disabled), true, 'Save Changes must stay disabled while Account tab is clean');

  await act(async () => props(uploader).onClick());
  assert.equal(Boolean(props(saveButton).disabled), false, 'Changing only avatar must enable Save Changes');
  await f.submit();
  assert.deepEqual(f.calls.splice(0), [
    ['profile', { displayName: 'Account A', username: 'user-a', avatar: '✨' }],
    ['saved'],
  ]);
  assert.equal(Boolean(props(saveButton).disabled), true, 'Save Changes must disable again after saving');
});

test('Settings saves only the active tab’s dirty scope and preserves other drafts', async (t) => {
  const f = fixture(t);
  await f.render();
  await f.submit();
  assert.deepEqual(f.calls, []);
  await f.change('settingsDisplayName', 'Updated Account');
  await f.select('personas');
  await f.change('settingsPersonaName', 'Updated Persona');
  await f.select('story');
  await f.change('settingsGlobalUserNote', 'Updated Note');
  await f.select('account');
  await f.submit();
  assert.deepEqual(f.calls.splice(0), [
    ['profile', { displayName: 'Updated Account', username: 'user-a', avatar: '👤' }],
    ['saved'],
  ]);
  await f.select('personas');
  await f.submit();
  assert.deepEqual(f.calls.splice(0), [
    ['persona', 'p-A', { name: 'Updated Persona', avatar: 'TR', description: '', isDefault: true }],
    ['saved'],
  ]);
  await f.select('story');
  await f.submit();
  assert.deepEqual(f.calls.splice(0), [['preferences', { storyDefaults: { globalUserNote: 'Updated Note' } }]]);
  await f.submit();
  assert.deepEqual(f.calls, []);
});

for (const nextAccount of ['B', null]) {
  test('Deferred Account A saves are discarded after switching to ' + (nextAccount ?? 'guest'), async (t) => {
    const f = fixture(t);
    await f.render();
    f.pending.profile = deferred();
    f.pending.persona = deferred();
    f.pending.create = deferred();
    f.pending.preferences = deferred();
    await f.change('settingsDisplayName', 'Private A profile');
    await f.submit();
    await f.select('personas');
    await f.change('settingsPersonaName', 'Private A persona');
    await f.submit();
    await f.select('story');
    await f.change('settingsGlobalUserNote', 'Private A note');
    await f.submit();
    await f.change('persona-name', 'Private A creation');
    await f.submit(1);
    assert.deepEqual(f.calls.map(([name]) => name), ['profile', 'persona', 'preferences', 'create']);

    await f.switchAccount(nextAccount);
    if (nextAccount) {
      await f.change('settingsDisplayName', 'Unsaved B profile');
      await f.select('personas');
      await f.change('settingsPersonaName', 'Unsaved B persona');
      await f.change('persona-name', 'Unsaved B creation');
    } else {
      await f.select('story');
      assert.equal(f.field('settingsGlobalUserNote').value, '');
    }

    await act(async () => {
      f.pending.profile.reject(new Error('Private A error'));
      f.pending.persona.resolve({ id: 'p-A', name: 'Private A persona' });
      f.pending.create.resolve({ id: 'created-a', name: 'Private A creation' });
      f.pending.preferences.resolve();
    });
    assert.doesNotMatch(content(f.container), /Private A|Persona saved|Global user note saved|registered successfully/);
    assert.deepEqual(f.calls.map(([name]) => name), ['profile', 'persona', 'preferences', 'create']);
    if (nextAccount) {
      assert.match(content(f.container), /Persona B/);
      assert.equal(f.field('settingsPersonaName').value, 'Unsaved B persona');
      assert.equal(f.field('persona-name').value, 'Unsaved B creation');
      await f.select('account');
      assert.equal(f.field('settingsDisplayName').value, 'Unsaved B profile');
    }
  });
}

test('Settings tab layout, accessibility and keyboard navigation follow live media changes', async (t) => {
  const f = fixture(t);
  await f.render();
  const list = f.find((el) => el.getAttribute('role') === 'tablist');
  const press = async (key, start, result, handled = true) => {
    const target = f.tab(start);
    target.focus();
    const event = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    await act(async () => props(list).onKeyDown(event));
    assert.equal(event.defaultPrevented, handled, key);
    assert.equal(f.doc.activeElement, f.tab(result), key);
    assert.equal(f.tab(result).getAttribute('aria-selected'), 'true', key);
  };
  const orientation = (expected, direction) => {
    assert.equal(list.getAttribute('aria-orientation'), expected);
    assert.equal(list.getAttribute('data-orientation'), expected);
    assert.equal(list.style.flexDirection, direction);
  };
  orientation('vertical', 'column');
  await press('ArrowRight', 'account', 'account', false);
  await press('ArrowLeft', 'account', 'account', false);
  await press('ArrowDown', 'account', 'personas');
  await press('ArrowUp', 'personas', 'account');
  await act(async () => {
    f.media.matches = true;
    for (const listener of f.listeners) listener(f.media);
  });
  orientation('horizontal', 'row');
  await press('ArrowDown', 'account', 'account', false);
  await press('ArrowUp', 'account', 'account', false);
  await press('ArrowRight', 'account', 'personas');
  await press('ArrowLeft', 'personas', 'account');
  await press('End', 'account', 'shortcuts');
  await press('Home', 'shortcuts', 'account');
});

test('A pending initial persona list cannot replace the next account’s personas', async (t) => {
  const f = fixture(t);
  const loadA = deferred();
  f.pending.load = loadA;
  await f.render();
  delete f.pending.load;
  await f.switchAccount('B');
  await f.select('personas');
  await f.change('settingsPersonaName', 'Unsaved B draft');
  await act(async () => loadA.resolve([{ id: 'p-A', name: 'Private A persona', isDefault: true }]));
  assert.doesNotMatch(content(f.container), /Private A persona/);
  assert.match(content(f.container), /Persona B/);
  assert.equal(f.field('settingsPersonaName').value, 'Unsaved B draft');
});

test('Settings modal stays open when saving one tab while other tabs have unsaved drafts, then closes once all are saved', async (t) => {
  const f = fixture(t);
  let closeCount = 0;
  await f.render({ mode: 'modal', isOpen: true, onClose: () => { closeCount += 1; } });

  await f.change('settingsDisplayName', 'Modal Account');
  await f.select('personas');
  await f.change('settingsPersonaName', 'Modal Persona');
  await f.select('story');
  await f.change('settingsGlobalUserNote', 'Modal Note');

  await f.select('account');
  await f.submit();
  assert.equal(closeCount, 0, 'Saving Account must not close modal while Persona and Story drafts are unsaved');

  await f.select('personas');
  assert.equal(f.field('settingsPersonaName').value, 'Modal Persona', 'Unsaved Persona draft must survive Account save');
  await f.submit();
  assert.equal(closeCount, 0, 'Saving Persona must not close modal while Story draft is still unsaved');

  await f.select('story');
  assert.equal(f.field('settingsGlobalUserNote').value, 'Modal Note', 'Unsaved Story draft must survive Account and Persona saves');
  await f.submit();
  assert.equal(closeCount, 1, 'Modal closes cleanly once the last unsaved tab is saved');
});

test('Settings modal does not close on a delayed Account save when Story note becomes dirty mid-flight', async (t) => {
  const f = fixture(t);
  let closeCount = 0;
  await f.render({ mode: 'modal', isOpen: true, onClose: () => { closeCount += 1; } });

  f.pending.profile = deferred();
  await f.change('settingsDisplayName', 'Delayed Account');
  await f.submit();

  // While Account save is still in flight, edit Story note then return to Account
  await f.select('story');
  await f.change('settingsGlobalUserNote', 'Mid-flight Story Note');
  await f.select('account');

  await act(async () => { f.pending.profile.resolve(f.calls[0][1]); });
  assert.equal(closeCount, 0, 'Delayed Account save must see live mid-flight Story draft and keep modal open');

  await f.select('story');
  assert.equal(f.field('settingsGlobalUserNote').value, 'Mid-flight Story Note', 'Mid-flight Story note must be preserved');
  await f.submit();
  assert.equal(closeCount, 1, 'Modal closes once the mid-flight Story note is saved');
});
