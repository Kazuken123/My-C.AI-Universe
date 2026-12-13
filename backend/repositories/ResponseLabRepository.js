import { getDatabase, runTransaction } from '../db/database.js';
import { NotFoundError, ConflictError } from '../core/errors.js';

const trialFromRow = row => ({ ...JSON.parse(row.payload_json), status: row.status, revision: Number(row.revision) });

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clipNullable(value, max) {
  return value === null || value === undefined ? null : String(value).slice(0, max);
}

function projectReviewedBatches(trial, userId) {
  const characterId = trial?.context?.character?.id;
  if (!characterId || !Array.isArray(trial?.batches)) return [];

  const personaId = trial.context?.persona?.id ?? '';
  const contextHash = trial.contextHash ?? null;
  const prompt = clipNullable(trial.message, 600);
  const setup = clipNullable(trial.context?.setup, 700);
  const stage = trial.prepared?.aiOptions?.relationship?.stage
    ?? trial.context?.state?.relationshipStage
    ?? null;
  const mood = trial.prepared?.aiOptions?.relationship?.mood
    ?? trial.context?.state?.relationshipMood
    ?? null;
  const trialCreatedAt = trial.createdAt ?? '';

  const rows = [];
  for (let batchIndex = 0; batchIndex < trial.batches.length; batchIndex++) {
    const batch = trial.batches[batchIndex];
    if (!batch || !isPlainObject(batch.feedback)) continue;

    const candidates = (Array.isArray(batch.candidates) ? batch.candidates : [])
      .filter(candidate => candidate && typeof candidate === 'object' && candidate.status === 'complete')
      .map(candidate => ({
        id: candidate.id ?? null,
        text: clipNullable(candidate.text, 1200),
        originalLength: candidate.text === null || candidate.text === undefined ? null : String(candidate.text).length
      }));

    rows.push({
      trialId: trial.id,
      batchIndex,
      batchId: batch.id ?? null,
      userId,
      characterId,
      personaId,
      contextHash,
      prompt,
      setup,
      stage,
      mood,
      feedbackJson: JSON.stringify(batch.feedback),
      candidatesJson: JSON.stringify(candidates),
      reviewedAt: batch.feedback.reviewedAt ?? null,
      trialCreatedAt
    });
  }
  return rows;
}
export class ResponseLabRepository {
  get db() { return getDatabase(); }
  async create(lab, userId) {
    await this.db.prepare('INSERT INTO response_labs(id,user_id,title,snapshot_json,created_at) VALUES(?,?,?,?,?)')
      .run(lab.id, userId, lab.title, JSON.stringify(lab.snapshot), lab.createdAt);
    return lab;
  }
  async list(userId) {
    return this.db.prepare('SELECT id,title,created_at AS createdAt FROM response_labs WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(userId);
  }
  async get(id, userId) {
    const row = await this.db.prepare('SELECT * FROM response_labs WHERE id=? AND user_id=?').get(id, userId);
    if (!row) throw new NotFoundError('Lab not found');
    return { id: row.id, title: row.title, snapshot: JSON.parse(row.snapshot_json), createdAt: row.created_at };
  }
  async expire(userId) {
    // An interrupted worker releases its lease without manufacturing failed responses or feedback.
    await this.db.prepare("UPDATE response_lab_trials SET status='interrupted',revision=revision+1 WHERE user_id=? AND status='generating' AND lease_until<?").run(userId, Date.now());
  }
  async trials(labId, userId) {
    await this.get(labId, userId);
    await this.expire(userId);
    const rows = await this.db.prepare('SELECT * FROM response_lab_trials WHERE lab_id=? AND user_id=? ORDER BY created_at DESC LIMIT 100').all(labId, userId);
    return rows.map(trialFromRow);
  }
  async trial(id, userId, db = this.db) {
    const row = await db.prepare('SELECT * FROM response_lab_trials WHERE id=? AND user_id=?').get(id, userId);
    if (!row) throw new NotFoundError('Trial not found');
    return trialFromRow(row);
  }
  async reviewedForPreferences({ userId, characterId = null, personaId = null } = {}) {
    if (!userId) return [];
    // Project only reviewed writing examples. Full trial payloads contain large prompts,
    // private story inputs and unused candidates that must not become preference evidence.
    const whereClause = characterId
      ? 'WHERE user_id = ? AND character_id = ? AND persona_id = ?'
      : 'WHERE user_id = ?';
    const params = characterId
      ? [userId, characterId, personaId || '']
      : [userId];
    const rows = await this.db.prepare(`
      SELECT trial_id AS trialId, batch_id AS batchId, context_hash AS contextHash,
        prompt, setup, stage, mood, feedback_json, candidates_json
      FROM response_lab_reviewed_batches
      ${whereClause}
      ORDER BY reviewed_at DESC, trial_created_at DESC, batch_index DESC
      LIMIT 60
    `).all(...params);
    return rows.flatMap(({ feedback_json, candidates_json, ...row }) => {
      try { return [{ ...row, feedback: JSON.parse(feedback_json), candidates: JSON.parse(candidates_json) }]; }
      catch { return []; }
    });
  }
  async reviewsForTournament({ userId, contextHash }) {
    if (!userId || !contextHash) return [];
    // Exact frozen-context matches only; an objection in another relationship or
    // scene is not a veto here. Exclude large generation prompts from this read.
    const rows = await this.db.prepare(`
      SELECT t.id AS trialId, json_extract(b.value, '$.id') AS id,
        json_extract(b.value, '$.feedback') AS feedback_json,
        (SELECT json_group_array(json_object(
          'id', json_extract(c.value, '$.id'), 'text', json_extract(c.value, '$.text'),
          'move', json_extract(c.value, '$.move'), 'status', 'complete'))
          FROM json_each(b.value, '$.candidates') c
          WHERE json_extract(c.value, '$.status') = 'complete') AS candidates_json
      FROM response_lab_trials t
      JOIN response_labs l ON l.id = t.lab_id AND l.user_id = t.user_id
      JOIN json_each(t.payload_json, '$.batches') b
      WHERE t.user_id = ? AND l.user_id = ?
        AND json_extract(t.payload_json, '$.contextHash') = ?
        AND json_type(b.value, '$.feedback') = 'object'
      ORDER BY json_extract(b.value, '$.feedback.reviewedAt') DESC, t.created_at DESC, CAST(b.key AS INTEGER) DESC
    `).all(userId, userId, contextHash);
    return rows.flatMap(({ feedback_json, candidates_json, ...row }) => {
      try { return [{ ...row, feedback: JSON.parse(feedback_json), candidates: JSON.parse(candidates_json) }]; }
      catch { return []; }
    });
  }
  async #syncReviewedBatches(db, trial, userId) {
    await db.prepare('DELETE FROM response_lab_reviewed_batches WHERE trial_id = ?').run(trial.id);
    const projected = projectReviewedBatches(trial, userId);
    if (!projected.length) return;
    const insert = db.prepare(`
      INSERT INTO response_lab_reviewed_batches (
        trial_id, batch_index, batch_id, user_id, character_id, persona_id,
        context_hash, prompt, setup, stage, mood, feedback_json, candidates_json,
        reviewed_at, trial_created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of projected) {
      await insert.run(
        row.trialId, row.batchIndex, row.batchId, row.userId, row.characterId, row.personaId,
        row.contextHash, row.prompt, row.setup, row.stage, row.mood, row.feedbackJson,
        row.candidatesJson, row.reviewedAt, row.trialCreatedAt
      );
    }
  }
  async createTrial(trial, userId) {
    await this.get(trial.labId, userId);
    return runTransaction(async db => {
      await db.prepare('INSERT INTO response_lab_trials(id,lab_id,user_id,payload_json,status,created_at) VALUES(?,?,?,?,?,?)')
        .run(trial.id, trial.labId, userId, JSON.stringify(trial), 'ready', trial.createdAt);
      await this.#syncReviewedBatches(db, trial, userId);
      return this.trial(trial.id, userId, db);
    });
  }
  async mutate(id, userId, revision, change) {
    return runTransaction(async db => {
      const trial = await this.trial(id, userId, db);
      if (trial.revision !== revision) throw new ConflictError('This trial changed. Reload before trying again.');
      await change(trial);
      trial.revision++;
      try {
        await db.prepare('UPDATE response_lab_trials SET payload_json=?,status=?,revision=?,lease_until=? WHERE id=? AND user_id=?')
          .run(JSON.stringify(trial), trial.status, trial.revision, trial.status === 'generating' ? Date.now() + 600000 : 0, id, userId);
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) throw new ConflictError('A batch is already generating. Wait for it to finish.');
        throw error;
      }
      await this.#syncReviewedBatches(db, trial, userId);
      return trial;
    });
  }
  async remove(id, userId) {
    await this.get(id, userId);
    await this.expire(userId);
    return runTransaction(async db => {
      const active = await db.prepare("SELECT id FROM response_lab_trials WHERE lab_id=? AND user_id=? AND status='generating'").get(id, userId);
      if (active) throw new ConflictError('Wait for generation to finish before deleting this lab.');
      await db.prepare('DELETE FROM response_lab_reviewed_batches WHERE trial_id IN (SELECT id FROM response_lab_trials WHERE lab_id=? AND user_id=?)').run(id, userId);
      await db.prepare('DELETE FROM response_lab_trials WHERE lab_id=? AND user_id=?').run(id, userId);
      await db.prepare('DELETE FROM response_labs WHERE id=? AND user_id=?').run(id, userId);
    });
  }
}
export const responseLabRepository = new ResponseLabRepository();
