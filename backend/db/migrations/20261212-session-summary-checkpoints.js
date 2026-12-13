/**
 * Session Summary Checkpoints Migration (2026-12-12)
 * Adds mode-agnostic `summarized_count`, `summary_text`, and `updated_at` columns
 * to `chat_summary_checkpoints` so both Chat Mode and Story Mode sessions can
 * persist incremental rolling summaries without relying on `character_memories`.
 */
export async function applySessionSummaryCheckpointsMigration(raw) {
  if (!raw) return;

  const tx = await raw.transaction('write');
  try {
    await tx.execute(`
      CREATE TABLE IF NOT EXISTS chat_summary_checkpoints (
        session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
        message_count INTEGER NOT NULL,
        summarized_count INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL,
        summary_text TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      )
    `);

    const colsRes = await tx.execute('PRAGMA table_info(chat_summary_checkpoints)');
    const cols = new Set((colsRes.rows || []).map(r => r.name));

    if (!cols.has('summarized_count')) {
      await tx.execute('ALTER TABLE chat_summary_checkpoints ADD COLUMN summarized_count INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('summary_text')) {
      await tx.execute("ALTER TABLE chat_summary_checkpoints ADD COLUMN summary_text TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.has('updated_at')) {
      await tx.execute("ALTER TABLE chat_summary_checkpoints ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
