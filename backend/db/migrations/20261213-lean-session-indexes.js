/**
 * Lean Session Query Composite Indexes Migration (Idempotent, SQLite & Turso libSQL compatible).
 * Adds composite indexes to eliminate temporary B-trees in ChatSessionRepository.findAllLean.
 */
export async function applyLeanSessionIndexesMigration(rawClient) {
  if (!rawClient) return;

  await rawClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_character_updated
    ON chat_sessions(user_id, character_id, updated_at DESC)
  `);

  await rawClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session_latest
    ON chat_messages(session_id, position DESC, created_at DESC)
  `);
}
