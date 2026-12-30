import test from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { mount } from './p3-story-ledger.fixture.mjs';

const session = id => ({ id, storyId: 'book', mode: 'story', messages: [] });
const resolve = (request, value) => act(async () => request.resolve(value));
const reject = request => act(async () => request.reject(new Error('private diagnostic')));
function ledger(sessionId, note) {
  return {
    meta: {
      sessionId, storyId: 'book', turnIndex: 4, revision: 9, storyAvailable: true, legacy: false,
      bounds: { overrides: 24, milestones: 24, npcs: 24, factions: 8, events: 8, knownFacts: 6, memories: 30,
        text: 320, key: 128, scan: 256, parentJsonBytes: 262144, sessionJsonBytes: 262144,
        stateMemoryText: 4096, forgottenKeys: 2048 },
      truncation: { overrides: false, milestones: false, npcs: false, factions: false, events: false,
        knownFacts: false, memories: false, text: false, sessionJson: false },
    },
    canon: { baseline: null, userNote: note ? { content: note, provenance: 'authored' } : null,
      milestones: [], overrides: [] },
    relationships: { npcs: [], sessionAppraisal: { provenance: 'unavailable' } },
    worldLedger: { provenance: 'unavailable', npcs: [], factions: [] },
    events: { provenance: 'unavailable', items: [] },
    memories: { provenance: 'unavailable', items: [] },
  };
}

async function openLedger(t) {
  const ui = mount(t);
  await ui.show({ open: true });
  await ui.click(ui.tab('ledger'));
  assert.equal(ui.requests.length, 1);
  return ui;
}

test('a preselected Ledger stays dormant while closed, hydrating, or bound to a foreign owner', async t => {
  const ui = mount(t, { initialTab: 'ledger' });
  await ui.show();
  ui.auth.loading = true;
  await ui.show({ open: true });
  ui.auth.loading = false;
  await ui.show({ session: { ...session('A'), userId: 'foreign' } });
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.memories.length, 0);
  await ui.show({ session: { ...session('A'), userId: 'owner' } });
  assert.equal(ui.requests.length, 1);
  const otherBook = ledger('A', 'another story');
  otherBook.meta.storyId = 'other';
  await resolve(ui.requests[0], otherBook);
  assert.doesNotMatch(ui.text(), /another story/);
  assert.ok(ui.button('Retry'));
});

test('closed and other tabs do no ledger reads; keyboard activation, tab linkage, Escape and fresh reopen', async t => {
  const ui = mount(t);
  await ui.show();
  await ui.show({ open: true });
  await ui.click(ui.tab('events'));
  await ui.click(ui.tab('memories'));
  await ui.click(ui.tab('style'));
  assert.equal(ui.requests.length, 0);
  await ui.key('End');
  const ledgerTab = ui.tab('ledger');
  assert.ok(ledgerTab, 'Ledger tab is present');
  assert.equal(document.activeElement, ledgerTab);
  assert.equal(ledgerTab.getAttribute('aria-selected'), 'true');
  assert.equal(ledgerTab.getAttribute('tabindex'), '0');
  const panel = ui.host.all.find(n => n.getAttribute('role') === 'tabpanel');
  assert.equal(panel.getAttribute('id'), ledgerTab.getAttribute('aria-controls'));
  assert.equal(panel.getAttribute('aria-labelledby'), ledgerTab.getAttribute('id'));
  assert.equal(panel.getAttribute('tabindex'), '0');
  assert.deepEqual(ui.requests.map(r => r.id), ['A']);
  assert.match(ui.text(), /Loading ledger/i);
  await ui.key('ArrowRight');
  assert.equal(document.activeElement, ui.tab('cast'));
  assert.ok(ui.requests[0].signal.aborted);
  await ui.key('ArrowLeft');
  assert.equal(document.activeElement, ledgerTab);
  await ui.key('Escape');
  assert.equal(document.activeElement, ui.opener);
  assert.ok(ui.requests[1].signal.aborted);
  await ui.show({ open: true });
  assert.equal(ui.tab('cast').getAttribute('aria-selected'), 'true');
  assert.equal(ui.requests.length, 2);
  await ui.click(ui.tab('ledger'));
  await resolve(ui.requests[1], ledger('A', 'closed result'));
  assert.doesNotMatch(ui.text(), /closed result/);
  await resolve(ui.requests[2], ledger('A', 'fresh result'));
  assert.match(ui.text(), /fresh result/);
  await ui.key('Home');
  assert.equal(document.activeElement, ui.tab('cast'));
});

test('every commit is bound to account and session, including the first after a switch and logout', async t => {
  const ui = await openLedger(t);
  await resolve(ui.requests[0], ledger('A', 'first secret'));
  assert.match(ui.text(), /first secret/);
  await ui.show({ session: session('B') });
  assert.doesNotMatch(ui.frames.join(' '), /first secret/);
  assert.equal(ui.requests[1].id, 'B');
  await resolve(ui.requests[1], ledger('B', 'second secret'));
  assert.match(ui.text(), /second secret/);
  ui.auth.user = { id: 'other' };
  await ui.show();
  assert.doesNotMatch(ui.frames.join(' '), /second secret/);
  await resolve(ui.requests[2], ledger('B', 'other secret'));
  assert.match(ui.text(), /other secret/);
  ui.auth.user = null;
  ui.auth.isAuthenticated = false;
  await ui.show();
  assert.doesNotMatch(ui.frames.join(' '), /other secret/);
  assert.equal(ui.requests.length, 3);
});

test('slow A → B → A, auth loss and late errors cannot repopulate or overwrite another request', async t => {
  const ui = await openLedger(t);
  await ui.show({ session: session('B') });
  await ui.show({ session: session('A') });
  assert.deepEqual(ui.requests.map(r => [r.id, r.signal.aborted]), [['A', true], ['B', true], ['A', false]]);
  await resolve(ui.requests[2], ledger('A', 'current row'));
  await reject(ui.requests[1]);
  await resolve(ui.requests[0], ledger('A', 'obsolete row'));
  assert.match(ui.text(), /current row/);
  assert.doesNotMatch(ui.text(), /obsolete row|retry/i);
  await ui.show({ session: session('B') });
  ui.auth.user = null;
  ui.auth.isAuthenticated = false;
  await ui.show();
  assert.ok(ui.requests[3].signal.aborted);
  await resolve(ui.requests[3], ledger('B', 'signed out row'));
  assert.doesNotMatch(ui.text(), /signed out row/);
});

test('reject a mismatched response, allow local retry and clear failures on scope changes and close', async t => {
  const ui = await openLedger(t);
  await resolve(ui.requests[0], ledger('B', 'wrong session'));
  assert.doesNotMatch(ui.text(), /wrong session/);
  assert.ok(ui.host.all.some(n => n.getAttribute('role') === 'alert'));
  await ui.click(ui.button('Retry'));
  assert.match(ui.text(), /Loading ledger/i);
  assert.equal(ui.requests[1].id, 'A');
  await reject(ui.requests[1]);
  assert.ok(ui.button('Retry'));
  assert.doesNotMatch(ui.text(), /private diagnostic/);
  await ui.show({ session: session('B') });
  assert.doesNotMatch(ui.frames.join(' '), /retry/i);
  assert.equal(ui.requests.length, 3);
  await reject(ui.requests[2]);
  await ui.key('Escape');
  await ui.show({ open: true });
  await ui.click(ui.tab('ledger'));
  assert.doesNotMatch(ui.frames.join(' '), /retry/i);
  await reject(ui.requests[3]);
  await ui.click(ui.button('Retry'));
  await resolve(ui.requests[4], ledger('B', 'recovered'));
  assert.match(ui.text(), /recovered/);
});

test('empty, partial legacy and inaccessible parent reports stay distinct', async t => {
  const ui = await openLedger(t);
  await resolve(ui.requests[0], ledger('A'));
  assert.match(ui.text(), /No ledger entries/i);
  await ui.show({ session: session('B') });
  const partial = ledger('B', 'preserved note');
  Object.assign(partial.meta, { legacy: true, turnIndex: null });
  await resolve(ui.requests[1], partial);
  assert.match(ui.text(), /legacy/i);
  assert.match(ui.text(), /preserved note/);
  assert.doesNotMatch(ui.text(), /Turn 0/i);
  await ui.show({ session: session('C') });
  const unavailable = ledger('C', 'must stay hidden');
  Object.assign(unavailable.meta, { legacy: true, storyId: null, turnIndex: null, storyAvailable: false });
  await resolve(ui.requests[2], unavailable);
  assert.match(ui.text(), /legacy/i);
  assert.match(ui.text(), /story is unavailable/i);
  assert.doesNotMatch(ui.text(), /No ledger entries|must stay hidden|Turn 0/i);
});

test('a fresh session can have a Story baseline but no session entries, including at real turn zero', async t => {
  const ui = await openLedger(t);
  const fresh = ledger('A');
  fresh.meta.turnIndex = 0;
  fresh.canon.baseline = { title: 'The lighthouse', worldPremise: 'Only fog', worldRules: '', provenance: 'authored' };
  await resolve(ui.requests[0], fresh);
  assert.match(ui.text(), /Turn 0/);
  assert.match(ui.text(), /Only fog/);
  assert.match(ui.text(), /No session entries/i);
  assert.doesNotMatch(ui.text(), /No ledger entries/i);
});

test('read-only sections show actual provenance, mixed scores, source-specific memories, limits and escaped text', async t => {
  const ui = await openLedger(t);
  const dto = ledger('A', '<script>plain text</script>');
  dto.canon.baseline = { title: 'Harbor', worldPremise: 'A lost port', worldRules: 'No clocks', provenance: 'authored' };
  dto.canon.overrides.push({ id: null, type: 'add_fact', target: 'Gate', replacement: 'Locked', note: 'At dusk',
    source: 'session', provenance: 'authored' });
  dto.canon.milestones.push({ arcId: null, content: 'Landed', provenance: 'inferred' },
    { arcId: 'arc', content: 'Find the key', provenance: 'authored' });
  dto.relationships.npcs.push(
    { id: 'r', name: 'Reed', trust: 12, affinity: null, disposition: 'Wary', note: 'Keeps watch', provenance: 'inferred' },
    { id: 'q', name: 'Quill', trust: null, affinity: null, disposition: '', note: '', provenance: 'unavailable' });
  dto.worldLedger = { provenance: 'inferred', npcs: [], factions: [{ id: 'g', name: 'Guild', location: 'Dock',
    status: 'Hidden', agenda: 'Wait', knownFacts: ['Lost map'], lastUpdatedTurn: 0 }] };
  dto.events = { provenance: 'inferred', items: [{ title: 'Foghorn', description: 'A warning', ttlTurns: null }] };
  dto.memories = { provenance: 'inferred', items: ['story_memory', 'session_state'].map(source => ({
    source, id: 'same', kind: 'event', content: 'memory-' + source, createdAt: null, provenance: 'inferred',
  })) };
  Object.assign(dto.meta.truncation, { text: true, knownFacts: true, sessionJson: true });
  await resolve(ui.requests[0], dto);
  const text = ui.text();
  for (const expected of ['Harbor', 'A lost port', 'No clocks', 'Gate', 'Locked', 'At dusk', 'Landed',
    'Find the key', 'Reed', 'Quill', 'Wary', 'Keeps watch', 'Guild', 'Dock', 'Hidden', 'Wait', 'Lost map',
    'Foghorn', 'A warning', 'memory-story_memory', 'memory-session_state', '<script>plain text</script>']) {
    assert.ok(text.includes(expected), expected);
  }
  assert.ok(!ui.host.all.some(n => n.tagName === 'SCRIPT'));
  assert.match(text, /Inferred.{0,30}Landed/i);
  assert.match(text, /Authored.{0,30}Find the key/i);
  assert.match(text, /Trust\s*\+12/i);
  assert.match(text, /Affinity\s*Unavailable/i);
  assert.match(text, /Session appraisal.{0,5}Unavailable/i);
  assert.doesNotMatch(text, /Trust\s*0|Affinity\s*0|0 turns left/i);
  assert.match(text, /shortened|omitted/i);
  assert.match(text, /known facts/i);
  assert.match(text, /session data/i);
});

test('recorded memories cannot flash on a sibling, switch accounts or survive close', async t => {
  const ui = mount(t, { initialTab: 'memories' });
  await ui.show({ open: true });
  await resolve(ui.memories[0], { memories: [{ id: 'm', content: 'memory A' }] });
  assert.match(ui.text(), /memory A/);
  await ui.show({ session: session('B') });
  assert.doesNotMatch(ui.frames.join(' '), /memory A/);
  ui.auth.user = { id: 'other' };
  await ui.show();
  await resolve(ui.memories[1], { memories: [{ id: 'm', content: 'stale B' }] });
  assert.doesNotMatch(ui.text(), /stale B/);
  await resolve(ui.memories[2], { memories: [{ id: 'm', content: 'memory B' }] });
  assert.match(ui.text(), /memory B/);
  await ui.show({ open: false });
  await ui.show({ open: true });
  assert.doesNotMatch(ui.frames.join(' '), /memory B/);
  assert.equal(ui.requests.length, 0);
});

test('StoryChatView drops its open inspector before loading another account at the same exact URL', async t => {
  const ui = mount(t, { chat: true });
  await ui.show();
  await resolve(ui.sessions[0], { ...session('A'), userId: 'owner' });
  await ui.click(ui.button('World & Cast'));
  await ui.click(ui.tab('memories'));
  await resolve(ui.memories[0], { memories: [{ id: 'm', content: 'owner memory' }] });
  assert.match(ui.text(), /owner memory/);
  ui.auth.user = { id: 'other' };
  await ui.show();
  assert.doesNotMatch(ui.frames.join(' '), /owner memory|The lighthouse/);
  await resolve(ui.sessions[1], { ...session('A'), userId: 'other' });
  assert.equal(ui.tab('memories'), undefined);
  assert.equal(ui.requests.length, 0);
});
