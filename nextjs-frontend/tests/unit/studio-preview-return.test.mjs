import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureStudioReturnPoint, restoreStudioReturnPoint, isStudioTargetVisible, watchStudioReturnVisibility } from '../../lib/studio-preview-return.ts';

function fixture() {
  const document = { defaultView: { innerHeight: 780 }, activeElement: null };
  const events = [];
  const scroll = {
    scrollTop: 250, scrollLeft: 0, scrollHeight: 1200, clientHeight: 780,
    isConnected: true, parentElement: null,
    scrollTo(options) { events.push(['scroll', options]); this.scrollTop = options.top; },
  };
  document.scrollingElement = scroll;
  const field = {
    nodeName: 'TEXTAREA', ownerDocument: document, parentElement: scroll, isConnected: true,
    value: 'fictional unsaved scene', selectionStart: 2, selectionEnd: 7, selectionDirection: 'backward',
    scrollTop: 33, scrollLeft: 0, disabled: false,
    rect: { top: 100, bottom: 250 },
    getBoundingClientRect() { return this.rect; },
    focus(options) { events.push(['focus', options]); document.activeElement = this; },
    setSelectionRange(...args) { events.push(['selection', ...args]); },
    scrollIntoView(options) { events.push(['fallback', options]); },
  };
  const form = { contains(el) { return el === field; } };
  return { document, field, form, scroll, events };
}

test('return restores exact field, backward selection and scroll without saving or copying draft content', () => {
  const { field, form, scroll, events } = fixture();
  const point = captureStudioReturnPoint(form, field);
  assert.equal(Object.hasOwn(point, 'value'), false);
  scroll.scrollTop = 999;
  field.scrollTop = 3;
  assert.equal(restoreStudioReturnPoint(form, point), true);
  assert.equal(field.scrollTop, 33);
  assert.equal(scroll.scrollTop, 250);
  assert.equal(field.value, 'fictional unsaved scene');
  assert.deepEqual(events, [
    ['focus', { preventScroll: true }],
    ['selection', 2, 7, 'backward'],
    ['scroll', { top: 250, left: 0, behavior: 'instant' }],
  ]);
});

test('offscreen blur preserves last visible scroll and captures latest caret', () => {
  const { field, form, scroll } = fixture();
  let point = captureStudioReturnPoint(form, field);
  scroll.scrollTop = 0;
  field.rect = { top: 900, bottom: 980 };
  field.selectionStart = field.selectionEnd = 9;
  point = captureStudioReturnPoint(form, field, point);
  assert.equal(point.start, 9);
  assert.equal(point.ancestors[0].top, 250);
});

test('return rejects removed, foreign, disabled and nonselectable fields', () => {
  const { field, form } = fixture();
  const point = captureStudioReturnPoint(form, field);
  assert.equal(restoreStudioReturnPoint({ contains: () => false }, point), false);
  field.isConnected = false;
  assert.equal(restoreStudioReturnPoint(form, point), false);
  field.isConnected = true;
  field.disabled = true;
  assert.equal(restoreStudioReturnPoint(form, point), false);
  field.disabled = false;
  field.selectionStart = null;
  assert.equal(restoreStudioReturnPoint(form, point), false);
  assert.equal(captureStudioReturnPoint(form, field), null);
});

test('layout change that leaves the field offscreen falls back to immediate visible focus', () => {
  const { field, form, events } = fixture();
  const point = captureStudioReturnPoint(form, field);
  field.rect = { top: 1000, bottom: 1100 };
  assert.equal(restoreStudioReturnPoint(form, point), true);
  assert.deepEqual(events.at(-1), ['fallback', { block: 'center', behavior: 'instant' }]);
});

function mobileFixture() {
  const f = fixture();
  const viewport = Object.assign(new EventTarget(), { height: 320, offsetTop: 120 });
  let stopWatchTimer;
  const eventTarget = new EventTarget();
  Object.assign(f.document, {
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
  });
  Object.assign(f.document.defaultView, {
    visualViewport: viewport,
    setTimeout(fn) { stopWatchTimer = fn; return 1; },
    clearTimeout() { stopWatchTimer = null; },
  });
  return { ...f, viewport, expire: () => stopWatchTimer?.() };
}

test('visual viewport offset and keyboard height determine visibility, not layout height', () => {
  const f = mobileFixture();
  f.field.rect = { top: 480, bottom: 540 };
  assert.equal(isStudioTargetVisible(f.field), false);
  f.field.rect = { top: 80, bottom: 160 };
  assert.equal(isStudioTargetVisible(f.field), true);
  assert.equal(isStudioTargetVisible(f.field, true), false);
  f.field.rect = { top: 150, bottom: 200 };
  assert.equal(isStudioTargetVisible(f.field, true), true);
});

test('post-focus keyboard resize only corrects visibility and never changes selection', () => {
  const f = mobileFixture();
  f.document.activeElement = f.field;
  const cancel = watchStudioReturnVisibility(f.form, f.field, () => true);
  f.field.rect = { top: 300, bottom: 390 };
  f.viewport.height = 200;
  f.viewport.dispatchEvent(new Event('resize'));
  assert.deepEqual(f.events, [['fallback', { block: 'center', behavior: 'instant' }]]);
  cancel();
  f.viewport.dispatchEvent(new Event('resize'));
  assert.equal(f.events.length, 1);
});

test('deferred visibility correction stops on scope loss, focus loss, interaction or expiry', () => {
  for (const stop of ['scope', 'focus', 'pointer', 'expire']) {
    const f = mobileFixture();
    let scoped = true;
    f.document.activeElement = f.field;
    f.field.rect = { top: 600, bottom: 700 };
    const cancel = watchStudioReturnVisibility(f.form, f.field, () => scoped);
    if (stop === 'scope') scoped = false;
    if (stop === 'focus') f.document.activeElement = null;
    if (stop === 'pointer') f.document.dispatchEvent(new Event('pointerdown'));
    if (stop === 'expire') f.expire();
    f.viewport.dispatchEvent(new Event('resize'));
    assert.deepEqual(f.events, [], stop);
    cancel();
  }
});

test('offset-only visual viewport pan is corrected once for paired scroll and resize events', () => {
  const f = mobileFixture();
  f.document.activeElement = f.field;
  f.field.rect = { top: 150, bottom: 200 };
  const cancel = watchStudioReturnVisibility(f.form, f.field, () => true);
  f.viewport.offsetTop = 230;
  f.viewport.dispatchEvent(new Event('scroll'));
  f.viewport.dispatchEvent(new Event('resize'));
  f.viewport.dispatchEvent(new Event('scroll'));
  assert.deepEqual(f.events, [['fallback', { block: 'center', behavior: 'instant' }]]);
  cancel();
  f.viewport.offsetTop = 300;
  f.viewport.dispatchEvent(new Event('scroll'));
  f.viewport.dispatchEvent(new Event('resize'));
  assert.equal(f.events.length, 1, 'both listeners must stop at cleanup');
});

test('viewport feedback is capped and user interaction cancels both listeners', () => {
  const f = mobileFixture();
  f.document.activeElement = f.field;
  f.field.rect = { top: 700, bottom: 800 };
  const cancel = watchStudioReturnVisibility(f.form, f.field, () => true);
  for (let i = 0; i < 7; i++) {
    f.viewport.offsetTop = i * 10;
    f.viewport.dispatchEvent(new Event('scroll'));
  }
  assert.equal(f.events.length, 4);
  cancel();
  const g = mobileFixture();
  g.document.activeElement = g.field;
  g.field.rect = { top: 700, bottom: 800 };
  const stop = watchStudioReturnVisibility(g.form, g.field, () => true);
  g.document.dispatchEvent(new Event('pointerdown'));
  g.viewport.dispatchEvent(new Event('scroll'));
  g.viewport.dispatchEvent(new Event('resize'));
  assert.deepEqual(g.events, []);
  stop();
});
