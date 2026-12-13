import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

if (process.env.NODE_ENV !== 'test' || !process.env.SQLITE_PATH || process.env.TURSO_DATABASE_URL?.trim()) throw Error('Use the isolated test runner');
writeFileSync(process.env.SQLITE_PATH, '', { flag: 'wx' });
const { getDatabase, closeDatabase } = await import('../backend/db/database.js');
const { ResponseLabRepository } = await import('../backend/repositories/ResponseLabRepository.js');
const { ResponsePreferencesService } = await import('../backend/services/response-preferences.service.js');
const repo = new ResponseLabRepository(), service = new ResponsePreferencesService(repo);
after(closeDatabase);
const now = '2026-11-02T10:00:00.000Z';
for (const id of ['prefs-owner', 'prefs-other']) {
  await getDatabase().prepare('INSERT INTO users(id,username,password_hash,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(id, id, 'fixture-unused', id, now, now);
}
let sequence = 0;
const context = overrides => ({ userId: 'prefs-owner', characterId: 'kana', personaId: 'persona',
  stage: 'Deep Love / Devoted', mood: 'Warm', message: 'Morning. Tea first?', ...overrides });

async function fixture(options = {}) {
  const id = `preference-${++sequence}`;
  const scope = context(options);
  const candidates = ['a', 'b', 'c', 'failed', 'duplicate'].map((suffix, i) => ({
    id: `${id}-${suffix}`, status: i < 3 ? 'complete' : suffix,
    text: options.text || `${id} response ${suffix}.`, prompt: 'PRIVATE_GENERATION_PROMPT', options: { hidden: true }
  }));
  const feedback = options.feedback === null ? null : {
    accepted: [candidates[0].id, candidates[1].id], rejected: [candidates[2].id], favorite: candidates[1].id,
    noneFit: false, reviewedAt: options.reviewedAt || now, ...options.feedback
  };
  const snapshot = { character: { id: scope.characterId }, persona: scope.personaId ? { id: scope.personaId } : null,
    state: { relationshipStage: scope.stage, relationshipMood: scope.mood }, setup: options.setup || 'A quiet breakfast together.' };
  const lab = await repo.create({ id, title: id, snapshot, createdAt: now }, scope.userId);
  const trial = await repo.createTrial({ id: `${id}-trial`, labId: id, context: snapshot,
    contextHash: options.contextHash || id, message: scope.message,
    prepared: { aiOptions: { relationship: { stage: scope.stage, mood: scope.mood } } },
    batches: [{ id: `${id}-batch`, candidates, feedback }], createdAt: now }, scope.userId);
  return { lab, trial, scope, candidates };
}

test('retrieval requires explicit complete feedback and isolates owner, character and persona', async () => {
  const scope = context({ personaId: 'privacy' });
  const own = await fixture(scope);
  await fixture({ ...scope, userId: 'prefs-other' });
  await fixture({ ...scope, characterId: 'other-character' });
  await fixture({ ...scope, personaId: 'other-persona' });
  await fixture({ ...scope, feedback: null });
  const result = await service.forContext(scope);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].trialId, own.trial.id);
  assert.equal(result.groups[0].accepted[0].id, own.candidates[1].id, 'favorite is the first positive example');
  assert.equal(result.groups[0].accepted[0].favorite, true);
  assert.deepEqual(result.groups[0].rejectedIds, [own.candidates[2].id]);
  assert.ok(!JSON.stringify(result).includes('PRIVATE_GENERATION_PROMPT'));
  assert.ok(!JSON.stringify(result).includes(own.candidates[3].id));
  assert.equal(await service.forContext({ ...scope, userId: null }), null);
});

test('stage normalization and conflict context prevent applying peaceful romance to a rupture', async () => {
  const scope = context({ personaId: 'stage-and-mood' });
  const peaceful = await fixture({ ...scope, stage: 'Admiration / Romance' });
  const hurt = await fixture({ ...scope, mood: 'Hurt / Heartbroken' });
  await fixture({ ...scope, stage: 'Stranger / Neutral' });
  assert.deepEqual((await service.forContext(scope)).groups.map(g => g.trialId), [peaceful.trial.id]);
  assert.deepEqual((await service.forContext({ ...scope, mood: 'Quarreling / Heated' })).groups.map(g => g.trialId), [hurt.trial.id]);
});

test('undo and deletion remove future guidance immediately without changing saved evidence elsewhere', async () => {
  const scope = context({ personaId: 'undo' });
  const first = await fixture(scope);
  assert.ok(await service.forContext(scope));
  await repo.mutate(first.trial.id, scope.userId, first.trial.revision, t => { t.batches[0].feedback = null; });
  assert.equal(await service.forContext(scope), null);
  const second = await fixture(scope);
  assert.ok(await service.forContext(scope));
  await repo.remove(second.lab.id, scope.userId);
  assert.equal(await service.forContext(scope), null);
});

test('newer none-fit keeps prior accepted examples; undo removes only its own batch evidence', async () => {
  const scope = context({ personaId: 'revision' });
  const current = await fixture(scope);
  const initial = await service.forContext(scope);
  const rejectedCandidates = current.candidates.map(c => ({ ...c, id: `${c.id}-new`, text: `${c.text} New alternative.` }));
  const changed = await repo.mutate(current.trial.id, scope.userId, current.trial.revision, t => {
    t.batches.push({ id: 'new-review', candidates: rejectedCandidates, feedback: {
      accepted: [], rejected: rejectedCandidates.slice(0, 3).map(c => c.id), favorite: null,
      noneFit: true, reviewedAt: '2026-11-02T11:00:00.000Z'
    } });
  });
  const revised = await service.forContext(scope);
  assert.equal(revised.groups.length, 1);
  assert.equal(revised.groups[0].batchId, 'new-review');
  assert.equal(revised.groups[0].noneFit, false);
  assert.equal(revised.groups[0].accepted.length, 2);
  assert.equal(revised.groups[0].accepted[0].batchId, current.trial.batches[0].id);
  assert.equal(revised.groups[0].rejected.length, 1);
  assert.equal(revised.groups[0].rejected[0].batchId, 'new-review');
  assert.notEqual(initial.fingerprint, revised.fingerprint);
  await repo.mutate(current.trial.id, scope.userId, changed.revision, t => { t.batches[0].feedback = null; });
  const afterUndo = await service.forContext(scope);
  assert.equal(afterUndo.groups[0].noneFit, true);
  assert.deepEqual(afterUndo.groups[0].accepted, []);
  assert.equal(afterUndo.groups[0].rejected[0].batchId, 'new-review');
});

test('a newer explicit label overrides an older label only for identical complete response text', async () => {
  const scope = context({ personaId: 'same-response' });
  const current = await fixture(scope);
  const newer = current.candidates.map(c => ({ ...c, id: `${c.id}-again` }));
  await repo.mutate(current.trial.id, scope.userId, current.trial.revision, t => {
    t.batches.push({ id: 'repeat-review', candidates: newer, feedback: {
      accepted: [], rejected: newer.slice(0, 3).map(c => c.id), favorite: null,
      noneFit: true, reviewedAt: '2026-11-02T11:00:00.000Z'
    } });
  });
  const result = await service.forContext(scope);
  assert.equal(result.groups[0].noneFit, true);
  assert.deepEqual(result.groups[0].accepted, []);
  assert.ok(result.groups[0].rejectedIds.every(id => id.endsWith('-again')));
});

test('malformed or partial labels cannot manufacture negative preferences', async () => {
  const scope = context({ personaId: 'invalid-feedback' });
  await fixture({ ...scope, feedback: { rejected: [] } });
  await fixture({ ...scope, feedback: { accepted: [], noneFit: false } });
  const duplicateLabels = await fixture(scope);
  await repo.mutate(duplicateLabels.trial.id, scope.userId, duplicateLabels.trial.revision, t => {
    t.batches[0].feedback.rejected = [...t.batches[0].feedback.accepted];
  });
  assert.equal(await service.forContext(scope), null);
});

test('relevant examples outrank unrelated recent reviews and stay within the prompt budget', async () => {
  const scope = context({ personaId: 'bounds', message: 'Morning tea breakfast kiss' });
  const relevant = await fixture({ ...scope, text: 'x'.repeat(9000), setup: 'k'.repeat(6000), reviewedAt: '2026-11-01T10:00:00.000Z' });
  await fixture({ ...scope, message: 'Tell me about the acting rehearsal', reviewedAt: '2026-11-02T10:00:00.000Z' });
  await fixture({ ...scope, message: 'What is the festival schedule?', reviewedAt: '2026-11-02T11:00:00.000Z' });
  const result = await service.forContext(scope);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].trialId, relevant.trial.id);
  assert.ok(result.groups[0].accepted[0].text.length <= 320);
  assert.equal(result.groups[0].accepted[0].truncated, true);
  assert.ok(result.groups[0].rejected[0].text.length <= 240);
  assert.equal(result.groups[0].rejected[0].truncated, true);
  assert.ok(JSON.stringify(result.groups).length <= 2400);
});

test('migration backfills legacy response_lab_trials idempotently and handles nullable/duplicate batch ids', async (t) => {
  const { runSchemaMigrations, SCHEMA_MIGRATIONS } = await import('../backend/db/migration-runner.js');
  const { applyResponseLabReviewedBatchesMigration } = await import('../backend/db/migrations/20261211-response-lab-reviewed-batches.js');

  const dir = mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-rl-backfill-'));
  const client = createClient({ url: `file:${path.join(dir, 'legacy.sqlite')}` });
  t.after(() => {
    try { client.close(); } catch {}
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  });

  const legacyMigrations = SCHEMA_MIGRATIONS.filter(m => m.name !== '20261211-response-lab-reviewed-batches');
  await runSchemaMigrations(client, { migrations: legacyMigrations, skipContentMigrations: true });

  await client.execute({
    sql: 'INSERT INTO users(id,username,password_hash,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)',
    args: ['legacy-user', 'legacy-user', 'fixture-unused', 'Legacy User', now, now]
  });

  const legacySnapshot = {
    character: { id: 'kana' },
    persona: null,
    state: { relationshipStage: 'Deep Love / Devoted', relationshipMood: 'Warm' },
    setup: 's'.repeat(900)
  };
  await client.execute({
    sql: 'INSERT INTO response_labs(id,user_id,title,snapshot_json,created_at) VALUES(?,?,?,?,?)',
    args: ['legacy-lab', 'legacy-user', 'Legacy Lab', JSON.stringify(legacySnapshot), now]
  });

  const legacyPayload = {
    id: 'legacy-trial',
    labId: 'legacy-lab',
    context: legacySnapshot,
    contextHash: 'legacy-ctx',
    message: 'm'.repeat(800),
    createdAt: now,
    batches: [
      {
        id: 'dup-batch',
        candidates: [
          { id: 'c1', status: 'complete', text: 'a'.repeat(1500) },
          { id: 'c2', status: 'failed', text: 'ignored' }
        ],
        feedback: { accepted: ['c1'], rejected: [], favorite: 'c1', noneFit: false, reviewedAt: '2026-11-02T12:00:00.000Z' }
      },
      {
        id: 'dup-batch',
        candidates: [{ id: 'c3', status: 'complete', text: 'second review' }],
        feedback: { accepted: ['c3'], rejected: [], favorite: null, noneFit: false, reviewedAt: null }
      },
      {
        id: 'unreviewed-batch',
        candidates: [{ id: 'c4', status: 'complete', text: 'not reviewed' }],
        feedback: null
      },
      {
        id: 'array-feedback-batch',
        candidates: [{ id: 'c5', status: 'complete', text: 'bad feedback' }],
        feedback: ['not-an-object']
      }
    ]
  };
  await client.execute({
    sql: 'INSERT INTO response_lab_trials(id,lab_id,user_id,payload_json,status,created_at) VALUES(?,?,?,?,?,?)',
    args: ['legacy-trial', 'legacy-lab', 'legacy-user', JSON.stringify(legacyPayload), 'ready', now]
  });

  // Apply migration twice to verify idempotency and exact backfill projection.
  await applyResponseLabReviewedBatchesMigration(client);
  await applyResponseLabReviewedBatchesMigration(client);

  const rows = (await client.execute(
    'SELECT * FROM response_lab_reviewed_batches ORDER BY reviewed_at DESC, trial_created_at DESC, batch_index DESC'
  )).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].trial_id, 'legacy-trial');
  assert.equal(rows[0].batch_index, 0);
  assert.equal(rows[0].batch_id, 'dup-batch');
  assert.equal(rows[0].persona_id, '');
  assert.equal(rows[0].prompt.length, 600);
  assert.equal(rows[0].setup.length, 700);
  assert.equal(rows[0].stage, 'Deep Love / Devoted');
  assert.equal(rows[0].mood, 'Warm');
  const firstCandidates = JSON.parse(rows[0].candidates_json);
  assert.equal(firstCandidates.length, 1);
  assert.equal(firstCandidates[0].id, 'c1');
  assert.equal(firstCandidates[0].text.length, 1200);
  assert.equal(firstCandidates[0].originalLength, 1500);

  assert.equal(rows[1].batch_index, 1);
  assert.equal(rows[1].batch_id, 'dup-batch');
  assert.equal(rows[1].reviewed_at, null);
});

test('projection table stays synced on feedback creation, update, undo, and lab deletion without FK cascade', async () => {
  const db = getDatabase();
  const scope = context({ personaId: 'projection-sync' });
  const created = await fixture({ ...scope, feedback: null });

  const countRows = async () => {
    const row = await db.prepare('SELECT COUNT(*) AS count FROM response_lab_reviewed_batches WHERE trial_id = ?').get(created.trial.id);
    return Number(row.count);
  };

  assert.equal(await countRows(), 0, 'unreviewed trial writes no projection rows');

  // Create feedback
  const added = await repo.mutate(created.trial.id, scope.userId, created.trial.revision, t => {
    t.batches[0].feedback = {
      accepted: [created.candidates[0].id],
      rejected: [created.candidates[1].id, created.candidates[2].id],
      favorite: created.candidates[0].id,
      noneFit: false,
      reviewedAt: '2026-11-02T10:00:00.000Z'
    };
  });
  assert.equal(await countRows(), 1);
  let rows = await repo.reviewedForPreferences({ userId: scope.userId, characterId: scope.characterId, personaId: scope.personaId });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].feedback.favorite, created.candidates[0].id);

  // Update feedback
  const updated = await repo.mutate(created.trial.id, scope.userId, added.revision, t => {
    t.batches[0].feedback = {
      accepted: [created.candidates[1].id],
      rejected: [created.candidates[0].id, created.candidates[2].id],
      favorite: created.candidates[1].id,
      noneFit: false,
      reviewedAt: '2026-11-02T11:30:00.000Z'
    };
  });
  assert.equal(await countRows(), 1);
  rows = await repo.reviewedForPreferences({ userId: scope.userId, characterId: scope.characterId, personaId: scope.personaId });
  assert.equal(rows[0].feedback.favorite, created.candidates[1].id);
  assert.equal(rows[0].feedback.reviewedAt, '2026-11-02T11:30:00.000Z');

  // Undo feedback
  const undone = await repo.mutate(created.trial.id, scope.userId, updated.revision, t => {
    t.batches[0].feedback = null;
  });
  assert.equal(await countRows(), 0);
  assert.deepEqual(
    await repo.reviewedForPreferences({ userId: scope.userId, characterId: scope.characterId, personaId: scope.personaId }),
    []
  );

  // Re-add feedback and delete lab with foreign_keys disabled to verify explicit cleanup
  await repo.mutate(created.trial.id, scope.userId, undone.revision, t => {
    t.batches[0].feedback = {
      accepted: [created.candidates[0].id],
      rejected: [created.candidates[1].id, created.candidates[2].id],
      favorite: created.candidates[0].id,
      noneFit: false,
      reviewedAt: '2026-11-02T12:00:00.000Z'
    };
  });
  assert.equal(await countRows(), 1);

  await db.execute('PRAGMA foreign_keys = OFF');
  try {
    await repo.remove(created.lab.id, scope.userId);
  } finally {
    await db.execute('PRAGMA foreign_keys = ON');
  }
  assert.equal(await countRows(), 0, 'lab deletion removes projection rows even when foreign_keys is OFF');
});

test('reviewedForPreferences uses composite index without table scan or temp B-tree', async () => {
  const db = getDatabase();
  const planRows = await db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT trial_id AS trialId, batch_id AS batchId, context_hash AS contextHash,
      prompt, setup, stage, mood, feedback_json, candidates_json
    FROM response_lab_reviewed_batches
    WHERE user_id = ? AND character_id = ? AND persona_id = ?
    ORDER BY reviewed_at DESC, trial_created_at DESC, batch_index DESC
    LIMIT 60
  `).all('prefs-owner', 'kana', 'persona');

  const details = planRows.map(r => String(r.detail || '')).join('\n');
  assert.match(details, /SEARCH response_lab_reviewed_batches USING INDEX idx_response_lab_reviewed_batches_lookup/i);
  assert.doesNotMatch(details, /\bSCAN\b/i);
  assert.doesNotMatch(details, /TEMP B-TREE/i);
});

test('reviewedForPreferences omitting characterId returns user-scoped rows for Story Mode using the projection index', async () => {
  const scopeA = context({ characterId: 'kana', personaId: 'story-omit-char-a' });
  const scopeB = context({ characterId: 'gojo', personaId: 'story-omit-char-b' });
  const fA = await fixture({ ...scopeA, reviewedAt: '2026-11-03T10:00:00.000Z' });
  const fB = await fixture({ ...scopeB, reviewedAt: '2026-11-03T11:00:00.000Z' });

  const userRows = await repo.reviewedForPreferences({ userId: scopeA.userId });
  const trialIds = new Set(userRows.map(r => r.trialId));
  assert.equal(trialIds.has(fA.trial.id), true);
  assert.equal(trialIds.has(fB.trial.id), true);

  const prefs = await service.forUser({ userId: scopeA.userId, message: 'Morning. Tea first?' });
  assert.ok(prefs && prefs.groups.length === 1);

  const db = getDatabase();
  const planRows = await db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT trial_id AS trialId, batch_id AS batchId, context_hash AS contextHash,
      prompt, setup, stage, mood, feedback_json, candidates_json
    FROM response_lab_reviewed_batches
    WHERE user_id = ?
    ORDER BY reviewed_at DESC, trial_created_at DESC, batch_index DESC
    LIMIT 60
  `).all('prefs-owner');
  const details = planRows.map(r => String(r.detail || '')).join('\n');
  assert.match(details, /SEARCH response_lab_reviewed_batches USING INDEX idx_response_lab_reviewed_batches_lookup/i);
  assert.doesNotMatch(details, /\bSCAN\b/i);
});
