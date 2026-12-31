import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH || process.env.TURSO_DATABASE_URL?.trim() || !process.env.DOTENV_CONFIG_PATH || path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR)
    throw Error('Use scripts/run-tests.js for isolated storage.');
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { chatSessionRepository: repo } = await import('../backend/repositories/ChatSessionRepository.js');
const { personaRepository } = await import('../backend/repositories/PersonaRepository.js');
const { ChatSession } = await import('../backend/models/ChatSession.js');
const { Character } = await import('../backend/models/Character.js');
const { ChatController } = await import('../backend/controllers/chat.controller.js');
const { AppraisalService, validateAppraisal } = await import('../backend/services/appraisal.service.js');
const { relationshipService: rel } = await import('../backend/services/relationship.service.js');
const { extractAndStripStateTag } = await import('../backend/core/llm-state-tags.js');
const { snapshot, prepareNarrativeState, textFingerprint, narrativeContext } = await import('../backend/services/chat-turn.pipeline.js');
const { generateCharacterPrompt } = await import('../backend/ai/prompt/characterPrompt.js');
const db = getDatabase();
after(closeDatabase);
const base = { intent: 'affection_or_support', userEffort: 'meaningful', contextStakes: 'shared_moment', evidence: 'I brought the notes', reason: 'You remembered their rehearsal.', mood: 'Warm', intensity: 0.4, affinityDelta: 3, trustDelta: 3, strainDelta: -3, memories: [] };
let seq = 0;
async function fixture() {
    const n = ++seq, user = 'phase1_user_' + n, char = 'phase1_char_' + n;
    await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES (?,?,'fixture','Fixture','now','now')").run(user, user);
    await db.prepare("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES (?,'Fixture','Fixture','now','now')").run(char);
    const session = new ChatSession({ userId: user, characterId: char, affinity: 73, trust: 70, relationshipStage: 'Crush / Infatuated' });
    const greeting = session.addMessage({ role: 'model', content: 'Ready for rehearsal?' });
    session.pendingEvent = { kind: 'initial', messageId: greeting.id, position: 0, before: snapshot(session) };
    await repo.save(session);
    return { user, char, session };
}
function response() {
    return { statusCode: 200, headersSent: false, events: [], setHeader() { }, flushHeaders() { this.headersSent = true; }, write(s) { this.events.push(s); }, end() { this.ended = true; }, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; } };
}
function controller(f, orchestrator, appraisal = base, personas = { findDefault: async () => null, findById: async () => null }) {
    const character = new Character({ id: f.char, name: 'Fixture', personality: 'Reserved, precise actor.' });
    return new ChatController(repo, { findById: async () => character, incrementInteractions: async () => { } }, personas, { retrieveRelevantMemories: async () => [], getSessionStorySummary: async () => '', updateRollingStorySummary: async () => null, detectAndStoreFromTurn: async () => { } }, orchestrator, rel, { appraise: async () => appraisal });
}
function request(f, body = {}, stream = false) { return { user: { id: f.user }, params: { sessionId: f.session.id }, body: { charId: f.char, sessionId: f.session.id, message: 'I brought the notes', ...body }, query: stream ? { stream: 'true' } : {}, headers: {} }; }

for (const kind of ['missing', 'foreign']) {
    for (const operation of ['create', 'turn']) {
        test(`A10 ${operation} rejects an explicit ${kind} persona`, async () => {
            const f = await fixture();
            const owned = await personaRepository.save({ name: 'Owned default', isDefault: true }, f.user);
            const personaId = kind === 'foreign'
                ? (await personaRepository.save({ name: 'Other user persona' }, (await fixture()).user)).id
                : 'persona_missing_a10';
            let aiCalls = 0;
            const c = controller(f, { chat: async () => { aiCalls++; return 'Fixture reply.'; } }, base, personaRepository);
            const sessionCount = await db.prepare('SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id = ?').get(f.user);
            const res = response();

            if (operation === 'create') {
                await c.createChatSession(request(f, { characterId: f.char, personaId }), res);
            } else {
                await db.prepare('UPDATE chat_sessions SET persona_id = ? WHERE id = ?').run(owned.id, f.session.id);
                await c.sendChatMessage(request(f, { personaId }), res);
            }

            assert.equal(res.statusCode, 404);
            assert.deepEqual(res.body, { error: { message: 'Persona not found', code: 404 } });
            assert.equal(aiCalls, 0);
            assert.deepEqual(await db.prepare('SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id = ?').get(f.user), sessionCount);
            const saved = await repo.findById(f.session.id, f.user);
            assert.equal(saved.messages.length, 1);
            assert.equal(saved.personaId, operation === 'turn' ? owned.id : f.session.personaId);
        });
    }
}

test('A10 preserves omitted, shared default, and owned personas', async () => {
    const f = await fixture();
    const defaultPersona = await personaRepository.save({ name: 'Owned default', isDefault: true }, f.user);
    const owned = await personaRepository.save({ name: 'Owned alternative' }, f.user);
    assert.ok(await personaRepository.findById('persona_default', f.user));
    let capturedPersonaId;
    const c = controller(f, { chat: async (_character, _message, _history, options) => {
        capturedPersonaId = options.persona?.id;
        return 'Fixture reply.';
    } }, base, personaRepository);

    for (const [personaId, expectedId] of [[undefined, defaultPersona.id], ['persona_default', 'persona_default'], [owned.id, owned.id]]) {
        const input = personaId === undefined ? {} : { personaId };
        const created = response();
        await c.createChatSession(request(f, { characterId: f.char, ...input }), created);
        assert.equal(created.statusCode, 201);
        assert.equal(created.body.personaId, expectedId);

        const turn = response();
        await c.sendChatMessage(request(f, input), turn);
        assert.equal(turn.statusCode, 200);
        assert.equal(capturedPersonaId, personaId ?? f.session.personaId);
        assert.equal((await repo.findById(f.session.id, f.user)).personaId, personaId ?? f.session.personaId);
    }
});

test('appraisal rejects unsupported evidence, malformed scores, and unavailable models', async () => {
    assert.ok(validateAppraisal(base, 'I brought the notes'));
    assert.equal(validateAppraisal({ ...base, evidence: 'invented' }, 'I brought the notes'), null);
    assert.equal(validateAppraisal({ ...base, affinityDelta: '3' }, 'I brought the notes'), null);
    assert.equal(validateAppraisal({ ...base, mood: 'Anything' }, 'I brought the notes'), null);
    const service = new AppraisalService(async () => '{bad');
    assert.equal(await service.appraise({ character: {}, session: {}, userText: 'hello' }), null);
});
test('passive, repeated and missing appraisals cannot inflate closeness; repair is not romance', () => {
    const s = { affinity: 73, trust: 70, strain: 35, relationshipStage: 'Crush / Infatuated', relationshipMood: 'Calm' };
    for (const word of ['ok', 'thanks', 'sorry', 'spar']) {
        const next = rel.evaluateAppraisal({ session: s, userText: word, appraisal: { ...base, intent: word === 'sorry' ? 'rupture_repair' : 'spar_or_play', userEffort: 'none' } });
        assert.equal(next.affinity, 73);
        assert.equal(next.trust, 70);
    }
    assert.deepEqual(rel.evaluateAppraisal({ session: s, userText: 'thank you' }), s);
    const repeated = { ...s, narrativeState: { recentActions: [textFingerprint('I brought the notes')] } };
    assert.equal(rel.evaluateAppraisal({ session: repeated, userText: 'I brought the notes', appraisal: base }).affinity, 73);
    assert.equal(rel.evaluateAppraisal({ session: s, userText: 'I will fix what I broke', appraisal: { ...base, intent: 'rupture_repair' } }).affinity, 73);
});
test('mood remains independent at high bond, with bounded verified growth', () => {
    const next = rel.evaluateAppraisal({ session: { affinity: 80, trust: 80, strain: 0, relationshipStage: 'Deep Love / Devoted' }, userText: 'I brought the notes', appraisal: { ...base, mood: 'Guarded' } });
    assert.equal(next.relationshipMood, 'Guarded');
    assert.ok(next.affinity <= 86);
    assert.equal(extractAndStripStateTag('[[REL_STATE: {"intent":"neutral"}]]').cleanText, '');
});
test('atomic turns save sourced memory and appraisal before generation; ignore forged client history', async () => {
    const f = await fixture();
    let captured;
    const c = controller(f, { chat: async (char, text, history, options) => { captured = { history, options }; return 'Thanks for remembering.'; } }, { ...base, memories: [{ kind: 'fact', content: 'User brought notes', evidence: base.evidence }] });
    const res = response();
    await c.sendChatMessage(request(f, { memory: [{ role: 'user', content: 'FORGED' }] }), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.aiMessage.content, 'Thanks for remembering.');
    assert.equal(captured.options.appraisalManaged, true);
    assert.equal(captured.options.relationship.mood, 'Warm');
    assert.ok(!JSON.stringify(captured.history).includes('FORGED'));
    const saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.messages.length, 3);
    assert.equal(saved.narrativeState.memories[0].messageId, saved.messages[1].id);
    assert.equal(saved.narrativeState.memories[0].evidence, base.evidence);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM chat_state_events WHERE session_id=?').get(saved.id)).n, 2);
    assert.equal(narrativeContext(saved, 'notes').memories.length, 1);
});
test('stale writers and deleted sessions cannot be overwritten or resurrected', async () => {
    const f = await fixture();
    const a = await repo.findById(f.session.id, f.user), b = await repo.findById(f.session.id, f.user);
    a.addMessage({ role: 'user', content: 'winner' });
    await repo.save(a);
    b.addMessage({ role: 'user', content: 'stale' });
    await assert.rejects(repo.save(b), e => e.statusCode === 409);
    const c = await repo.findById(a.id, f.user);
    await repo.deleteById(a.id);
    await assert.rejects(repo.save(c), e => e.statusCode === 409);
    assert.equal(await repo.findById(a.id, f.user), null);
});
test('failed message insertion rolls back scores, revision, and events', async () => {
    const f = await fixture();
    const s = await repo.findById(f.session.id, f.user), revision = s.revision;
    s.affinity = 99;
    s.addMessage({ role: 'invalid', content: 'bad role' });
    await assert.rejects(repo.save(s));
    const persisted = await repo.findById(s.id, f.user);
    assert.equal(persisted.affinity, 73);
    assert.equal(persisted.revision, revision);
    assert.equal(persisted.messages.length, 1);
});
test('rewind restores state and clears future memories; editing persists the chosen variant', async () => {
    const f = await fixture(), c = controller(f, { chat: async () => 'A complete reply.' }), res = response();
    await c.sendChatMessage(request(f), res);
    assert.equal(res.statusCode, 200);
    const edit = response();
    await c.updateChatMessage({ user: { id: f.user }, params: { sessionId: f.session.id, messageId: res.body.aiMessage.id }, body: { content: 'Corrected reply.' } }, edit);
    assert.equal(edit.statusCode, 200);
    let saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.messages.at(-1).variants[0].text, 'Corrected reply.');
    const rewind = response();
    await c.rewindChatSession({ user: { id: f.user }, params: { sessionId: f.session.id }, body: { messageId: saved.messages[0].id } }, rewind);
    assert.equal(rewind.statusCode, 200);
    saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.affinity, 73);
    assert.equal(saved.messages.length, 1);
    assert.equal((saved.narrativeState.memories || []).length, 0);
});
test('regeneration and continuation never award extra relationship points', async () => {
    let replySeq = 0;
    const f = await fixture(), c = controller(f, { chat: async () => `A complete reply ${++replySeq}.` }), res = response();
    await c.sendChatMessage(request(f), res);
    const before = await repo.findById(f.session.id, f.user);
    const regen = response();
    await c.sendChatMessage(request(f, { regenerate: true, messageId: before.messages.at(-1).id }), regen);
    assert.equal(regen.statusCode, 200);
    let saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.affinity, before.affinity);
    assert.equal(saved.messages.length, 3);
    assert.equal(saved.messages.at(-1).variants.length, 2);
    const cont = response();
    await c.sendChatMessage(request(f, { continue: true }), cont);
    saved = await repo.findById(f.session.id, f.user);
    assert.equal(cont.statusCode, 200);
    assert.equal(saved.affinity, before.affinity);
});
test('interrupted stream emits an error and commits no partial turn or appraisal', async () => {
    const f = await fixture(), c = controller(f, { async *chatStream() { yield 'Partial words'; throw Error('connection lost'); }, chat: async () => { throw Error('must not retry partial output'); } }), res = response();
    await c.sendChatMessage(request(f, {}, true), res);
    assert.match(res.events.join(''), /"error"/);
    assert.doesNotMatch(res.events.join(''), /"done":true/);
    const saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.messages.length, 1);
    assert.equal(saved.affinity, 73);
});
test('response prompt carries scene, beliefs, emotional cause, and no scoring request', () => {
    const p = generateCharacterPrompt({ name: 'A reserved teacher', personality: 'Quiet and precise.' }, { appraisalManaged: true, appraisal: base, narrativeContext: { scene: { location: 'rehearsal room' }, memories: [{ kind: 'belief', content: 'The door may be locked' }] }, relationship: { stage: 'Confidant', affinity: 50, trust: 50, strain: 0, mood: 'Calm' } });
    assert.match(p, /rehearsal room/);
    assert.match(p, /Beliefs can be mistaken/);
    assert.match(p, /Close Friend \/ Confidant/);
    assert.doesNotMatch(p, /HIDDEN PSYCHOLOGICAL/);
    assert.doesNotMatch(p, /For ~80%/);
});
test('memory corrections replace only a known sourced memory', () => {
    const old = { kind: 'fact', content: 'User likes coffee', evidence: 'I like coffee', messageId: 'old', createdAt: '2026-01-01' };
    const existing = narrativeContext({ narrativeState: { memories: [old] } }, 'coffee').memories;
    const correction = validateAppraisal({ ...base, evidence: 'I prefer tea now', memories: [{ kind: 'fact', content: 'User now prefers tea', evidence: 'I prefer tea now', replaces: existing[0].key }] }, 'I prefer tea now', existing);
    const s = new ChatSession({ characterId: 'test', narrativeState: { memories: [old] } }), m = s.addMessage({ role: 'user', content: 'I prefer tea now' });
    const state = prepareNarrativeState(s, correction, m);
    assert.deepEqual(state.memories.map(x => x.content), ['I prefer tea now']);
});

test('an appraisal cannot turn an intended exit into generation direction or persisted history', async () => {
    const text = 'Anyway, I need to get going. Talk later.';
    const invented = 'The user leaves after their work shift, as they did last week.';
    const service = new AppraisalService(async () => JSON.stringify({ ...base, evidence: text, reason: invented,
        memories: [{ kind: 'episode', content: invented, evidence: text }],
        scene: { location: 'office', goal: 'User leaves', unresolved: '', evidence: text } }));
    const appraisal = await service.appraise({ character: {}, session: {}, userText: text });
    assert.equal(appraisal.scene, null);
    assert.equal(appraisal.reason, `User said: ${JSON.stringify(text)}`);
    const f = await fixture();
    const c = controller(f, { chat: async (character, message, history, options) => {
        const prompt = generateCharacterPrompt(character, options);
        assert.ok(prompt.includes(text));
        assert.ok(!prompt.includes(invented));
        return 'Talk later. Take care.';
    } }, appraisal);
    const res = response();
    await c.sendChatMessage(request(f, { message: text }), res);
    assert.equal(res.statusCode, 200);
    const saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.narrativeState.emotion.cause, appraisal.reason);
    assert.equal(saved.narrativeState.memories[0].content, text);
    assert.ok(!JSON.stringify(saved.narrativeState).includes(invented));
    const completed = validateAppraisal({ ...base, evidence: 'I left the office.' }, 'I left the office.');
    assert.equal(completed.reason, 'User said: "I left the office."');
});
test('session memories are private and forgotten notes stay forgotten after rewind', async () => {
    const { MemoryController } = await import('../backend/controllers/memory.controller.js');
    const f = await fixture(), c = controller(f, { chat: async () => 'Saved.' }, { ...base, memories: [{ kind: 'promise', content: 'User will bring notes', evidence: base.evidence }] }), turn = response();
    await c.sendChatMessage(request(f), turn);
    const mc = new MemoryController({ getMemories: async () => [], getSessionStorySummary: async () => '' }, {}, repo);
    const listing = response();
    await mc.getMemories({ user: { id: f.user }, query: { characterId: f.char, sessionId: f.session.id } }, listing);
    assert.equal(listing.body.memories.length, 1);
    const outsider = response();
    await mc.getMemories({ user: { id: 'someone_else' }, query: { characterId: f.char, sessionId: f.session.id } }, outsider);
    assert.equal(outsider.body.memories.length, 0);
    const id = listing.body.memories[0].id, denied = response();
    await mc.deleteMemory({ user: { id: 'someone_else' }, params: { id } }, denied);
    assert.equal(denied.statusCode, 404);
    const removed = response();
    await mc.deleteMemory({ user: { id: f.user }, params: { id } }, removed);
    assert.equal(removed.statusCode, 200);
    const s = await repo.findById(f.session.id, f.user);
    await repo.restoreStateAt(s, 2);
    await repo.save(s);
    assert.equal(narrativeContext(await repo.findById(s.id, f.user), 'notes').memories.length, 0);
});
test('rolling summaries trigger on odd histories and reject results from older revisions', async () => {
    const { SemanticMemoryService } = await import('../backend/services/memory.service.js');
    const { memoryRepository } = await import('../backend/repositories/MemoryRepository.js');
    const service = new SemanticMemoryService(memoryRepository, {});
    const f = await fixture(), s = f.session;
    while (s.messages.length < 25)
        s.addMessage({ role: s.messages.length % 2 ? 'user' : 'model', content: 'A relevant rehearsal event.' });
    await repo.save(s);
    let calls = 0;
    const generate = async () => { calls++; return { text: 'They prepared for rehearsal.' }; };
    assert.ok(await service.updateRollingStorySummary(s, { id: f.char, name: 'Fixture' }, null, generate));
    assert.equal(calls, 1);
    assert.equal(await service.updateRollingStorySummary(s, { id: f.char, name: 'Fixture' }, null, generate), null);
    while (s.messages.length < 37)
        s.addMessage({ role: s.messages.length % 2 ? 'user' : 'model', content: 'Another scene event.' });
    await repo.save(s);
    const stale = await service.updateRollingStorySummary(s, { id: f.char, name: 'Fixture' }, null, async () => {
        const newer = await repo.findById(s.id, f.user);
        newer.title = 'Changed during summary';
        await repo.save(newer);
        return { text: 'STALE SUMMARY' };
    });
    assert.equal(stale, null);
    assert.doesNotMatch(await service.getSessionStorySummary(s.id), /STALE/);
    const checkpoint = await db.prepare('SELECT message_count FROM chat_summary_checkpoints WHERE session_id=?').get(s.id);
    assert.equal(checkpoint.message_count, 25);
});
test('successful SSE turn has a persisted completion; tag-only replies cannot commit', async () => {
    const f = await fixture(), c = controller(f, { async *chatStream() { yield 'Complete reply.'; } }), res = response();
    await c.sendChatMessage(request(f, {}, true), res);
    assert.match(res.events.join(''), /"done":true/);
    assert.equal((await repo.findById(f.session.id, f.user)).messages.length, 3);
    const empty = response();
    await controller(f, { chat: async () => '[[REL_STATE: {"intent":"neutral"}]]' }).sendChatMessage(request(f), empty);
    assert.equal(empty.statusCode, 500);
    assert.equal((await repo.findById(f.session.id, f.user)).messages.length, 3);
});
test('Director state validates vocabulary and is saved as a reversible event', async () => {
    const f = await fixture(), c = controller(f, { chat: async () => '' }), bad = response();
    await c.updateSessionRelationship({ user: { id: f.user }, params: { sessionId: f.session.id }, body: { relationshipStage: 'Unknown stage' } }, bad);
    assert.equal(bad.statusCode, 400);
    const ok = response();
    await c.updateSessionRelationship({ user: { id: f.user }, params: { sessionId: f.session.id }, body: { affinity: -45, trust: -40, relationshipStage: 'Hostile / Bitter', relationshipMood: 'Guarded' } }, ok);
    assert.equal(ok.statusCode, 200);
    const saved = await repo.findById(f.session.id, f.user);
    assert.equal(saved.relationshipStage, 'Hostile / Bitter');
    assert.equal(saved.relationshipMood, 'Guarded');
});
test('frontend rejects missing completion and server error events without swallowing callback errors', async () => {
    const { UniverseClient } = await import('../shared/client/universe-client.js');
    const client = new UniverseClient({ getToken: () => null });
    const previous = globalThis.fetch;
    try {
        for (const text of ['data: {"token":"partial"}\n\n', 'data: {"error":"conflict"}\n\n']) {
            globalThis.fetch = async () => new Response(text);
            await assert.rejects(client.sendChatMessageStream({}, () => { }, () => { }));
        }
        globalThis.fetch = async () => new Response('data: {"done":true,"response":"complete"}\n\n');
        let completed = false;
        await client.sendChatMessageStream({}, () => { }, () => { completed = true; });
        assert.equal(completed, true);
        await assert.rejects(client.sendChatMessageStream({}, () => { }, () => { throw Error('callback error'); }), /callback error/);
    }
    finally {
        globalThis.fetch = previous;
    }
});

test('selecting another take retains the same user-action appraisal', async () => {
 let takeSeq = 0;
 const f = await fixture(), c = controller(f,{chat:async()=> `Another complete take ${++takeSeq}.`}), turn = response();
 await c.sendChatMessage(request(f),turn);
 const regen = response();await c.sendChatMessage(request(f,{regenerate:true,messageId:turn.body.aiMessage.id}),regen);
 const before = await repo.findById(f.session.id,f.user), selected = response();
 await c.updateChatMessage({user:{id:f.user},params:{sessionId:before.id,messageId:turn.body.aiMessage.id},body:{selectedVariantIndex:0}},selected);
 assert.equal(selected.statusCode,200);
 const after = await repo.findById(before.id,f.user);
 assert.equal(after.affinity,before.affinity);assert.equal(after.trust,before.trust);
});

test('Slice 1: ChatSession domain helpers and ChatSessionRepository StateMutationOptions', async () => {
  const { RELATIONSHIP_KEYS, snapshot: snapFn, textFingerprint: tfFn, memoryKey, activeMemories } = await import('../backend/models/ChatSession.js');
  assert.deepEqual(RELATIONSHIP_KEYS, ['affinity', 'trust', 'strain', 'relationshipStage', 'relationshipMood']);
  const s = new ChatSession({ userId: 'u_s1', characterId: 'c_s1', affinity: 10, trust: 12, voiceIdOverride: 'v_1', voiceNameOverride: 'Voice 1' });
  assert.deepEqual(s.snapshotState(), snapFn(s));
  assert.equal(tfFn('  Hello   World '), tfFn('hello world'));
  const mem = { kind: 'fact', content: 'Likes tea' };
  assert.equal(activeMemories({ memories: [mem], forgottenMemoryKeys: [memoryKey(mem)] }).length, 0);

  await db.prepare("INSERT INTO users (id,username,password_hash,display_name,created_at,updated_at) VALUES ('u_s1','u_s1','x','U','now','now')").run();
  await db.prepare("INSERT INTO characters (id,name,system_prompt,created_at,updated_at) VALUES ('c_s1','C','P','now','now')").run();
  const greeting = s.addMessage({ role: 'model', content: 'Hi' });
  const uMsg = s.addMessage({ role: 'user', content: 'Hey' });
  const aMsg = s.addMessage({ role: 'model', content: 'Take 1' });
  aMsg.addVariant('Take 2');
  await repo.appendMessages(s, [greeting, uMsg, aMsg], {
    events: [
      { kind: 'initial', position: 0, messageId: greeting.id, before: s.snapshotState() },
      { kind: 'turn', position: 2, messageId: aMsg.id, before: s.snapshotState() }
    ]
  });
  const loaded = await repo.findById(s.id, 'u_s1');
  assert.equal(loaded.voiceIdOverride, 'v_1');
  assert.equal(loaded.voiceNameOverride, 'Voice 1');
  const events = await repo.listStateEvents(s.id);
  assert.equal(events.length, 2);
  assert.equal(events[0].kind, 'initial');
  assert.equal(events[1].kind, 'turn');
  assert.ok(await repo.findStateAtPosition(s.id, 0));

  // Pure swipe with syncVariantText: false must not overwrite variant text
  await repo.updateMessageFields(s.id, aMsg.id, { selectedVariantIndex: 0, content: 'Take 1' }, loaded, { syncVariantText: false });
  const afterSwipe = await repo.findById(s.id, 'u_s1');
  assert.equal(afterSwipe.messages[2].selectedVariantIndex, 0);
  assert.equal(afterSwipe.messages[2].variants[0].text, 'Take 1');
  assert.equal(afterSwipe.messages[2].variants[1].text, 'Take 2');

  // Summary checkpoint helpers
  assert.equal(await repo.getSummaryCheckpoint(s.id), null);
  const committed = await repo.commitSummaryCheckpoint(s.id, 24, afterSwipe.revision, async () => ({ id: 'sum_1' }));
  assert.deepEqual(committed, { id: 'sum_1' });
  const cp = await repo.getSummaryCheckpoint(s.id);
  assert.equal(cp.message_count, 24);
});

test('Slice 2: ChatTurnPipeline fixes pre-LLM rating leak, lost initial event, and swipe restoreStateAt bug', async () => {
  const { ChatTurnPipeline } = await import('../backend/services/chat-turn.pipeline.js');
  const f = await fixture();
  const character = new Character({ id: f.char, name: 'Fixture', personality: 'Reserved, precise actor.' });
  const makePipeline = (aiImpl) => new ChatTurnPipeline({
    sessionsRepo: repo,
    charsRepo: { findById: async () => character, incrementInteractions: async () => {} },
    personasRepo: { findDefault: async () => null, findById: async () => null },
    memoryService: { retrieveRelevantMemories: async () => [], getSessionStorySummary: async () => '', updateRollingStorySummary: async () => null, detectAndStoreFromTurn: async () => {} },
    ai: aiImpl,
    relationshipService: rel,
    appraiser: { appraise: async () => base },
    scheduleBackground: () => {}
  });

  // 1. Implicit new session preserves BOTH initial (pos 0) and turn (pos 2) events
  const pOk = makePipeline({ chat: async (_ch, _msg, _hist, opts) => opts?.isRegenerate ? 'Glad you brought the notes.' : 'Nice to meet you.' });
  const created = await pOk.executeTurn({ userId: f.user, charId: f.char, message: 'I brought the notes' });
  const evs = await repo.listStateEvents(created.sessionId);
  assert.deepEqual(evs.map(e => [e.kind, e.position]), [['initial', 0], ['turn', 2]]);

  // 2. Pre-LLM rating = 4 leak: regenerate to create 2 variants, then fail next turn -> rating must remain 0
  await pOk.executeTurn({ userId: f.user, charId: f.char, sessionId: created.sessionId, regenerate: true, messageId: created.aiMessage.id });
  const pFail = makePipeline({ chat: async () => { throw new Error('LLM outage'); } });
  await assert.rejects(pFail.executeTurn({ userId: f.user, charId: f.char, sessionId: created.sessionId, message: 'Next turn' }));
  const afterFail = await repo.findById(created.sessionId, f.user);
  assert.equal(afterFail.messages.at(-1).rating, 0, 'rating=4 must not leak on failed turn');

  // 3. Pure swipe (selectedVariantIndex) must NOT wipe future events or overwrite variant text
  const swiped = await pOk.updateMessage({ userId: f.user, sessionId: created.sessionId, messageId: created.aiMessage.id, selectedVariantIndex: 0 });
  assert.equal(swiped.message.selectedVariantIndex, 0);
  const afterSwipe = await repo.findById(created.sessionId, f.user);
  assert.equal(afterSwipe.messages.at(-1).variants.length, 2);
  assert.equal(afterSwipe.messages.at(-1).variants[0].text, 'Nice to meet you.');
  assert.equal(afterSwipe.messages.at(-1).variants[1].text, 'Glad you brought the notes.');
  assert.equal((await repo.listStateEvents(created.sessionId)).length, 2);

  // 4. Next successful turn commits auto-agree rating=4 atomically
  await pOk.executeTurn({ userId: f.user, charId: f.char, sessionId: created.sessionId, message: 'Continue scene' });
  const afterSuccess = await repo.findById(created.sessionId, f.user);
  assert.equal(afterSuccess.messages[2].rating, 4);

  // 5. listSessionStateMemories & forgetStateMemory
  const listed = pOk.listSessionStateMemories(afterSuccess);
  assert.equal(listed.length, 0);
});

test('Repository singletons are canonical across direct and index exports, and saveAll is removed', async () => {
  const indexMod = await import('../backend/repositories/index.js');
  const { characterRepository } = await import('../backend/repositories/CharacterRepository.js');
  const { chatSessionRepository } = await import('../backend/repositories/ChatSessionRepository.js');
  const { personaRepository } = await import('../backend/repositories/PersonaRepository.js');
  const { memoryRepository } = await import('../backend/repositories/MemoryRepository.js');
  const { storyRepository } = await import('../backend/repositories/StoryRepository.js');

  assert.equal(indexMod.characterRepository, characterRepository);
  assert.equal(indexMod.chatSessionRepository, chatSessionRepository);
  assert.equal(indexMod.personaRepository, personaRepository);
  assert.equal(indexMod.memoryRepository, memoryRepository);
  assert.equal(indexMod.storyRepository, storyRepository);
  assert.equal('resetRepository' in indexMod, false);

  assert.equal(characterRepository.saveAll, undefined);
  assert.equal(chatSessionRepository.saveAll, undefined);
  assert.equal(personaRepository.saveAll, undefined);
  assert.equal(memoryRepository.saveAll, undefined);
});

test('Consolidated save(), appendMessages(), and appendVariant() upserts and transactional rollback of character_memories deletes', async () => {
  const { memoryRepository } = await import('../backend/repositories/MemoryRepository.js');
  const f = await fixture();

  // appendMessages() persists new messages, variants, and updated session metadata
  const loaded = await repo.findById(f.session.id, f.user);
  loaded.title = 'Updated via appendMessages';
  const uMsg = loaded.addMessage({ role: 'user', content: 'First prompt' });
  const aMsg = loaded.addMessage({ role: 'model', content: 'First answer' });
  await repo.appendMessages(loaded, [uMsg, aMsg], {
    events: [{ kind: 'turn', position: 2, messageId: aMsg.id, before: loaded.snapshotState() }]
  });

  // appendVariant() inserts a new variant and updates message content/selected index
  const afterAppend = await repo.findById(f.session.id, f.user);
  assert.equal(afterAppend.title, 'Updated via appendMessages');
  assert.equal(afterAppend.messages.length, 3);
  const targetMsg = afterAppend.messages[2];
  const newVariant = targetMsg.addVariant('Second take');
  targetMsg.selectVariant(1);
  afterAppend.updatedAt = new Date().toISOString();
  await repo.appendVariant(afterAppend, targetMsg, newVariant);

  const afterVariant = await repo.findById(f.session.id, f.user);
  assert.equal(afterVariant.messages[2].variants.length, 2);
  assert.equal(afterVariant.messages[2].variants[1].text, 'Second take');
  assert.equal(afterVariant.messages[2].content, 'Second take');
  assert.equal(afterVariant.messages[2].selectedVariantIndex, 1);

  // Seed session-scoped character_memories (conversation, story_summary, and manual)
  await memoryRepository.save({
    characterId: f.char,
    sessionId: f.session.id,
    visibility: 'session',
    content: 'Extracted conversation memory',
    source: 'conversation'
  });
  await memoryRepository.upsertStorySummary(f.char, f.session.id, 'Rolling summary text');
  const manualMem = await memoryRepository.save({
    characterId: f.char,
    sessionId: f.session.id,
    visibility: 'session',
    content: 'User pinned manual memory',
    source: 'manual'
  });

  // Rewind save() that fails after delegated character_memories delete must roll back all tables together
  const toRewindFail = await repo.findById(f.session.id, f.user);
  const rewindOpts = await repo.restoreStateAt(toRewindFail, 0);
  toRewindFail.rewindToMessage(toRewindFail.messages[0].id);
  await assert.rejects(
    repo.save(toRewindFail, null, { ...rewindOpts, events: [{ kind: null, position: 0 }] })
  );

  const memsAfterFailedRewind = await db
    .prepare('SELECT source FROM character_memories WHERE session_id = ? ORDER BY source ASC')
    .all(f.session.id);
  assert.deepEqual(memsAfterFailedRewind.map(r => r.source), ['conversation', 'manual', 'story_summary']);
  assert.equal((await repo.findById(f.session.id, f.user)).messages.length, 3);

  // Successful rewind deletes conversation + story_summary memories while preserving manual memory
  const toRewindOk = await repo.findById(f.session.id, f.user);
  const okOpts = await repo.restoreStateAt(toRewindOk, 0);
  toRewindOk.rewindToMessage(toRewindOk.messages[0].id);
  await repo.save(toRewindOk, null, okOpts);

  const memsAfterOkRewind = await db
    .prepare('SELECT id, source FROM character_memories WHERE session_id = ?')
    .all(f.session.id);
  assert.deepEqual(memsAfterOkRewind.map(r => r.id), [manualMem.id]);
});

async function countTxExecutes(fn) {
  const client = db.client;
  const origTransaction = client.transaction.bind(client);
  const executedSql = [];
  client.transaction = async (...args) => {
    const tx = await origTransaction(...args);
    const origExecute = tx.execute.bind(tx);
    tx.execute = async (stmt) => {
      executedSql.push(typeof stmt === 'string' ? stmt : stmt?.sql || '');
      return await origExecute(stmt);
    };
    return tx;
  };
  try {
    await fn();
  } finally {
    client.transaction = origTransaction;
  }
  return executedSql;
}

test('ChatSessionRepository.save batches message and variant upserts with exact semantics and rollback', async () => {
  const f = await fixture();
  const s = await repo.findById(f.session.id, f.user);

  // Build 65 messages (>1 message chunk of 50) and 130 variants (>1 variant chunk of 100),
  // including fallback variant IDs, pinned flags, and metadata.
  s.messages = [];
  for (let i = 0; i < 65; i++) {
    const msg = s.addMessage({
      role: i % 2 === 0 ? 'user' : 'model',
      content: `msg-${i}`,
      isPinned: i % 10 === 0,
      rating: i % 5,
      metadata: { turn: i, tag: `t${i}` }
    });
    // First variant omits id to exercise `${msg.id}_v${varIdx + 1}` fallback
    msg.variants = [
      { id: '', text: `v1-${i}`, createdAt: msg.createdAt },
      { id: `${msg.id}_custom_v2`, text: `v2-${i}`, createdAt: msg.createdAt }
    ];
    msg.selectedVariantIndex = 1;
  }

  await repo.save(s);

  const loaded = await repo.findById(s.id, f.user);
  assert.equal(loaded.messages.length, 65);
  assert.equal(loaded.messages[0].isPinned, true);
  assert.equal(loaded.messages[1].isPinned, false);
  assert.deepEqual(loaded.messages[64].metadata, { turn: 64, tag: `t64` });
  assert.equal(loaded.messages[64].variants.length, 2);
  assert.equal(loaded.messages[64].variants[0].id, `${loaded.messages[64].id}_v1`);
  assert.equal(loaded.messages[64].variants[1].id, `${loaded.messages[64].id}_custom_v2`);
  assert.equal(loaded.messages[64].selectedVariantIndex, 1);

  // Verify ON CONFLICT updates mutable columns while preserving created_at
  const originalCreatedAt = loaded.messages[0].createdAt;
  const originalVarCreatedAt = loaded.messages[0].variants[0].createdAt;
  loaded.messages[0].content = 'updated-msg-0';
  loaded.messages[0].isPinned = false;
  loaded.messages[0].rating = 5;
  loaded.messages[0].metadata = { updated: true };
  loaded.messages[0].createdAt = '1999-01-01T00:00:00.000Z';
  loaded.messages[0].variants[0].text = 'updated-v1-0';
  loaded.messages[0].variants[0].createdAt = '1999-01-01T00:00:00.000Z';
  await repo.save(loaded);

  const updated = await repo.findById(s.id, f.user);
  assert.equal(updated.messages[0].content, 'updated-msg-0');
  assert.equal(updated.messages[0].isPinned, false);
  assert.equal(updated.messages[0].rating, 5);
  assert.deepEqual(updated.messages[0].metadata, { updated: true });
  assert.equal(updated.messages[0].createdAt, originalCreatedAt);
  assert.equal(updated.messages[0].variants[0].text, 'updated-v1-0');
  assert.equal(updated.messages[0].variants[0].createdAt, originalVarCreatedAt);

  // Verify multi-chunk constraint failure rolls back earlier chunks, scores, and revision
  const beforeRollbackRevision = updated.revision;
  updated.affinity = 95;
  updated.messages[0].content = 'must-rollback';
  updated.addMessage({ role: 'invalid', content: 'fails in second chunk' });
  await assert.rejects(repo.save(updated));

  const afterRollback = await repo.findById(s.id, f.user);
  assert.equal(afterRollback.affinity, 73);
  assert.equal(afterRollback.revision, beforeRollbackRevision);
  assert.equal(afterRollback.messages.length, 65);
  assert.equal(afterRollback.messages[0].content, 'updated-msg-0');

  // Verify empty variants and empty messages skip their respective upserts cleanly
  const noVarSession = await repo.findById(s.id, f.user);
  noVarSession.messages = [noVarSession.messages[0]];
  noVarSession.messages[0].variants = [];
  const noVarSql = await countTxExecutes(() => repo.save(noVarSession));
  assert.equal(noVarSql.filter(q => q.includes('INSERT INTO chat_messages')).length, 1);
  assert.equal(noVarSql.filter(q => q.includes('INSERT INTO message_variants')).length, 0);

  const emptySession = await repo.findById(s.id, f.user);
  emptySession.messages = [];
  const emptySql = await countTxExecutes(() => repo.save(emptySession));
  assert.equal(emptySql.filter(q => q.includes('INSERT INTO chat_messages')).length, 0);
  assert.equal(emptySql.filter(q => q.includes('INSERT INTO message_variants')).length, 0);
  assert.equal((await repo.findById(s.id, f.user)).messages.length, 0);
});

test('ChatSessionRepository.save scales upsert SQL calls by chunk count across 10, 50, and 100 surviving messages', async () => {
  const cases = [
    { survivingMessages: 10, expectedMsgUpserts: 1, expectedVarUpserts: 1 },
    { survivingMessages: 50, expectedMsgUpserts: 1, expectedVarUpserts: 1 },
    { survivingMessages: 100, expectedMsgUpserts: 2, expectedVarUpserts: 2 }
  ];

  for (const { survivingMessages, expectedMsgUpserts, expectedVarUpserts } of cases) {
    const f = await fixture();
    const s = await repo.findById(f.session.id, f.user);
    s.messages = [];
    // Create survivingMessages + 2 messages (1.5 variants/message: user=1, model=2), then rewind by 2
    for (let i = 0; i < survivingMessages + 2; i++) {
      const isModel = i % 2 === 1;
      const msg = s.addMessage({ role: isModel ? 'model' : 'user', content: `turn-${i}` });
      if (isModel) msg.addVariant(`alt-${i}`);
    }
    await repo.save(s);

    const loaded = await repo.findById(s.id, f.user);
    const rewindTargetId = loaded.messages[survivingMessages - 1].id;
    assert.equal(loaded.rewindToMessage(rewindTargetId), true);
    const stateOptions = await repo.restoreStateAt(loaded, loaded.messages.length - 1);

    const sqlCalls = await countTxExecutes(() => repo.save(loaded, null, stateOptions));
    const msgUpserts = sqlCalls.filter(q => q.includes('INSERT INTO chat_messages')).length;
    const varUpserts = sqlCalls.filter(q => q.includes('INSERT INTO message_variants')).length;

    assert.equal(msgUpserts, expectedMsgUpserts, `expected ${expectedMsgUpserts} message upserts for ${survivingMessages} messages`);
    assert.equal(varUpserts, expectedVarUpserts, `expected ${expectedVarUpserts} variant upserts for ${survivingMessages} messages`);
    assert.ok(sqlCalls.length <= 20, `expected bounded total SQL calls, got ${sqlCalls.length} for ${survivingMessages} messages`);

    const persisted = await repo.findById(s.id, f.user);
    assert.equal(persisted.messages.length, survivingMessages);
    const totalVariants = persisted.messages.reduce((sum, m) => sum + m.variants.length, 0);
    assert.equal(totalVariants, Math.floor(survivingMessages * 1.5));
  }
});
