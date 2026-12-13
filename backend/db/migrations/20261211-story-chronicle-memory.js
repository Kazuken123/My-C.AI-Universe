const VERSION = '20261211-story-chronicle-memory';

/**
 * Expands `story_memories.kind` CHECK constraint to include `'chronicle'`
 * for rolling Story Mode chronicle summaries.
 * Turso/libSQL safe (zero `PRAGMA legacy_alter_table`).
 */
export async function applyStoryChronicleMemoryMigration(raw) {
  const tableRes = await raw.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'story_memories'"
  );
  const createSql = String(tableRes.rows?.[0]?.sql || '');
  if (!createSql) return;

  if (/chronicle/i.test(createSql)) {
    return;
  }

  const tx = await raw.transaction('write');
  try {
    await tx.execute(`
      CREATE TABLE story_memories_new (
        id TEXT PRIMARY KEY,
        story_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'fact', 'npc_update', 'divergence', 'chronicle')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
      )
    `);

    await tx.execute(`
      INSERT INTO story_memories_new (id, story_id, session_id, kind, content, created_at)
      SELECT id, story_id, session_id, kind, content, created_at FROM story_memories
    `);

    await tx.execute('DROP TRIGGER IF EXISTS story_memories_delete_session');
    await tx.execute('DROP TABLE story_memories');
    await tx.execute('ALTER TABLE story_memories_new RENAME TO story_memories');
    await tx.execute('CREATE INDEX IF NOT EXISTS idx_story_memories_session ON story_memories(session_id, created_at DESC)');
    await tx.execute(`
      CREATE TRIGGER IF NOT EXISTS story_memories_delete_session
        BEFORE DELETE ON chat_sessions BEGIN
          DELETE FROM story_memories WHERE session_id = OLD.id;
        END
    `);

    await tx.execute({
      sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
      args: [VERSION, new Date().toISOString()]
    });

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
