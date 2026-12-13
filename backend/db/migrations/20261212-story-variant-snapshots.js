/**
 * Story Variant Snapshots Migration (2026-12-12)
 * Adds `metadata_json`, `story_state_json`, and `story_memories_json` to `message_variants`
 * so Story Mode regeneration and swiping preserve per-variant world state, speaker metadata,
 * and turn-scoped story memories.
 */
export async function applyStoryVariantSnapshotsMigration(raw) {
  if (!raw) return;

  const tx = await raw.transaction('write');
  try {
    const colsRes = await tx.execute('PRAGMA table_info(message_variants)');
    const cols = new Set((colsRes.rows || []).map(r => r.name));

    if (!cols.has('metadata_json')) {
      await tx.execute("ALTER TABLE message_variants ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
    }
    if (!cols.has('story_state_json')) {
      await tx.execute('ALTER TABLE message_variants ADD COLUMN story_state_json TEXT');
    }
    if (!cols.has('story_memories_json')) {
      await tx.execute("ALTER TABLE message_variants ADD COLUMN story_memories_json TEXT NOT NULL DEFAULT '[]'");
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
