import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH ||
    process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH ||
    path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR) {
  throw new Error('Run through scripts/run-tests.js with disposable SQLite.');
}
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });
const localFetch = globalThis.fetch;
let outboundCalls = 0;
globalThis.fetch = async () => {
  outboundCalls++;
  throw new Error('Outbound fetch is blocked');
};

const { default: express } = await import('express');
const { default: chatRoutes } = await import('../backend/routes/chat.route.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { authService } = await import('../backend/services/auth.service.js');
const { UniverseClient } = await import('../shared/client/universe-client.js');
const db = getDatabase();
const app = express();
app.use('/api', chatRoutes);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const stamp = '2026-12-30T00:00:00.000Z';
const later = '2026-12-30T00:01:00.000Z';
let owner, other;

async function story(id, visibility = 'public') {
  await db.prepare('INSERT INTO stories (id,title,visibility,owner_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run(id, 'Fixture Story', visibility, other.user.id, stamp, stamp);
}

async function session(id, { user = owner.user.id, storyId = 'shared', mode = 'story',
  title = id, character = null, updatedAt = stamp, state = '{"story":{"turnIndex":4}}' } = {}) {
  await db.prepare(`
    INSERT INTO chat_sessions (id,user_id,character_id,story_id,mode,title,story_config_json,narrative_state,revision,created_at,updated_at)
    VALUES (?,?,?,?,?,?,'{"secret":"CONFIG SECRET"}',?,7,?,?)
  `).run(id, user, character, storyId, mode, title, state, stamp, updatedAt);
}

async function message(id, sessionId, position) {
  await db.prepare("INSERT INTO chat_messages (id,session_id,role,content,position,created_at) VALUES (?,?,'model','TRANSCRIPT SECRET',?,?)")
    .run(id, sessionId, position, stamp);
}

const snapshot = storyState => JSON.stringify({
  narrativeState: { story: storyState, memories: ['STATE MEMORY SECRET'] }
});

async function event(id, sessionId, position, { kind = 'turn', messageId = null, createdAt = stamp,
  state = snapshot({ turnIndex: 4 }) } = {}) {
  await db.prepare(`
    INSERT INTO chat_state_events (id,session_id,position,kind,message_id,created_at,before_state,after_state)
    VALUES (?,?,?,?,?,?,'BEFORE SECRET',?)
  `).run(id, sessionId, position, kind, messageId, createdAt, state);
}

async function cursor(sessionId, count, messageId) {
  await db.prepare('INSERT INTO story_chronicle_checkpoints VALUES (?,?,?,6,?)').run(sessionId, count, messageId, later);
}

before(async () => {
  owner = await authService.register({ username: 'owner_p4', email: 'owner@example.test', password: 'Fixture-password' });
  other = await authService.register({ username: 'other_p4', email: 'other@example.test', password: 'Fixture-password' });
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(owner.user.id);
  for (const id of ['shared', 'different', 'bounded', 'revoked-parent']) await story(id);
  await story('private-parent', 'draft');
  await db.prepare("UPDATE stories SET owner_user_id = ? WHERE id = 'private-parent'").run(owner.user.id);
  await story('draft-parent', 'draft');
  await db.exec("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES ('char','Fixture','fixture','now','now')");
  await session('current');
  await session('sibling', { updatedAt: later, state: 'x'.repeat(300000) });
  await session('foreign', { user: other.user.id, title: 'FOREIGN SECRET' });
  await session('different', { storyId: 'different', title: 'DIFFERENT STORY SECRET' });
  await session('character', { mode: 'character', character: 'char' });
  await session('ownerless', { user: null });
  await session('revoked', { user: other.user.id, storyId: 'revoked-parent' });
  await session('private', { user: other.user.id, storyId: 'private-parent' });
  await session('draft', { user: other.user.id, storyId: 'draft-parent' });
  await session('draft-admin', { storyId: 'draft-parent' });
  await session('bounded', { storyId: 'bounded' });
  for (let i = 0; i < 13; i++) {
    await session('bounded-' + String(i).padStart(2, '0'), { storyId: 'bounded', updatedAt: later });
    await event('bounded-event-' + i, 'bounded', 2);
    await event('bounded-later-' + i, 'bounded', 3);
  }

  await db.exec('PRAGMA ignore_check_constraints = ON');
  await db.exec('PRAGMA foreign_keys = OFF');
  await session('legacy', { mode: 'character', state: '{}' });
  await session('legacy-default', { mode: 'character', storyId: null });
  await session('legacy-no-parent', { storyId: null });
  await session('missing', { storyId: 'missing-parent' });
  await db.exec('PRAGMA foreign_keys = ON');
  await db.exec('PRAGMA ignore_check_constraints = OFF');

  await message('opening', 'current', 0);
  await message('answer', 'current', 1);
  await message('foreign-message', 'foreign', 0);
  await message('sibling-message', 'sibling', 0);
  await message('invalid\u200b', 'current', 6);
  await event('opening-event', 'current', 0, { kind: 'initial', messageId: 'opening',
    state: snapshot({ turnIndex: 0, activeEvents: [] }) });
  await event('turn-event', 'current', 1, { messageId: 'answer', state: snapshot({
    turnIndex: 1, location: 'Hall', arcId: 'arc', arcTitle: 'Arrival', lastBeat: { beatType: 'event', label: 'Call',
      directorDirective: 'DIRECTIVE SECRET' }, canonDivergence: 0, tensionLevel: 25,
    activeEvents: [{ title: 'DO NOT RETURN EVENT TEXT' }]
  }) });
  await event('foreign-anchor', 'current', 2, { messageId: 'foreign-message', state: '{broken' });
  await event('oversized', 'current', 3, { kind: 'autoplay', state: snapshot({ location: 'é'.repeat(131072) }) });
  await event('missing-state', 'current', 4, { state: '{}' });
  await event('wrong-position', 'current', 5, { messageId: 'answer', state: snapshot({
    turnIndex: '1', location: { secret: 'INVALID LOCATION' }, tensionLevel: 140, canonDivergence: -1, activeEvents: [null]
  }) });
  await event('invalid-anchor', 'current', 6, { messageId: 'invalid\u200b', state: snapshot({
    turnIndex: 2, location: 'x'.repeat(159) + '🦉', arcId: '__proto__', tensionLevel: 140,
    canonDivergence: -1, activeEvents: [null]
  }) });
  await event('invalid-event\u200b', 'current', -1, { kind: 'SECRET KIND', createdAt: '2026-02-30T00:00:00.000Z' });
  await event('sibling-event', 'sibling', 0, { state: snapshot({ location: 'SIBLING STATE SECRET' }) });
  await event('foreign-event', 'foreign', 0, { state: snapshot({ location: 'FOREIGN STATE SECRET' }) });
  for (const id of ['private', 'missing', 'revoked']) {
    await event(id + '-event', id, 0, { state: snapshot({ location: 'DENIED STATE SECRET' }) });
  }
  await cursor('current', 2, 'answer');
  await cursor('sibling', 2, 'sibling-message');
  await cursor('revoked', 1, 'foreign-message');
  await db.prepare("INSERT INTO story_memories VALUES ('secret','shared','current','fact','STORED MEMORY SECRET',?)").run(stamp);
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await closeDatabase();
  globalThis.fetch = localFetch;
  assert.equal(outboundCalls, 0);
});

async function request(id, token = owner.token) {
  const response = await localFetch(base + '/chats/' + encodeURIComponent(id) + '/story-checkpoints', {
    headers: token ? { Authorization: 'Bearer ' + token } : {}
  });
  assert.match(response.headers.get('cache-control') ?? '', /no-store/, id);
  return response;
}

async function read(id = 'current', token) {
  const response = await request(id, token);
  assert.equal(response.status, 200, id);
  return response.json();
}

test('requires auth and a strict exact owner Story session, even for an admin', async () => {
  assert.equal((await authService.getUserFromToken(owner.token)).role, 'admin');
  assert.equal((await request('current', null)).status, 401);
  for (const id of [' ', ' current', 'current\n', '\u200b', '__proto__', 'x'.repeat(129), 'character', 'legacy-default']) {
    assert.equal((await request(id)).status, 400, id);
  }
  for (const id of ['absent', 'foreign', 'ownerless']) {
    assert.equal((await request(id)).status, 404, id);
  }
  assert.equal((await request('current', other.token)).status, 404);
});

function assertUnavailable(result) {
  assert.equal(result.meta.storyAvailable, false);
  assert.equal(result.meta.storyId, null);
  assert.deepEqual(result.meta.truncation, { checkpoints: false, siblings: false, text: false, stateJson: false });
  assert.deepEqual(result.checkpoints, []);
  assert.equal(result.chronicleCursor, null);
  assert.deepEqual(result.siblings, []);
}

test('suppresses all sections for missing or inaccessible parents and legacy mode', async () => {
  for (const id of ['legacy', 'legacy-no-parent', 'missing', 'private']) assertUnavailable(await read(id, id === 'private' ? other.token : undefined));
  assert.equal((await read('legacy')).meta.legacy, true);
  assert.equal((await read('legacy-no-parent')).meta.legacy, true);
  assert.equal((await read('draft', other.token)).meta.storyAvailable, true);
  assert.equal((await read('draft-admin')).meta.storyAvailable, true);
});

test('uses the final parent visibility after all scoped reads', async (t) => {
  const accessible = await read('revoked', other.token);
  assert.equal(accessible.checkpoints.length, 1);
  assert.equal(accessible.chronicleCursor.lastMessageId, null);
  const prepare = db.prepare.bind(db);
  let revoked = false;
  const scopedReads = new Set();
  t.mock.method(db, 'prepare', sql => {
    for (const table of ['chat_state_events', 'story_chronicle_checkpoints', 'chat_sessions WHERE user_id']) {
      if (sql.includes('FROM ' + table)) scopedReads.add(table);
    }
    if (!revoked && /\bFROM stories\b/i.test(sql)) {
      revoked = true;
      return {
        async get(...args) {
          assert.equal(scopedReads.size, 3);
          await prepare("UPDATE stories SET visibility = 'draft', owner_user_id = ? WHERE id = 'revoked-parent'").run(owner.user.id);
          return prepare(sql).get(...args);
        }
      };
    }
    return prepare(sql);
  });
  assertUnavailable(await read('revoked', other.token));
  assert.equal(revoked, true);
});

test('projects recorded metadata with nullable invalid values and distinct cursor and siblings', async () => {
  const result = await read();
  assert.deepEqual(Object.keys(result), ['meta', 'checkpoints', 'chronicleCursor', 'siblings']);
  assert.deepEqual(result.meta.bounds, { checkpoints: 24, siblings: 12, text: 160, stateJsonBytes: 262144 });
  assert.equal(result.meta.storyId, 'shared');
  assert.equal(result.meta.revision, 7);
  assert.equal(result.meta.legacy, false);
  const byId = Object.fromEntries(result.checkpoints.map(row => [row.id, row]));
  assert.deepEqual(byId['turn-event'], {
    id: 'turn-event', kind: 'turn', position: 1, messageId: 'answer', createdAt: stamp, stateStatus: 'recorded',
    state: { turnIndex: 1, location: 'Hall', arcId: 'arc', arcTitle: 'Arrival', beatType: 'event', beatLabel: 'Call',
      canonDivergence: 0, tensionLevel: 25, activeEventCount: 1 }
  });
  assert.equal(byId['opening-event'].state.turnIndex, 0);
  assert.equal(byId['opening-event'].state.activeEventCount, 0);
  for (const [id, status] of [['foreign-anchor', 'malformed'], ['oversized', 'oversized'], ['missing-state', 'unavailable']]) {
    assert.equal(byId[id].stateStatus, status);
    assert.equal(byId[id].state, null);
  }
  for (const id of ['foreign-anchor', 'wrong-position', 'invalid-anchor']) assert.equal(byId[id].messageId, null);
  assert.equal(byId['wrong-position'].stateStatus, 'malformed');
  assert.equal(byId['wrong-position'].state, null);
  assert.deepEqual(byId['invalid-anchor'].state, {
    turnIndex: 2, location: 'x'.repeat(159), arcId: null, arcTitle: null, beatType: null, beatLabel: null,
    canonDivergence: null, tensionLevel: null, activeEventCount: null
  });
  const invalid = result.checkpoints.at(-1);
  for (const key of ['id', 'kind', 'position', 'createdAt']) assert.equal(invalid[key], null, key);
  assert.equal(result.meta.truncation.stateJson, true);
  assert.equal(result.meta.truncation.text, true);
  assert.deepEqual(result.chronicleCursor, {
    kind: 'internal_summarization', summarizedCount: 2, lastMessageId: 'answer', revision: 6, updatedAt: later
  });
  assert.deepEqual(result.siblings, ['sibling', 'current'].map((id, i) => ({
    sessionId: id, title: id, revision: 7, turnIndex: null, messageCount: null,
    updatedAt: i === 0 ? later : stamp, isCurrent: i === 1
  })));
  assert.equal((await read('sibling')).chronicleCursor.lastMessageId, null);
  assert.deepEqual((await read('foreign', other.token)).siblings.map(row => row.sessionId), ['foreign']);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|DO NOT RETURN|foreign-message|sibling-event/);
});

test('uses stable cap-plus-one ordering without inventing a current sibling', async () => {
  const result = await read('bounded');
  assert.equal(result.checkpoints.length, 24);
  assert.equal(result.siblings.length, 12);
  assert.deepEqual(result.meta.truncation, { checkpoints: true, siblings: true, text: false, stateJson: false });
  assert.deepEqual(result.checkpoints.slice(0, 2).map(row => row.id), ['bounded-later-12', 'bounded-later-11']);
  assert.deepEqual(result.siblings.map(row => row.sessionId),
    Array.from({ length: 12 }, (_, i) => 'bounded-' + String(12 - i).padStart(2, '0')));
  assert.equal(result.siblings.some(row => row.isCurrent), false);
  assert.deepEqual(await read('bounded'), result);
});

test('uses SELECTs only, keeps stored rows stable and blocks provider fetches', async (t) => {
  const tables = ['chat_sessions', 'chat_state_events', 'chat_messages', 'story_chronicle_checkpoints', 'story_memories', 'stories'];
  const prepare = db.prepare.bind(db);
  const rows = () => Promise.all(tables.map(table => prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()));
  const original = await rows();
  t.mock.method(db, 'prepare', sql => {
    assert.match(sql.trim(), /^SELECT\b/i);
    if (/\bFROM users\b/i.test(sql)) return prepare(sql);
    assert.doesNotMatch(sql, /SELECT\s+\*|\b(before_state|content|message_variants|story_memories|character_memories|story_config_json)\b/i);
    return prepare(sql);
  });
  t.mock.method(db, 'exec', () => assert.fail('Unexpected db.exec during checkpoint read'));
  await read();
  assert.deepEqual(await rows(), original);
  assert.equal(outboundCalls, 0);
});

test('shared client encodes the session, passes cancellation and rejects a stale account response', async (t) => {
  let finish;
  let token = 'account-a';
  const abort = new AbortController();
  const client = new UniverseClient({ getToken: () => token, setToken: next => { token = next; } });
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, '/api/chats/current%2Fbranch/story-checkpoints');
    assert.equal(options.signal, abort.signal);
    assert.equal(options.headers.Authorization, 'Bearer account-a');
    return new Promise(resolve => { finish = resolve; });
  });
  const pending = client.getStoryCheckpoints('current/branch', { signal: abort.signal });
  client.setToken(null);
  finish(Response.json({ meta: { sessionId: 'current/branch' } }));
  await assert.rejects(pending, { name: 'AbortError' });
});
