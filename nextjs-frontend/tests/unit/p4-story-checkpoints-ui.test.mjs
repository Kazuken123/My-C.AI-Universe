import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import { mount as initializeDom } from './p3-story-ledger.fixture.mjs';

const require = createRequire(import.meta.url);
const modules = new Map();
function load(file, mocks) {
  if (!modules.has(file)) {
    const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React, esModuleInterop: true,
      },
    });
    modules.set(file, new Function('require', 'exports', outputText));
  }
  const exports = {};
  modules.get(file)(id => mocks[id] ?? require(id), exports);
  return exports;
}

const session = id => ({ id, storyId: 'book', mode: 'story', messages: [] });
const disclosure = 'Checkpoints & Playthroughs';

function fixture(t, mode = 'web') {
  initializeDom(t);
  const previousMode = process.env.NEXT_PUBLIC_APP_ROUTER_MODE;
  process.env.NEXT_PUBLIC_APP_ROUTER_MODE = mode;
  t.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_APP_ROUTER_MODE;
    else process.env.NEXT_PUBLIC_APP_ROUTER_MODE = previousMode;
  });

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  const auth = { user: { id: 'owner' }, loading: false, isAuthenticated: true };
  const props = { open: false, story: { id: 'book', title: 'Lighthouse', cast: [] },
    session: session('A'), storyState: null, onClose: () => { props.open = false; render(); } };
  const frames = [];
  const requests = [];
  const mocks = {
    'next/link': ({ children, href, prefetch, ...attrs }) => {
      if (attrs['aria-label']?.startsWith('Resume ')) assert.equal(prefetch, false);
      return React.createElement('a', { href, ...attrs }, children);
    },
    '@/lib/api': { api: {
      getStoryLedger: () => new Promise(() => {}),
      getStoryCheckpoints(id, { signal }) {
        const pending = Promise.withResolvers();
        requests.push({ id, signal, ...pending });
        return pending.promise; // Exercise late completion even if the transport ignores abort.
      },
    } },
    '@/context/auth-context': { useAuth: () => auth },
    '@/components/chat/inline-roleplay-text': { InlineRoleplayText: ({ text }) => text },
    './story-studio-editors': { safeStoryImgSrc: () => '/cover.webp' },
    '../../../shared/domain/story-style.js': require('../../../shared/domain/story-style.js'),
  };
  for (const file of ['lib/routes.ts', 'lib/utils.ts', 'lib/tabs-navigation.ts', 'hooks/use-modal-focus-trap.ts',
    'components/ui/tabs.tsx', 'components/ui/modal-dialog.tsx']) {
    mocks['@/' + file.split('.')[0]] = load(file, mocks);
  }
  const { StoryDrawer } = load('components/story/story-drawer.tsx', mocks);
  function render() {
    root.render(React.createElement(React.Profiler, { id: 'checkpoints', onRender: () => frames.push(host.textContent) },
      React.createElement(StoryDrawer, props)));
  }
  const button = label => host.all.find(n => n.tagName === 'BUTTON' && n.textContent === label);
  const tab = value => host.all.find(n => n.dataset.tabValue === value);
  async function click(node) {
    assert.ok(node, 'Expected a rendered control');
    await act(async () => { node.focus(); node.fire('click'); });
  }
  return {
    host, auth, frames, requests, button, tab, click,
    toggle: () => click(button(disclosure)),
    text: () => host.textContent,
    escape: () => act(async () => host.all.find(n => n.tagName === 'DIALOG' && n.open).fire('cancel')),
    show: async (patch = {}) => {
      frames.length = 0;
      Object.assign(props, patch);
      await act(async () => render());
    },
  };
}

function dto(sessionId, title) {
  return {
    meta: {
      sessionId, storyId: 'book', legacy: false, storyAvailable: true, revision: 0,
      bounds: { checkpoints: 24, siblings: 12, text: 160, stateJsonBytes: 262144 },
      truncation: { checkpoints: false, siblings: false, text: false, stateJson: false },
    },
    checkpoints: [], chronicleCursor: null,
    siblings: title ? [{ sessionId: 'play+two', title, revision: null, turnIndex: null,
      messageCount: null, updatedAt: null, isCurrent: false }] : [],
  };
}

const resolve = (request, value) => act(async () => request.resolve(value));
const reject = request => act(async () => request.reject(new Error('private diagnostic')));

async function open(ui) {
  await ui.show({ open: true });
  await ui.click(ui.tab('ledger'));
  await ui.toggle();
}

test('fetches only in active Ledger after opt-in, aborts on collapse and tab exit', async t => {
  const ui = fixture(t);
  await ui.show();
  await ui.show({ open: true });
  assert.equal(ui.button(disclosure), undefined);
  await ui.click(ui.tab('ledger'));
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.button(disclosure).getAttribute('aria-expanded'), 'false');
  await ui.toggle();
  assert.equal(ui.button(disclosure).getAttribute('aria-expanded'), 'true');
  assert.ok(ui.host.all.some(n => n.getAttribute('id') === ui.button(disclosure).getAttribute('aria-controls')));
  assert.match(ui.text(), /Loading checkpoints/);
  assert.deepEqual(ui.requests.map(r => r.id), ['A']);
  await ui.toggle();
  assert.ok(ui.requests[0].signal.aborted);
  await ui.toggle();
  await resolve(ui.requests[0], dto('A', 'collapsed secret'));
  assert.doesNotMatch(ui.text(), /collapsed secret/);
  await ui.click(ui.tab('cast'));
  assert.ok(ui.requests[1].signal.aborted);
  await ui.click(ui.tab('ledger'));
  assert.equal(ui.requests.length, 2);
});

test('a new session, account, logout and drawer close clear data in the first commit', async t => {
  const ui = fixture(t);
  await open(ui);
  await resolve(ui.requests[0], dto('A', 'A secret'));
  assert.match(ui.text(), /A secret/);
  await ui.show({ session: session('B') });
  assert.doesNotMatch(ui.frames.join(' '), /A secret/);
  assert.equal(ui.requests.length, 1);
  await ui.toggle();
  await ui.show({ session: session('A') });
  assert.ok(ui.requests[1].signal.aborted);
  await resolve(ui.requests[1], dto('B', 'sibling secret'));
  assert.doesNotMatch(ui.text(), /sibling secret/);
  await ui.toggle();
  ui.auth.user = { id: 'another' };
  await ui.show();
  assert.ok(ui.requests[2].signal.aborted);
  await ui.toggle();
  await resolve(ui.requests[2], dto('A', 'old account secret'));
  await resolve(ui.requests[3], dto('A', 'current account secret'));
  assert.match(ui.text(), /current account secret/);
  assert.doesNotMatch(ui.text(), /old account secret/);
  ui.auth.isAuthenticated = false;
  ui.auth.user = null;
  await ui.show();
  assert.doesNotMatch(ui.frames.join(' '), /account secret/);
  ui.auth.user = { id: 'owner' };
  ui.auth.isAuthenticated = true;
  await ui.show();
  await ui.click(ui.tab('ledger'));
  await ui.toggle();
  await ui.escape();
  assert.ok(ui.requests[4].signal.aborted);
  await resolve(ui.requests[4], dto('A', 'closed drawer secret'));
  await ui.show({ open: true });
  await ui.click(ui.tab('ledger'));
  assert.doesNotMatch(ui.text(), /closed drawer secret/);
  assert.equal(ui.requests.length, 5);
});

test('rejects invalid or wrong-scope responses, retries locally and shows a valid empty state', async t => {
  const ui = fixture(t);
  await open(ui);
  const wrongStory = dto('A', 'wrong Story secret');
  wrongStory.meta.storyId = 'elsewhere';
  const malformed = dto('A', 'malformed secret');
  malformed.checkpoints = [null];
  const overBudget = dto('A', 'overflow secret');
  overBudget.siblings = Array.from({ length: 13 }, () => overBudget.siblings[0]);
  for (const [index, value] of [null, dto('B', 'wrong session secret'), wrongStory, malformed, overBudget].entries()) {
    await resolve(ui.requests[index], value);
    assert.doesNotMatch(ui.text(), /secret/);
    assert.ok(ui.host.all.some(n => n.getAttribute('role') === 'alert'));
    await ui.click(ui.button('Retry checkpoints'));
    assert.equal(document.activeElement, ui.button(disclosure));
    assert.match(ui.text(), /Loading checkpoints/);
  }
  await reject(ui.requests[5]);
  assert.doesNotMatch(ui.text(), /private diagnostic/);
  await ui.click(ui.button('Retry checkpoints'));
  await ui.toggle();
  assert.ok(ui.requests[6].signal.aborted);
  await ui.toggle();
  await resolve(ui.requests[6], dto('A', 'closed retry secret'));
  assert.doesNotMatch(ui.text(), /closed retry secret/);
  await resolve(ui.requests[7], dto('A'));
  assert.match(ui.text(), /No recorded checkpoints/);
  assert.match(ui.text(), /No other playthroughs/);
});

for (const [mode, href] of [
  ['web', '/chat/story/book?session=play%2Btwo'],
  ['static', '/chat/story?id=book&session=play%2Btwo'],
]) {
  test(`uses the exact session link in ${mode} mode and keeps metadata grounded`, async t => {
    const ui = fixture(t, mode);
    await open(ui);
    const data = dto('A', 'Seaside route');
    data.meta.legacy = true;
    Object.assign(data.meta.truncation, { checkpoints: true, siblings: true, text: true, stateJson: true });
    data.checkpoints = ['recorded', 'unavailable', 'malformed', 'oversized'].map(stateStatus => ({
      id: null, position: 0, kind: 'initial', createdAt: null, messageId: null, stateStatus,
      state: stateStatus === 'recorded' ? { turnIndex: 0, location: 'Harbor', arcId: null, arcTitle: null,
        beatType: null, beatLabel: null, canonDivergence: 0, tensionLevel: null, activeEventCount: null } : null,
    }));
    data.chronicleCursor = { kind: 'internal_summarization', summarizedCount: 0, lastMessageId: null,
      revision: null, updatedAt: null };
    data.siblings.push({ ...data.siblings[0], sessionId: 'A', title: 'Here', isCurrent: true });
    await resolve(ui.requests[0], data);
    assert.ok(ui.host.all.some(n => n.tagName === 'A' && n.getAttribute('href') === href));
    assert.ok(!ui.host.all.some(n => n.tagName === 'A' && n.textContent.includes('Here')));
    for (const label of [/Legacy session/, /Turn 0/, /Harbor/, /Malformed state/, /oversized/i,
      /Internal summarization/, /Turn index · Unavailable/, /Message count · Unavailable/, /Older checkpoints/, /shortened/]) {
      assert.match(ui.text(), label);
    }
    assert.doesNotMatch(ui.text(), /restore point|fork/i);
  });
}

test('an unavailable parent has its own state and suppresses every payload row', async t => {
  const ui = fixture(t);
  await open(ui);
  const data = dto('A', 'revoked Story secret');
  Object.assign(data.meta, { storyAvailable: false, storyId: null, legacy: true });
  await resolve(ui.requests[0], data);
  assert.match(ui.text(), /original Story is unavailable/);
  assert.doesNotMatch(ui.text(), /revoked Story secret|No recorded checkpoints/);
});
