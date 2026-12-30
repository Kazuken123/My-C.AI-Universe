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
let providerCalls = 0;
globalThis.fetch = async () => {
  providerCalls++;
  throw new Error('Outbound fetch is blocked');
};

const { default: express } = await import('express');
const { default: chatRoutes } = await import('../backend/routes/chat.route.js');
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { authService } = await import('../backend/services/auth.service.js');
const { memoryKey } = await import('../backend/models/ChatSession.js');
const { UniverseClient } = await import('../shared/client/universe-client.js');
const db = getDatabase();
const app = express();
app.use('/api', chatRoutes);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api`;
const stamp = '2026-12-30T00:00:00.000Z';
let owner, other;

async function seedStory(id, visibility, content, ownerId) {
  await db.prepare(`INSERT INTO stories
    (id, title, visibility, owner_user_id, world_premise, canon_overrides_json, arcs_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, 'Fixture Story', visibility, ownerId, content,
    JSON.stringify([{ type: 'add_fact', target: 'Baseline oath', providerToken: 'hidden-provider' }]),
    JSON.stringify([{ id: 'arc', title: 'Arrival', canonMilestones: Array.from({ length: 26 }, (_, i) => `Milestone ${i}`) }]),
    stamp, stamp);
}

async function seedSession(id, user, { story = 'shared', mode = 'story', character = null, state = {}, config = {} } = {}) {
  await db.prepare(`INSERT INTO chat_sessions
    (id, user_id, character_id, story_id, mode, title, story_config_json, narrative_state, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, user.id, character, story, mode, 'Fixture',
    JSON.stringify(config), JSON.stringify(state), 7, stamp, stamp);
}

async function memory(id, sessionId, storyId, content) {
  await db.prepare(`INSERT INTO story_memories (id, session_id, story_id, kind, content, created_at)
    VALUES (?, ?, ?, 'fact', ?, ?)`).run(id, sessionId, storyId, content, stamp);
}

before(async () => {
  owner = await authService.register({ username: 'owner_p3', email: 'owner@example.test', password: 'Fixture-password' });
  other = await authService.register({ username: 'other_p3', email: 'other@example.test', password: 'Fixture-password' });
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(owner.user.id);
  await seedStory('shared', 'public', 'Authored premise', other.user.id);
  await seedStory('draft', 'draft', 'PRIVATE DRAFT', owner.user.id);
  await seedStory('other-draft', 'draft', 'Regular owner draft', other.user.id);
  await seedStory('large-parent', 'public', 'Oversized canon fixture', owner.user.id);
  await seedStory('revoked-parent', 'public', 'REVOKED CANON', owner.user.id);
  await db.exec(`INSERT INTO characters (id, name, system_prompt, created_at, updated_at)
    VALUES ('char', 'Fixture character', 'fixture', 'now', 'now');`);
  const forgotten = { kind: 'fact', content: 'FORGOTTEN' };
  const npcs = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`npc${i}`, {
    name: `Name ${i}`, knownFacts: Array(8).fill('Runtime fact'), raw: 'hidden-provider'
  }]));
  const factions = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`faction${i}`, { name: `Faction ${i}` }]));
  Object.defineProperty(npcs, '__proto__', { enumerable: true, value: { name: 'POLLUTED' } });
  npcs.constructor = { name: 'POLLUTED' };
  npcs['x'.repeat(200)] = { name: 'OVERSIZE KEY' };
  await seedSession('first', owner.user, {
    config: { userNote: 'My rule', sessionOverrides: [{ type: 'add_fact', replacement: 'My canon' },
      ...Array.from({ length: 26 }, (_, i) => ({ type: 'alter_event', target: `Override ${i}`, replacement: 'Replacement' }))] },
    state: {
      memories: [{ kind: 'fact', content: 'Runtime session memory', createdAt: '2026-12-30T01:00:00.000Z' },
        null, { kind: {}, content: 'MALFORMED' }, forgotten],
      forgottenMemoryKeys: [memoryKey(forgotten)],
      story: {
        turnIndex: 5,
        activeEvents: Array.from({ length: 10 }, (_, i) => ({ title: `Event ${i}`, description: { raw: 'hidden-provider' } })),
        triggeredMilestones: ['Observed outcome'],
        npcRelations: { npc0: { name: 'Name 0', trust: 0, affinity: 0 }, npc1: { name: 'Name 1', trust: 25 } },
        worldLedger: { npcs, factions }
      }
    }
  });
  await seedSession('second', owner.user, { state: { story: { turnIndex: 0 } } });
  await seedSession('foreign', other.user, { state: { story: { turnIndex: 0 } } });
  await seedSession('character', owner.user, { mode: 'character', character: 'char' });
  // Reproduce historical rows that predate the current table's mode/link constraint.
  await db.exec('PRAGMA ignore_check_constraints = ON');
  await db.exec('PRAGMA foreign_keys = OFF');
  try {
    await seedSession('legacy', owner.user, { mode: 'story', story: null });
    await seedSession('legacy-link', owner.user, { mode: 'character' });
    await seedSession('missing-parent', owner.user, { story: 'deleted-story', state: { story: { activeEvents: ['UNAVAILABLE SOURCE'] } } });
  } finally {
    await db.exec('PRAGMA ignore_check_constraints = OFF');
    await db.exec('PRAGMA foreign_keys = ON');
  }
  await seedSession('private-parent', other.user, {
    story: 'draft', state: { story: { activeEvents: ['PRIVATE DRAFT'] } }
  });
  await seedSession('own-draft', owner.user, { story: 'draft' });
  await seedSession('regular-own-draft', other.user, { story: 'other-draft' });
  await seedSession('revoked', other.user, {
    story: 'revoked-parent', state: { story: { activeEvents: ['REVOKED EVENT'] } }
  });
  await seedSession('malformed', owner.user);
  await db.prepare('UPDATE chat_sessions SET narrative_state = ? WHERE id = ?').run('{ broken', 'malformed');
  await seedSession('large', owner.user, {
    story: 'large-parent', state: { unused: 'x'.repeat(262144), story: { activeEvents: ['OVERSIZED STATE'] } }
  });
  await db.prepare('UPDATE stories SET arcs_json = ? WHERE id = ?')
    .run(JSON.stringify([{ canonMilestones: ['x'.repeat(262144)] }]), 'large-parent');
  for (let i = 0; i < 32; i++) await memory(`memory${i}`, 'first', 'shared', 'm'.repeat(500));
  await memory('sibling-memory', 'second', 'shared', 'SIBLING SESSION');
  await memory('foreign-memory', 'foreign', 'shared', 'FOREIGN SESSION');
  await memory('mismatched-story', 'first', 'draft', 'WRONG STORY');
  await memory('revoked-memory', 'revoked', 'revoked-parent', 'REVOKED MEMORY');
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await closeDatabase();
  globalThis.fetch = localFetch;
  assert.equal(providerCalls, 0);
});

function ledger(id, token = owner.token) {
  return localFetch(`${base}/chats/${encodeURIComponent(id)}/story-ledger`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function read(id, token) {
  const response = await ledger(id, token);
  assert.equal(response.status, 200, id);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return response.json();
}

test('route requires auth, validates IDs and restricts even admins to owned Story sessions', async () => {
  assert.equal((await authService.getUserFromToken(owner.token)).role, 'admin');
  assert.equal((await ledger('first', null)).status, 401);
  for (const id of [' ', ' first', 'first\n', '\u0085', 'x'.repeat(129)]) {
    assert.equal((await ledger(id)).status, 400);
  }
  assert.equal((await ledger('absent')).status, 404);
  assert.equal((await ledger('foreign')).status, 404);
  assert.equal((await ledger('first', other.token)).status, 404);
  assert.equal((await ledger('character')).status, 400);
});

test('parent access gates both baseline and runtime, including legacy and missing parent rows', async () => {
  for (const [id, token] of [['legacy', owner.token], ['missing-parent', owner.token], ['private-parent', other.token]]) {
    const result = await read(id, token);
    assert.equal(result.meta.storyAvailable, false);
    assert.equal(result.meta.storyId, null);
    assert.equal(result.canon.baseline, null);
    assert.deepEqual(result.events.items, []);
    assert.deepEqual(result.memories.items, []);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE DRAFT|UNAVAILABLE SOURCE/);
  }
  assert.equal((await read('legacy')).meta.legacy, true);
  assert.equal((await read('legacy-link')).meta.legacy, true);
  assert.equal((await read('legacy-link')).meta.storyAvailable, false);
  assert.equal((await read('own-draft')).canon.baseline.worldPremise, 'PRIVATE DRAFT');
  assert.equal((await read('regular-own-draft', other.token)).canon.baseline.worldPremise, 'Regular owner draft');
});

test('malformed and oversized stored JSON leaves usable baseline fields and an empty runtime projection', async () => {
  const malformed = await read('malformed');
  assert.equal(malformed.canon.baseline.worldPremise, 'Authored premise');
  assert.equal(malformed.meta.turnIndex, null);
  assert.deepEqual(malformed.worldLedger, { provenance: 'unavailable', npcs: [], factions: [] });
  const large = await read('large');
  assert.equal(large.canon.baseline.worldPremise, 'Oversized canon fixture');
  assert.equal(large.meta.truncation.sessionJson, true);
  assert.equal(large.meta.truncation.milestones, true);
  assert.deepEqual(large.events, { provenance: 'unavailable', items: [] });
  assert.deepEqual(large.canon.milestones, []);
});

test('a parent made private while memories are being read gates the entire ledger', async (t) => {
  assert.equal((await read('revoked', other.token)).meta.storyAvailable, true);
  const prepare = db.prepare.bind(db);
  t.mock.method(db, 'prepare', sql => {
    const statement = prepare(sql);
    if (!sql.includes('FROM story_memories WHERE session_id')) return statement;
    return {
      async all(...args) {
        const rows = await statement.all(...args);
        await prepare("UPDATE stories SET visibility = 'draft' WHERE id = 'revoked-parent'").run();
        return rows;
      }
    };
  });
  const result = await read('revoked', other.token);
  assert.equal(result.meta.storyAvailable, false);
  assert.doesNotMatch(JSON.stringify(result), /REVOKED/);
});

test('bounded stable projection separates authored canon from inferred state and uses exact-session memories', async () => {
  const result = await read('first');
  assert.deepEqual(await read('first'), result);
  assert.equal(result.meta.sessionId, 'first');
  assert.equal(result.meta.storyId, 'shared');
  assert.equal(result.meta.revision, 7);
  assert.equal(result.meta.turnIndex, 5);
  assert.equal(result.meta.storyAvailable, true);
  assert.equal(result.meta.legacy, false);
  assert.equal(result.canon.baseline.provenance, 'authored');
  assert.equal(result.canon.baseline.worldPremise, 'Authored premise');
  assert.deepEqual(result.canon.userNote, { content: 'My rule', provenance: 'authored' });
  assert.equal(result.canon.overrides.length, 24);
  assert.ok(result.canon.overrides.some(o => o.source === 'story' && o.provenance === 'authored'));
  assert.ok(result.canon.overrides.some(o => o.source === 'session' && o.replacement === 'My canon' && o.provenance === 'authored'));
  assert.equal(result.canon.milestones.length, 24);
  assert.ok(result.canon.milestones.some(m => m.provenance === 'inferred' && m.content === 'Observed outcome'));
  assert.deepEqual(result.relationships.sessionAppraisal, { provenance: 'unavailable' });
  assert.equal(result.relationships.npcs.find(npc => npc.id === 'npc0').trust, null);
  assert.equal(result.relationships.npcs.find(npc => npc.id === 'npc1').trust, 25);
  assert.equal(result.relationships.npcs.find(npc => npc.id === 'npc1').provenance, 'inferred');
  assert.equal(result.worldLedger.provenance, 'inferred');
  assert.equal(result.worldLedger.npcs.length, 24);
  assert.equal(result.worldLedger.npcs[0].knownFacts.length, 6);
  assert.equal(result.worldLedger.factions.length, 8);
  assert.equal(result.events.items.length, 8);
  assert.equal(result.events.provenance, 'inferred');
  assert.equal(result.memories.items.length, 30);
  assert.ok(result.memories.items.some(m => m.source === 'session_state' && m.content === 'Runtime session memory'));
  assert.ok(result.memories.items.every(m => m.content.length <= 320 && m.provenance === 'inferred'));
  assert.ok(['overrides', 'milestones', 'npcs', 'factions', 'knownFacts', 'events', 'memories', 'text']
    .every(key => result.meta.truncation[key]));
  assert.equal(Object.prototype.polluted, undefined);
  assert.doesNotMatch(JSON.stringify(result), /POLLUTED|OVERSIZE KEY|hidden-provider|FORGOTTEN|MALFORMED|SIBLING SESSION|FOREIGN SESSION|WRONG STORY/);
  assert.deepEqual((await read('second')).memories.items.map(m => m.content), ['SIBLING SESSION']);
  assert.deepEqual((await read('foreign', other.token)).memories.items.map(m => m.content), ['FOREIGN SESSION']);
});

test('read uses SELECTs only and leaves session, Story and memories byte-for-byte stable', async (t) => {
  const snapshot = async () => Promise.all(['chat_sessions', 'stories', 'story_memories'].map(
    table => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()
  ));
  const beforeRead = await snapshot();
  const prepare = db.prepare.bind(db);
  t.mock.method(db, 'prepare', sql => {
    assert.match(sql.trim(), /^SELECT\b/i);
    assert.doesNotMatch(sql, /\b(chat_messages|message_variants|character_memories)\b/i);
    return prepare(sql);
  });
  t.mock.method(db, 'exec', () => assert.fail('Unexpected db.exec during ledger read'));
  await read('first');
  assert.deepEqual(await snapshot(), beforeRead);
  assert.equal(providerCalls, 0);
});

test('shared client encodes the session ID and rejects responses after an account change', async (t) => {
  let finish;
  let token = 'account-a';
  const abort = new AbortController();
  const client = new UniverseClient({ getToken: () => token, setToken: next => { token = next; } });
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, '/api/chats/first%2Fbranch/story-ledger');
    assert.equal(options.signal, abort.signal);
    assert.equal(options.headers.Authorization, 'Bearer account-a');
    return new Promise(resolve => { finish = resolve; });
  });
  const pending = client.getStoryLedger('first/branch', { signal: abort.signal });
  client.setToken(null);
  finish(Response.json({ meta: { sessionId: 'first/branch' } }));
  await assert.rejects(pending, { name: 'AbortError' });
});
