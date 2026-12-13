/**
 * Response Lab Reviewed Batches Projection Migration (2026-12-11)
 * Creates an indexed projection table for reviewed Response Lab batches
 * and backfills existing reviewed batches from response_lab_trials.
 */
export async function applyResponseLabReviewedBatchesMigration(raw) {
  if (!raw) return;

  const tx = await raw.transaction('write');
  try {
    await tx.execute(`
      CREATE TABLE IF NOT EXISTS response_lab_reviewed_batches (
        trial_id TEXT NOT NULL REFERENCES response_lab_trials(id) ON DELETE CASCADE,
        batch_index INTEGER NOT NULL,
        batch_id TEXT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        character_id TEXT NOT NULL,
        persona_id TEXT NOT NULL DEFAULT '',
        context_hash TEXT,
        prompt TEXT,
        setup TEXT,
        stage TEXT,
        mood TEXT,
        feedback_json TEXT NOT NULL,
        candidates_json TEXT NOT NULL,
        reviewed_at TEXT,
        trial_created_at TEXT NOT NULL,
        PRIMARY KEY (trial_id, batch_index)
      )
    `);

    await tx.execute(`
      CREATE INDEX IF NOT EXISTS idx_response_lab_reviewed_batches_lookup
      ON response_lab_reviewed_batches(
        user_id,
        character_id,
        persona_id,
        reviewed_at DESC,
        trial_created_at DESC,
        batch_index DESC
      )
    `);

    await tx.execute(`
      INSERT OR REPLACE INTO response_lab_reviewed_batches (
        trial_id,
        batch_index,
        batch_id,
        user_id,
        character_id,
        persona_id,
        context_hash,
        prompt,
        setup,
        stage,
        mood,
        feedback_json,
        candidates_json,
        reviewed_at,
        trial_created_at
      )
      SELECT
        t.id,
        CAST(b.key AS INTEGER),
        json_extract(b.value, '$.id'),
        t.user_id,
        json_extract(t.payload_json, '$.context.character.id'),
        COALESCE(json_extract(t.payload_json, '$.context.persona.id'), ''),
        json_extract(t.payload_json, '$.contextHash'),
        substr(json_extract(t.payload_json, '$.message'), 1, 600),
        substr(json_extract(t.payload_json, '$.context.setup'), 1, 700),
        COALESCE(
          json_extract(t.payload_json, '$.prepared.aiOptions.relationship.stage'),
          json_extract(t.payload_json, '$.context.state.relationshipStage')
        ),
        COALESCE(
          json_extract(t.payload_json, '$.prepared.aiOptions.relationship.mood'),
          json_extract(t.payload_json, '$.context.state.relationshipMood')
        ),
        json_extract(b.value, '$.feedback'),
        (SELECT json_group_array(json_object(
          'id', json_extract(c.value, '$.id'),
          'text', substr(json_extract(c.value, '$.text'), 1, 1200),
          'originalLength', length(json_extract(c.value, '$.text'))
        ))
          FROM json_each(b.value, '$.candidates') c
          WHERE json_extract(c.value, '$.status') = 'complete'),
        json_extract(b.value, '$.feedback.reviewedAt'),
        t.created_at
      FROM response_lab_trials t
      JOIN response_labs l ON l.id = t.lab_id AND l.user_id = t.user_id
      JOIN json_each(t.payload_json, '$.batches') b
      WHERE json_extract(t.payload_json, '$.context.character.id') IS NOT NULL
        AND json_extract(t.payload_json, '$.context.character.id') != ''
        AND json_type(b.value, '$.feedback') = 'object'
    `);

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
