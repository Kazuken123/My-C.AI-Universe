import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import * as sharedPrefs from '../../../shared/domain/user-preferences.js';
import * as authToken from '../../../shared/client/auth-token.js';
import { UniverseClient } from '../../../shared/client/universe-client.js';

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
      this.style = {
        setProperty(name, value) { this[name] = value; },
        removeProperty(name) { delete this[name]; },
      };
      this.dataset = {};
      this._listeners = new Map();
      this.className = '';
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
    dispatchEvent(event) {
      for (const fn of this._listeners.get(event.type) || []) fn(event);
      return true;
    }
  }

  const storageMap = new Map();
  const localStorage = {
    get length() { return storageMap.size; },
    key(i) { return Array.from(storageMap.keys())[i] ?? null; },
    getItem(k) { return storageMap.has(String(k)) ? storageMap.get(String(k)) : null; },
    setItem(k, v) { storageMap.set(String(k), String(v)); },
    removeItem(k) { storageMap.delete(String(k)); },
    clear() { storageMap.clear(); },
  };

  let cookieStore = '';
  const doc = {
    nodeType: 9,
    activeElement: null,
    get cookie() { return cookieStore; },
    set cookie(val) {
      const str = String(val);
      const [pair] = str.split(';');
      const eq = pair.indexOf('=');
      if (eq < 0) return;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const map = new Map();
      for (const part of cookieStore.split(';').map((s) => s.trim()).filter(Boolean)) {
        const i = part.indexOf('=');
        if (i >= 0) map.set(part.slice(0, i), part.slice(i + 1));
      }
      if (/max-age=0/i.test(str) || /expires=Thu, 01 Jan 1970/i.test(str)) {
        map.delete(name);
      } else {
        map.set(name, value);
      }
      cookieStore = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    },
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

  const windowListeners = new Map();
  const win = {
    document: doc,
    Node: NodeShim,
    Element: NodeShim,
    HTMLElement: NodeShim,
    HTMLIFrameElement: class HTMLIFrameElement extends NodeShim {},
    SVGElement: NodeShim,
    localStorage,
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    screen: { width: 1440, height: 900 },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    navigator: { hardwareConcurrency: 8, deviceMemory: 16 },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { windowListeners.get(type)?.delete(fn); },
    dispatchEvent(event) {
      for (const fn of windowListeners.get(event.type) || []) fn(event);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
  };
  doc.defaultView = win;

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorage;
  globalThis.Node = NodeShim;
  globalThis.Element = NodeShim;
  globalThis.HTMLElement = NodeShim;
  globalThis.SVGElement = NodeShim;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  return { win, doc, localStorage, storageMap };
}

function loadPreferencesModule(authStateRef) {
  const filePath = path.join(frontendRoot, 'context', 'user-preferences-context.tsx');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (id) => {
    if (id === 'react') return React;
    if (id === '@/context/auth-context') {
      return { useAuth: () => authStateRef.current };
    }
    if (id === '@/lib/auth') {
      return { getAuthToken: authToken.getAuthToken };
    }
    if (id === '@/lib/device-specs') {
      return { readDeviceSpecs: () => ({ viewportWidth: 1440, viewportHeight: 900, screenWidth: 1440, screenHeight: 900, devicePixelRatio: 1 }) };
    }
    if (id === '../../shared/domain/user-preferences.js') {
      return sharedPrefs;
    }
    return require(id);
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(localRequire, mod, mod.exports, filePath, path.dirname(filePath));
  return mod.exports;
}

test('getAccountPreferencesStorageKey scopes guest and each account distinctly', () => {
  assert.equal(typeof sharedPrefs.getAccountPreferencesStorageKey, 'function');
  const guestKey = sharedPrefs.getAccountPreferencesStorageKey(null);
  const keyA = sharedPrefs.getAccountPreferencesStorageKey('user-a');
  const keyB = sharedPrefs.getAccountPreferencesStorageKey('user-b');
  assert.notEqual(guestKey, sharedPrefs.ACCOUNT_PREFERENCES_STORAGE_KEY);
  assert.notEqual(keyA, guestKey);
  assert.notEqual(keyB, guestKey);
  assert.notEqual(keyA, keyB);
});

test('UserPreferencesProvider clears account-specific note on logout and A->B switch while preserving display settings and rejecting stale updates', async () => {
  const { win, doc, localStorage } = installDomShim();

  // Seed unowned legacy key to prove it is quarantined from guest and new users
  localStorage.setItem(
    sharedPrefs.ACCOUNT_PREFERENCES_STORAGE_KEY,
    JSON.stringify({ storyDefaults: { globalUserNote: 'LEGACY_SECRET_NOTE' } })
  );

  let resolvePendingSave;
  const authStateRef = {
    current: {
      user: {
        id: 'user-a',
        role: 'user',
        preferences: {
          storyDefaults: { globalUserNote: 'User A private canon note', writingStyle: 'literary' },
        },
      },
      updatePreferences: () =>
        new Promise((resolve) => {
          resolvePendingSave = resolve;
        }),
    },
  };

  const { UserPreferencesProvider, useUserPreferences } = loadPreferencesModule(authStateRef);
  let latestCtx = null;

  function Probe() {
    latestCtx = useUserPreferences();
    return null;
  }

  const container = doc.createElement('div');
  const root = createRoot(container);

  await act(async () => {
    root.render(React.createElement(UserPreferencesProvider, null, React.createElement(Probe)));
  });

  // 1. User A is active and has device-local display override + private note
  assert.equal(latestCtx.accountPreferences.storyDefaults.globalUserNote, 'User A private canon note');
  await act(async () => {
    latestCtx.updateDisplayPreferences({ uiScale: '120' });
  });
  assert.equal(latestCtx.displayPreferences.uiScale, '120');

  // Start an in-flight preference save for User A that will resolve AFTER logout
  let savePromise;
  await act(async () => {
    savePromise = latestCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'User A updated in flight' } });
  });
  assert.equal(latestCtx.syncStatus, 'saving');

  // 2. Logout to guest BEFORE the in-flight save settles
  authStateRef.current = {
    ...authStateRef.current,
    user: null,
  };
  await act(async () => {
    root.render(React.createElement(UserPreferencesProvider, null, React.createElement(Probe)));
  });

  // Guest must immediately see empty note, not User A's note or legacy note, while keeping display override
  assert.equal(latestCtx.accountPreferences.storyDefaults.globalUserNote, '');
  assert.equal(latestCtx.displayPreferences.uiScale, '120');
  const guestExport = JSON.parse(latestCtx.exportPreferences());
  assert.equal(guestExport.account.storyDefaults.globalUserNote, '');
  assert.equal(guestExport.display.uiScale, '120');

  // Settle User A's stale in-flight save after logout: must be ignored
  await act(async () => {
    resolvePendingSave?.({ id: 'user-a' });
    await savePromise;
  });
  assert.equal(latestCtx.syncStatus, 'local');
  assert.equal(latestCtx.accountPreferences.storyDefaults.globalUserNote, '');

  // 3. Sign in as User B (with no globalUserNote): must NOT inherit User A's note
  authStateRef.current = {
    ...authStateRef.current,
    user: {
      id: 'user-b',
      role: 'user',
      preferences: {
        storyDefaults: { globalUserNote: '', writingStyle: 'default' },
      },
    },
  };
  await act(async () => {
    root.render(React.createElement(UserPreferencesProvider, null, React.createElement(Probe)));
  });

  assert.equal(latestCtx.accountPreferences.storyDefaults.globalUserNote, '');
  assert.equal(latestCtx.displayPreferences.uiScale, '120');

  // 4. Stale save settling after resetAllPreferences must not restore old syncStatus/error
  let rejectStaleSave;
  let resolveReset;
  let callIdx = 0;
  authStateRef.current = {
    ...authStateRef.current,
    updatePreferences: () => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise((_, reject) => { rejectStaleSave = reject; });
      }
      return new Promise((resolve) => { resolveReset = resolve; });
    },
  };
  await act(async () => {
    root.render(React.createElement(UserPreferencesProvider, null, React.createElement(Probe)));
  });
  let staleUserBSave;
  let resetPromise;
  await act(async () => {
    staleUserBSave = latestCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Draft before reset' } });
  });
  await act(async () => {
    resetPromise = latestCtx.resetAllPreferences();
  });
  await act(async () => {
    rejectStaleSave?.(new Error('late stale failure'));
    await staleUserBSave;
  });
  await act(async () => {
    resolveReset?.({ id: 'user-b' });
    await resetPromise;
  });
  assert.equal(latestCtx.syncStatus, 'synced');
  assert.equal(latestCtx.lastSyncError, null);
  assert.equal(latestCtx.accountPreferences.storyDefaults.globalUserNote, '');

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
  delete globalThis.CustomEvent;
  void win;
});

function loadAuthAndPreferencesWithClient(client) {
  const authPath = path.join(frontendRoot, 'context', 'auth-context.tsx');
  const prefsPath = path.join(frontendRoot, 'context', 'user-preferences-context.tsx');

  const authStorage = {
    TOKEN_STORAGE_KEY: authToken.TOKEN_STORAGE_KEY,
    getAuthToken: authToken.getAuthToken,
    setAuthToken: authToken.setAuthToken,
    removeAuthToken: authToken.removeAuthToken,
    syncAuthCookie: authToken.syncAuthCookie,
  };
  const resiliencePath = path.join(frontendRoot, 'lib', 'client-resilience.ts');
  const resilienceCode = ts.transpileModule(fs.readFileSync(resiliencePath, 'utf8'), {
    fileName: resiliencePath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const resilienceMod = { exports: {} };
  new Function('require', 'module', 'exports', resilienceCode)(require, resilienceMod, resilienceMod.exports);

  const authCode = ts.transpileModule(fs.readFileSync(authPath, 'utf8'), {
    fileName: authPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const authMod = { exports: {} };
  new Function('require', 'module', 'exports', authCode)((id) => {
    if (id === 'react') return React;
    if (id === '@/lib/api') return { api: client };
    if (id === '@/lib/auth') return authStorage;
    if (id === '@/lib/client-resilience') return resilienceMod.exports;
    return require(id);
  }, authMod, authMod.exports);

  const prefsCode = ts.transpileModule(fs.readFileSync(prefsPath, 'utf8'), {
    fileName: prefsPath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const prefsMod = { exports: {} };
  new Function('require', 'module', 'exports', prefsCode)((id) => {
    if (id === 'react') return React;
    if (id === '@/context/auth-context') return authMod.exports;
    if (id === '@/lib/auth') return authStorage;
    if (id === '@/lib/device-specs') {
      return { readDeviceSpecs: () => ({ viewportWidth: 1440, viewportHeight: 900, screenWidth: 1440, screenHeight: 900, devicePixelRatio: 1 }) };
    }
    if (id === '../../shared/domain/user-preferences.js') return sharedPrefs;
    return require(id);
  }, prefsMod, prefsMod.exports);

  return { ...authMod.exports, ...prefsMod.exports };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('AuthProvider + UniverseClient + UserPreferencesProvider resist delayed login/logout/refresh/save races and first-render export leaks', async () => {
  const { doc, localStorage } = installDomShim();
  const requests = [];
  const serverRecords = new Map([
    ['tok-a', { id: 'user-a', preferences: { storyDefaults: { globalUserNote: 'Note A' } } }],
    ['tok-b', { id: 'user-b', preferences: { storyDefaults: { globalUserNote: 'Note B' } } }],
    ['tok-b2', { id: 'user-b2', preferences: { storyDefaults: { globalUserNote: 'Secret B2' } } }],
    ['tok-c', { id: 'user-c', preferences: { storyDefaults: { globalUserNote: '' } } }],
    ['tok-d', { id: 'user-d', preferences: { storyDefaults: { globalUserNote: '' } } }],
  ]);
  const client = new UniverseClient({
    baseUrl: '',
    getToken: authToken.getAuthToken,
    setToken: authToken.setAuthToken,
    removeToken: authToken.removeAuthToken,
    syncAuthCookie: authToken.syncAuthCookie,
    fetchImpl: async (url, init = {}) => {
      const d = deferred();
      requests.push({ url, init, deferred: d });
      return d.promise;
    },
  });

  const { AuthProvider, useAuth, UserPreferencesProvider, useUserPreferences } = loadAuthAndPreferencesWithClient(client);
  let authCtx = null;
  let prefsCtx = null;
  const renderExports = [];

  function Probe() {
    authCtx = useAuth();
    prefsCtx = useUserPreferences();
    renderExports.push({
      userId: authCtx.user?.id ?? null,
      note: JSON.parse(prefsCtx.exportPreferences()).account.storyDefaults.globalUserNote,
    });
    return null;
  }

  const container = doc.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(AuthProvider, null, React.createElement(UserPreferencesProvider, null, React.createElement(Probe)))
    );
  });

  // 1. A login delayed, then B login wins -> A's late response must NOT overwrite B's token or user
  let loginAPromise;
  let loginBPromise;
  await act(async () => {
    loginAPromise = authCtx.login({ username: 'a', password: 'p' });
    loginBPromise = authCtx.login({ username: 'b', password: 'p' });
  });
  const reqLoginA = requests.find((r) => r.url === '/api/auth/login' && r.init.body.includes('"a"'));
  const reqLoginB = requests.find((r) => r.url === '/api/auth/login' && r.init.body.includes('"b"'));
  await act(async () => {
    reqLoginB.deferred.resolve(jsonResponse({
      token: 'tok-b',
      user: { id: 'user-b', preferences: { storyDefaults: { globalUserNote: 'Note B' } } },
    }));
    await loginBPromise;
  });
  assert.equal(localStorage.getItem('cai_auth_token'), 'tok-b');
  assert.equal(authCtx.user.id, 'user-b');

  await act(async () => {
    reqLoginA.deferred.resolve(jsonResponse({
      token: 'tok-a',
      user: { id: 'user-a', preferences: { storyDefaults: { globalUserNote: 'Note A' } } },
    }));
    await loginAPromise;
  });
  assert.equal(localStorage.getItem('cai_auth_token'), 'tok-b');
  assert.match(doc.cookie, /cai_auth_token=tok-b/);
  assert.equal(authCtx.user.id, 'user-b');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, 'Note B');

  // 2. Same-account save + resetAllPreferences are serialized, update persisted server record, and authoritative GET reload stays ''
  const prefsBeforeCount = requests.filter((r) => r.url === '/api/auth/preferences').length;
  let saveNotePromise;
  let resetPromise;
  await act(async () => {
    saveNotePromise = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Stale Note B' } });
    resetPromise = prefsCtx.resetAllPreferences();
  });
  const prefReqs1 = requests.filter((r) => r.url === '/api/auth/preferences').slice(prefsBeforeCount);
  assert.equal(prefReqs1.length, 1, 'Second mutation must wait for first mutation in queue');
  await act(async () => {
    const body1 = JSON.parse(prefReqs1[0].init.body).preferences;
    const rec1 = { ...serverRecords.get('tok-b'), preferences: body1 };
    serverRecords.set('tok-b', rec1);
    prefReqs1[0].deferred.resolve(jsonResponse({ user: rec1 }));
    await saveNotePromise;
  });
  const prefReqs2 = requests.filter((r) => r.url === '/api/auth/preferences').slice(prefsBeforeCount);
  assert.equal(prefReqs2.length, 2, 'Reset dispatches after save finishes');
  await act(async () => {
    const body2 = JSON.parse(prefReqs2[1].init.body).preferences;
    const rec2 = { ...serverRecords.get('tok-b'), preferences: body2 };
    serverRecords.set('tok-b', rec2);
    prefReqs2[1].deferred.resolve(jsonResponse({ user: rec2 }));
    await resetPromise;
  });
  assert.equal(serverRecords.get('tok-b').preferences.storyDefaults.globalUserNote, '');
  let authReloadPromise;
  await act(async () => {
    authReloadPromise = authCtx.refreshUser();
  });
  const reqReloadMe = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  await act(async () => {
    reqReloadMe.deferred.resolve(jsonResponse({ authenticated: true, user: serverRecords.get('tok-b') }));
    await authReloadPromise;
  });
  assert.equal(authCtx.user.preferences.storyDefaults.globalUserNote, '');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, '');
  assert.equal(prefsCtx.syncStatus, 'synced');

  // 3. Stale refreshUser 401 rejection must NOT clear tok-b
  let refreshPromise;
  await act(async () => {
    refreshPromise = authCtx.refreshUser();
  });
  const reqMeStale = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  let loginB2Promise;
  await act(async () => {
    loginB2Promise = authCtx.login({ username: 'b2', password: 'p' });
  });
  const reqLoginB2 = requests.filter((r) => r.url === '/api/auth/login').at(-1);
  await act(async () => {
    reqLoginB2.deferred.resolve(jsonResponse({
      token: 'tok-b2',
      user: { id: 'user-b2', preferences: { storyDefaults: { globalUserNote: 'Secret B2' } } },
    }));
    await loginB2Promise;
  });
  await act(async () => {
    reqMeStale.deferred.resolve(jsonResponse({ error: { message: 'Expired' } }, 401));
    await refreshPromise;
  });
  assert.equal(localStorage.getItem('cai_auth_token'), 'tok-b2');
  assert.equal(authCtx.user.id, 'user-b2');

  // 4. Logout sends exact outgoing tok-b2, first guest render exports '', and delayed logout does NOT clear subsequent login C
  renderExports.length = 0;
  let logoutPromise;
  await act(async () => {
    logoutPromise = authCtx.logout();
  });
  const reqLogout = requests.find((r) => r.url === '/api/auth/logout');
  assert.equal(reqLogout.init.headers.Authorization, 'Bearer tok-b2');
  assert.equal(localStorage.getItem('cai_auth_token'), null);
  assert.doesNotMatch(doc.cookie, /cai_auth_token=tok-b2/);
  const firstGuestRender = renderExports.find((r) => r.userId === null);
  assert.ok(firstGuestRender);
  assert.equal(firstGuestRender.note, '');

  let loginCPromise;
  await act(async () => {
    loginCPromise = authCtx.login({ username: 'c', password: 'p' });
  });
  const reqLoginC = requests.filter((r) => r.url === '/api/auth/login').at(-1);
  await act(async () => {
    reqLoginC.deferred.resolve(jsonResponse({
      token: 'tok-c',
      user: { id: 'user-c', preferences: { storyDefaults: { globalUserNote: '' } } },
    }));
    await loginCPromise;
  });
  await act(async () => {
    reqLogout.deferred.resolve(jsonResponse({ success: true }));
    await logoutPromise;
  });
  assert.equal(localStorage.getItem('cai_auth_token'), 'tok-c');
  assert.equal(authCtx.user.id, 'user-c');

  // 5. Refresh started BEFORE a save settles after it -> must NOT restore old note
  let earlyRefreshPromise;
  let newerSavePromise;
  await act(async () => {
    earlyRefreshPromise = authCtx.refreshUser();
    newerSavePromise = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'New C Note' } });
  });
  const reqEarlyMe = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  const reqNewerSave = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  await act(async () => {
    reqNewerSave.deferred.resolve(jsonResponse({
      user: { id: 'user-c', preferences: { storyDefaults: { globalUserNote: 'New C Note' } } },
    }));
    await newerSavePromise;
  });
  await act(async () => {
    reqEarlyMe.deferred.resolve(jsonResponse({
      authenticated: true,
      user: { id: 'user-c', preferences: { storyDefaults: { globalUserNote: 'Old C Note' } } },
    }));
    await earlyRefreshPromise;
  });
  assert.equal(authCtx.user.preferences.storyDefaults.globalUserNote, 'New C Note');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, 'New C Note');

  // 6. Stale importPreferences closure retained across C -> D switch must NOT write or send to D
  const staleImportForC = prefsCtx.importPreferences;
  const prefCountBeforeD = requests.filter((r) => r.url === '/api/auth/preferences').length;
  let loginDPromise;
  await act(async () => {
    loginDPromise = authCtx.login({ username: 'd', password: 'p' });
  });
  const reqLoginD = requests.filter((r) => r.url === '/api/auth/login').at(-1);
  await act(async () => {
    reqLoginD.deferred.resolve(jsonResponse({
      token: 'tok-d',
      user: { id: 'user-d', preferences: { storyDefaults: { globalUserNote: '' } } },
    }));
    await loginDPromise;
  });
  let staleImportResult;
  await act(async () => {
    staleImportResult = await staleImportForC(JSON.stringify({
      account: { storyDefaults: { globalUserNote: 'Leaked C Import' } },
    }));
  });
  assert.deepEqual(staleImportResult, { displayUpdated: false, accountUpdated: false });
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, '');
  assert.equal(
    requests.filter((r) => r.url === '/api/auth/preferences').length,
    prefCountBeforeD,
    'Stale import closure must not send remote write with User D token'
  );

  // 7. Same-session refresh started AFTER a write starts must NOT invalidate the write or leave stale UI while syncStatus says synced
  let writeStartedPromise;
  let postWriteRefreshPromise;
  await act(async () => {
    writeStartedPromise = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Updated D Note' } });
    postWriteRefreshPromise = authCtx.refreshUser();
  });
  const reqPostWriteMe = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  const reqActiveWrite = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  await act(async () => {
    reqPostWriteMe.deferred.resolve(jsonResponse({
      authenticated: true,
      user: { id: 'user-d', preferences: { storyDefaults: { globalUserNote: 'Pre-Write D Note' } } },
    }));
    await postWriteRefreshPromise;
  });
  await act(async () => {
    reqActiveWrite.deferred.resolve(jsonResponse({
      user: { id: 'user-d', preferences: { storyDefaults: { globalUserNote: 'Updated D Note' } } },
    }));
    await writeStartedPromise;
  });
  assert.equal(authCtx.user.preferences.storyDefaults.globalUserNote, 'Updated D Note');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, 'Updated D Note');
  assert.equal(prefsCtx.syncStatus, 'synced');

  // 8. Queued write for D AND new write after unverified cross-tab refresh must NOT send with E's bearer token
  const prefCountBeforeTabSwap = requests.filter((r) => r.url === '/api/auth/preferences').length;
  let firstWriteD;
  let queuedWriteD;
  await act(async () => {
    firstWriteD = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'D First' } });
    queuedWriteD = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'D Private Queued' } });
  });
  const reqFirstD = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  // Simulate another tab signing in as E before the storage event fires in this tab
  localStorage.setItem('cai_auth_token', 'tok-e');
  let unverifiedRefreshPromise;
  await act(async () => {
    unverifiedRefreshPromise = authCtx.refreshUser();
  });
  assert.equal(authCtx.token, 'tok-d', 'Unverified refresh must not publish tok-e while user-d is still rendered');
  await act(async () => {
    await prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'D Blocked During Swap' } });
  });
  await act(async () => {
    reqFirstD.deferred.resolve(jsonResponse({
      user: { id: 'user-d', preferences: { storyDefaults: { globalUserNote: 'D First' } } },
    }));
    await firstWriteD;
    await queuedWriteD;
  });
  const sentAfterTabSwap = requests
    .filter((r) => r.url === '/api/auth/preferences')
    .slice(prefCountBeforeTabSwap);
  assert.equal(sentAfterTabSwap.length, 1, 'Queued and post-swap writes for D must abort when storage token changed to tok-e');
  assert.equal(sentAfterTabSwap[0].init.headers.Authorization, 'Bearer tok-d');

  // Resolve the unverified refresh for E cleanly before unmount
  const reqMeE = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  await act(async () => {
    reqMeE.deferred.resolve(jsonResponse({
      authenticated: true,
      user: { id: 'user-e', preferences: { storyDefaults: { globalUserNote: '' } } },
    }));
    await unverifiedRefreshPromise;
  });
  assert.equal(authCtx.user.id, 'user-e');
  assert.equal(authCtx.token, 'tok-e');

  // 9. Refresh started DURING a write settles AFTER the write succeeds -> must NOT restore earlier snapshot
  let writeDuringRefresh;
  let refreshDuringWrite;
  await act(async () => {
    writeDuringRefresh = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Committed E Note' } });
  });
  const reqWriteE = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  await act(async () => {
    refreshDuringWrite = authCtx.refreshUser();
  });
  const reqMeDuringWrite = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  await act(async () => {
    reqWriteE.deferred.resolve(jsonResponse({
      user: { id: 'user-e', preferences: { storyDefaults: { globalUserNote: 'Committed E Note' } } },
    }));
    await writeDuringRefresh;
  });
  await act(async () => {
    reqMeDuringWrite.deferred.resolve(jsonResponse({
      authenticated: true,
      user: { id: 'user-e', preferences: { storyDefaults: { globalUserNote: 'Pre-Commit E Note' } } },
    }));
    await refreshDuringWrite;
  });
  assert.equal(authCtx.user.preferences.storyDefaults.globalUserNote, 'Committed E Note');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, 'Committed E Note');

  // 10. Verified refresh switches UI to F before storage event, then in-flight E write resolves -> must NOT replace F with E
  let inFlightEWrite;
  await act(async () => {
    inFlightEWrite = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Late E Note' } });
  });
  const reqLateEWrite = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  localStorage.setItem('cai_auth_token', 'tok-f');
  let refreshToFPromise;
  await act(async () => {
    refreshToFPromise = authCtx.refreshUser();
  });
  const reqMeF = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  await act(async () => {
    reqMeF.deferred.resolve(jsonResponse({
      authenticated: true,
      user: { id: 'user-f', preferences: { storyDefaults: { globalUserNote: '' } } },
    }));
    await refreshToFPromise;
  });
  assert.equal(authCtx.user.id, 'user-f');
  assert.equal(authCtx.token, 'tok-f');

  await act(async () => {
    reqLateEWrite.deferred.resolve(jsonResponse({
      user: { id: 'user-e', preferences: { storyDefaults: { globalUserNote: 'Late E Note' } } },
    }));
    await inFlightEWrite;
  });
  assert.equal(authCtx.user.id, 'user-f');
  assert.equal(authCtx.token, 'tok-f');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, '');

  // 11. Stale 401 refresh for F must NOT erase tok-g that another tab already persisted
  let staleRefreshF;
  await act(async () => {
    staleRefreshF = authCtx.refreshUser();
  });
  const reqStaleMeF = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  localStorage.setItem('cai_auth_token', 'tok-g');
  await act(async () => {
    reqStaleMeF.deferred.resolve(jsonResponse({ error: { message: 'Expired F' } }, 401));
    await staleRefreshF;
  });
  assert.equal(localStorage.getItem('cai_auth_token'), 'tok-g');

  // 12. updateProfile started during a preference save settling AFTER the save succeeds must preserve saved note
  let loginGPromise;
  await act(async () => {
    loginGPromise = authCtx.login({ username: 'g', password: 'p' });
  });
  const reqLoginG = requests.filter((r) => r.url === '/api/auth/login').at(-1);
  await act(async () => {
    reqLoginG.deferred.resolve(jsonResponse({
      token: 'tok-g',
      user: { id: 'user-g', displayName: 'G1', preferences: { storyDefaults: { globalUserNote: 'Old G' } } },
    }));
    await loginGPromise;
  });
  let prefWriteG;
  let profileWriteG;
  await act(async () => {
    prefWriteG = prefsCtx.updateAccountPreferences({ storyDefaults: { globalUserNote: 'Saved G' } });
    profileWriteG = authCtx.updateProfile({ displayName: 'G2' });
  });
  const reqPrefWriteG = requests.filter((r) => r.url === '/api/auth/preferences').at(-1);
  const reqProfileWriteG = requests.filter((r) => r.url === '/api/auth/profile').at(-1);
  await act(async () => {
    reqPrefWriteG.deferred.resolve(jsonResponse({
      user: { id: 'user-g', displayName: 'G1', preferences: { storyDefaults: { globalUserNote: 'Saved G' } } },
    }));
    await prefWriteG;
  });
  await act(async () => {
    reqProfileWriteG.deferred.resolve(jsonResponse({
      user: { id: 'user-g', displayName: 'G2', preferences: { storyDefaults: { globalUserNote: 'Old G' } } },
    }));
    await profileWriteG;
  });
  assert.equal(authCtx.user.displayName, 'G2');
  assert.equal(authCtx.user.preferences.storyDefaults.globalUserNote, 'Saved G');
  assert.equal(prefsCtx.accountPreferences.storyDefaults.globalUserNote, 'Saved G');

  // 13. Genuine 401 for current session G must clear user, token, cookie, and exported note together
  let genuine401Refresh;
  await act(async () => {
    genuine401Refresh = authCtx.refreshUser();
  });
  const reqMeG401 = requests.filter((r) => r.url === '/api/auth/me').at(-1);
  await act(async () => {
    reqMeG401.deferred.resolve(jsonResponse({ error: { message: 'Expired G' } }, 401));
    await genuine401Refresh;
  });
  assert.equal(authCtx.user, null);
  assert.equal(authCtx.token, null);
  assert.equal(localStorage.getItem('cai_auth_token'), null);
  assert.doesNotMatch(doc.cookie, /cai_auth_token=tok-g/);
  assert.equal(JSON.parse(prefsCtx.exportPreferences()).account.storyDefaults.globalUserNote, '');

  // 14. updateProfile for displayed user must abort without sending when another tab swaps storage token before storage event
  let loginHSetup;
  await act(async () => {
    loginHSetup = authCtx.login({ username: 'g2', password: 'p' });
  });
  const reqLoginG2 = requests.filter((r) => r.url === '/api/auth/login').at(-1);
  await act(async () => {
    reqLoginG2.deferred.resolve(jsonResponse({
      token: 'tok-g2',
      user: { id: 'user-g2', displayName: 'G2', preferences: { storyDefaults: { globalUserNote: '' } } },
    }));
    await loginHSetup;
  });
  const profileCountBeforeSwap = requests.filter((r) => r.url === '/api/auth/profile').length;
  localStorage.setItem('cai_auth_token', 'tok-h');
  await assert.rejects(
    () => authCtx.updateProfile({ displayName: 'Should Not Send With H' }),
    /changed in another tab/i
  );
  assert.equal(
    requests.filter((r) => r.url === '/api/auth/profile').length,
    profileCountBeforeSwap,
    'updateProfile must not dispatch with tok-h when storage token changed in another tab'
  );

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
  delete globalThis.CustomEvent;
});
