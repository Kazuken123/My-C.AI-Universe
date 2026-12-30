export async function applyStoryChronicleCursorMigration(raw) {
  await raw.execute(`
    CREATE TABLE IF NOT EXISTS story_chronicle_checkpoints (
      session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
      summarized_count INTEGER NOT NULL DEFAULT 0,
      last_message_id TEXT,
      revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}
