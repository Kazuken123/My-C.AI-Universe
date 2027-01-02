import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React, { act } from 'react';
import { load, mountRoot } from './p3-story-ledger.fixture.mjs';
import * as storyFolio from '../../lib/story-folio-slip.ts';
import {
  captureFolioAnchor,
  findFolioRow,
  folioScrollTarget,
  isRealFolioMessageId,
  resolveFolioIntent,
  sameFolioGeometry,
  settleFolioReturn,
} from '../../lib/story-folio-slip.ts';

const geom = { top: 500, height: 2000, viewportHeight: 400, viewportWidth: 340, viewportTop: 100 };
const anchor = { sessionId: 'story-session-a', messageId: 'stable-middle', offset: -16 };
const intent = { anchor, origin: geom, deadline: 1600 };

function row(id, top, height) {
  return { dataset: { turnId: id }, getBoundingClientRect: () => ({ top, bottom: top + height, height }) };
}
function transcript(children) {
  return {
    children,
    scrollTop: geom.top,
    scrollHeight: geom.height,
    clientHeight: geom.viewportHeight,
    clientWidth: geom.viewportWidth,
    clientTop: 0,
    getBoundingClientRect: () => ({ top: geom.viewportTop }),
  };
}

test('Folio captures first stable visible passage and its actual viewport offset, not newest', () => {
  const rows = [row('old', -250, 300), row('stable-middle', 84, 200), row('later', 308, 200), row('newest', 530, 260)];
  const el = transcript(rows);
  assert.deepEqual(captureFolioAnchor(el, 'story-session-a', new Set(rows.map(r => r.dataset.turnId))), anchor);
});

test('Folio ignores optimistic user/model fallback IDs and non-message streaming bubble', () => {
  assert.equal(isRealFolioMessageId('temp_user_123'), false);
  assert.equal(isRealFolioMessageId('msg_model_123'), false);
  assert.equal(isRealFolioMessageId('real-id'), true);
  const rows = [row('temp_user_123', 80, 90), row('msg_model_123', 180, 100), row(undefined, 290, 190)];
  assert.equal(captureFolioAnchor(transcript(rows), 's', new Set(['temp_user_123', 'msg_model_123'])), null);
  const stable = row('actual [") unusual ID', 290, 190);
  const el = transcript([...rows.slice(0, 2), stable, rows[2]]);
  assert.equal(findFolioRow(el, stable.dataset.turnId), stable);
  assert.equal(findFolioRow(el, 'temp_user_123'), null);
  assert.equal(captureFolioAnchor(el, 's', new Set(['actual [") unusual ID']))?.messageId, stable.dataset.turnId);
});

test('Folio requires actual upward travel, accumulating within one intent', () => {
  assert.equal(resolveFolioIntent(intent, { ...geom, top: 490 }, 'story-session-a', 1100, -6), 'pending');
  assert.equal(resolveFolioIntent(intent, { ...geom, top: 465 }, 'story-session-a', 1200, 19), 'arm');
  assert.equal(resolveFolioIntent(intent, { ...geom, top: 530 }, 'story-session-a', 1200, -46), 'cancel');
});

test('Folio cancels stale scopes, expired intent, resize, reflow and moved/removed row', () => {
  const moved = { ...geom, top: 430 };
  assert.equal(resolveFolioIntent(intent, moved, 'story-session-b', 1200, 54), 'cancel');
  assert.equal(resolveFolioIntent(intent, moved, 'story-session-a', 1700, 54), 'cancel');
  for (const change of [{ height: 2050 }, { viewportHeight: 300 }, { viewportWidth: 390 }, { viewportTop: 120 }]) {
    assert.equal(sameFolioGeometry(geom, { ...moved, ...change }), false);
    assert.equal(resolveFolioIntent(intent, { ...moved, ...change }, 'story-session-a', 1200, 54), 'cancel');
  }
  assert.equal(resolveFolioIntent(intent, moved, 'story-session-a', 1200, 104), 'cancel');
  assert.equal(resolveFolioIntent(intent, moved, 'story-session-a', 1200, NaN), 'cancel');
});

test('Folio returns to the same passage offset even after appended messages, never targets bottom', () => {
  assert.equal(folioScrollTarget(anchor, { ...geom, top: 100, height: 2800 }, { top: 484, height: 200 }), 500);
  assert.equal(folioScrollTarget(anchor, { ...geom, top: 100, height: 2800 }, { top: 534, height: 200 }), 550);
  const shortRow = { top: 484, height: 10 };
  assert.equal(folioScrollTarget(anchor, { ...geom, top: 100, height: 2800 }, shortRow), 493);
  assert.equal(folioScrollTarget(anchor, geom, { top: 100, height: 0 }), null);
  assert.equal(folioScrollTarget(anchor, { ...geom, top: 0 }, { top: 0, height: 200 }), 0);
});

test('Story workspace wires intent locally, clears at existing auto-scroll and reserves separate composer-safe slot', () => {
  const chat = fs.readFileSync(new URL('../../components/story/story-chat-view.tsx', import.meta.url), 'utf8');
  const hook = fs.readFileSync(new URL('../../components/story/story-folio-slip.tsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../../components/story/story-folio-slip.module.css', import.meta.url), 'utf8');
  assert.match(chat, /scope = JSON\.stringify\(\[user\?\.id, props\.storyId, props\.initialSessionId\]\)/);
  assert.match(chat, /!authLoading && !loading && user && session \? session\.id : null/);
  assert.equal((chat.match(/cancelFolioIntent\(\);\s*el\.scrollTop = el\.scrollHeight;/g) || []).length, 2);
  assert.match(chat, /keepAtBottomRef\.current = c\.scrollHeight - c\.scrollTop - c\.clientHeight < 120;\s*folio\.onScroll\(c\);/);
  assert.match(chat, /<StoryFolioSlip[\s\S]*?\{\/\* Contextual Suggested Player Actions \*\/\}[\s\S]*?<StorySlashBar/);
  assert.match(chat, /onWheel=\{folio\.onWheel\}[\s\S]*onTouchMove=\{folio\.onTouchMove\}[\s\S]*onKeyDown=\{folio\.onKeyDown\}/);
  assert.match(hook, /event\.nativeEvent\.isTrusted/);
  assert.match(hook, /intent\.current = null;\s*touch\.current = null;[\s\S]*?saved\.sessionId !== sessionId \|\| !realIds\.has\(saved\.messageId\)/);
  assert.match(hook, /row\.focus\(\{ preventScroll: true \}\);\s*el\.scrollTo\(\{ top: target, behavior: 'instant' \}\)/);
  assert.match(hook, /stopReturn\.current = settleFolioReturn/);
  assert.doesNotMatch(hook, /localStorage|sessionStorage|fetch\(|scrollIntoView\(/);
  assert.match(css, /flex: 0 0 44px;/);
  assert.match(css, /min-height: 44px;/);
  assert.match(css, /var\(--atlas-type-meta\)\/var\(--atlas-type-compact-line\)/);
  assert.match(css, /var\(--atlas-type-label\)\/var\(--atlas-type-compact-line\)/);
  assert.match(css, /border-radius: var\(--radius-sm\) var\(--radius-sm\) 0 0;/);
  assert.doesNotMatch(css, /position:\s*(absolute|fixed)|animation:|transition:/);
});

test('React Folio hook preserves stable passage through new payloads, clears stale account/session and never responds to synthetic input', async t => {
  const { root } = mountRoot(t);
  // Native DOM shim only; the actual hook and geometry implementation execute.
  globalThis.Element = globalThis.HTMLElement;
  const folioModule = load('components/story/story-folio-slip.tsx', {
    '@/lib/story-folio-slip': storyFolio,
    './story-folio-slip.module.css': { transcript: 'folio-transcript' },
  });
  const el = {
    scrollTop: 500, scrollHeight: 2000, clientHeight: 400, clientWidth: 340, clientTop: 0,
    getBoundingClientRect: () => ({ top: 100 }),
    focus: opts => { focused = { id: 'transcript', opts }; },
    scrollTo: ({ top, behavior }) => { assert.equal(behavior, 'instant'); el.scrollTop = top; },
    children: [],
  };
  let focused = null;
  for (const [id, top, height] of [['first', 0, 300], ['stable-middle', 484, 200], ['later', 708, 200], ['newest', 930, 900]]) {
    el.children.push({
      dataset: { turnId: id }, parentElement: el,
      getBoundingClientRect: () => ({ top: 100 + top - el.scrollTop, bottom: 100 + top - el.scrollTop + height, height }),
      focus: opts => { focused = { id, opts }; },
    });
  }
  const ref = { current: el };
  let current, sessionId = 'story-session-a', messages = el.children.map(r => ({ id: r.dataset.turnId }));
  let streaming = false;
  const announcements = [];
  function Probe() {
    current = folioModule.useStoryFolioSlip(ref, sessionId, messages, streaming, text => announcements.push(text));
    return null;
  }
  const render = () => act(async () => root.render(React.createElement(Probe)));
  const wheel = (trusted, direction = -100) => current.onWheel({
    nativeEvent: { isTrusted: trusted }, target: null, deltaX: 0, deltaY: direction,
  });
  const move = async top => act(async () => { el.scrollTop = top; current.onScroll(el); });
  await render();
  wheel(false);
  await move(430);
  assert.equal(current.passage, null);
  await move(500);
  wheel(true);
  await move(480);
  assert.equal(current.passage, null);
  await move(430);
  assert.equal(current.passage, 2);
  // Appended canonical payload does not move or overwrite the saved passage.
  messages = [...messages, { id: 'new-later' }];
  el.scrollHeight = 2400;
  await render();
  assert.equal(current.passage, 2);
  assert.equal(el.scrollTop, 430);
  await act(async () => current.returnToPassage());
  assert.equal(el.scrollTop, 500);
  assert.equal(current.passage, null);
  assert.deepEqual(focused, { id: 'stable-middle', opts: { preventScroll: true } });
  assert.equal(announcements.at(-1), 'Returned to passage 2.');

  wheel(true);
  streaming = true;
  await render();
  await move(430);
  assert.equal(current.passage, null, 'The stream phase invalidates pending input');
  await move(500);
  current.onKeyDown({ nativeEvent: { isTrusted: true }, target: null, key: 'PageUp' });
  await move(420);
  assert.equal(current.passage, 2);
  sessionId = 'different-session';
  await render();
  assert.equal(current.passage, null);
  await move(500);
  current.onTouchStart({ nativeEvent: { isTrusted: true }, target: null, touches: [{ clientY: 100 }] });
  current.onTouchMove({ nativeEvent: { isTrusted: true }, touches: [{ clientY: 170 }] });
  await move(410);
  assert.equal(current.passage, 2);
  await act(async () => current.dismiss());
  assert.equal(el.scrollTop, 410);
  assert.deepEqual(focused, { id: 'transcript', opts: { preventScroll: true } });
  assert.equal(current.passage, null);

  await move(500);
  wheel(true);
  await move(410);
  assert.equal(current.passage, 2);
  messages = messages.filter(m => m.id !== 'stable-middle');
  await render();
  assert.equal(current.passage, null, 'A rewound/removed passage cannot become a different passage');
});


function settleFixture() {
  const frames = new Map(), timers = new Map(), listeners = new Map(), scrollListeners = new Set(), writes = [];
  let seq = 0, current = true, now = 0, rowTop = 584, rowHeight = 200;
  const view = {
    performance: { now: () => now },
    requestAnimationFrame(fn) { const id = ++seq; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(fn) { const id = ++seq; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  const doc = { defaultView: view, activeElement: null,
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const el = { ownerDocument: doc, isConnected: true, scrollTop: 500, scrollHeight: 2000, clientHeight: 400, clientWidth: 340, clientTop: 0,
    getBoundingClientRect: () => ({ top: 100 }),
    addEventListener(type, fn) { if (type === 'scroll') scrollListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'scroll') scrollListeners.delete(fn); },
    scrollTo({ top, behavior }) { assert.equal(behavior, 'instant'); writes.push(top); el.scrollTop = top; },
  };
  const marked = { dataset: { turnId: 'stable-middle' }, parentElement: el, getBoundingClientRect: () => ({ top: rowTop - el.scrollTop, height: rowHeight }) };
  doc.activeElement = marked;
  const stop = settleFolioReturn(el, marked, anchor, () => current);
  const frame = () => { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn()); };
  const drift = top => { el.scrollTop = top; scrollListeners.forEach(fn => fn()); frame(); };
  return { el, doc, marked, frame, drift, writes, stop, frames, timers, listeners, scrollListeners,
    invalidate: () => { current = false; }, moveRow: delta => { rowTop += delta; }, resizeRow: delta => { rowHeight += delta; }, advance: ms => { now += ms; }, fire: (type, event) => listeners.get(type)?.(event),
    expire: () => [...timers.values()].forEach(fn => fn()),
  };
}

test('Explicit Folio Return corrects immediate and delayed native scroll drift, instantly and bounded', () => {
  const f = settleFixture(); f.frame(); assert.deepEqual(f.writes, []);
  f.drift(417); assert.equal(f.el.scrollTop, 500, '83px late native PageUp drift is corrected');
  for (let i = 0; i < 7; i++) f.drift(440 - i);
  assert.equal(f.writes.length, 8);
  f.drift(390); assert.equal(f.el.scrollTop, 390, 'bounded correction limit stops takeover');
  assert.equal(f.listeners.size, 0); assert.equal(f.scrollListeners.size, 0); assert.equal(f.timers.size, 0);
});

test('A fresh real gesture, focus departure, scope/geometry change or deadline ends Folio settle without writing', () => {
  for (const type of ['wheel','pointerdown','touchstart','keydown']) {
    const f = settleFixture(); f.fire(type, { isTrusted: true }); f.drift(410); assert.deepEqual(f.writes, []); assert.equal(f.listeners.size, 0);
  }
  for (const invalidate of [f => f.fire('focusin',{target:{}}), f => f.invalidate(), f => {f.el.clientHeight=300;}, f => f.expire(), f => f.stop()]) {
    const f = settleFixture(); invalidate(f); f.drift(410); assert.deepEqual(f.writes, []); assert.equal(f.listeners.size, 0);
  }
});


test('Folio settle detects equal-total-height inner row reflow and a delayed timer cannot extend deadline', () => {
  for (const change of [f => f.moveRow(20), f => f.resizeRow(20), f => f.advance(601)]) {
    const f = settleFixture(); f.frame(); change(f); f.drift(417);
    assert.deepEqual(f.writes, [], 'do not fight internal reflow or an expired settle');
    assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
  }
});
