export const VERSION = '20261026-legacy-columns';

async function ensureColumns(tx, tableName, columns) {
  const colsRes = await tx.execute(`PRAGMA table_info(${tableName})`);
  const rows = colsRes.rows || [];
  if (rows.length === 0) return;
  const existing = new Set(rows.map((r) => r.name));
  for (const [colName, ddl] of columns) {
    if (!existing.has(colName)) {
      await tx.execute(`ALTER TABLE ${tableName} ADD COLUMN ${ddl}`);
    }
  }
}

/**
 * Ensures pre-versioned legacy columns (`users.role`, `characters` ownership/relationship defaults,
 * `chat_sessions` relationship metrics) and high-capacity lookup indexes exist.
 * LibSQL/Turso safe (zero `PRAGMA legacy_alter_table`).
 */
export async function applyLegacyColumnsMigration(raw) {
  const tx = await raw.transaction('write');
  try {
    await ensureColumns(tx, 'users', [
      ['role', "role TEXT NOT NULL DEFAULT 'user'"]
    ]);

    await ensureColumns(tx, 'characters', [
      ['owner_user_id', 'owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL'],
      ['initial_affinity', 'initial_affinity INTEGER NOT NULL DEFAULT 0'],
      ['initial_relationship_stage', "initial_relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral'"],
      ['relationship_dynamic', "relationship_dynamic TEXT NOT NULL DEFAULT ''"]
    ]);

    await ensureColumns(tx, 'chat_sessions', [
      ['affinity', 'affinity INTEGER NOT NULL DEFAULT 0'],
      ['trust', 'trust INTEGER NOT NULL DEFAULT 0'],
      ['strain', 'strain INTEGER NOT NULL DEFAULT 0'],
      ['relationship_stage', "relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral'"],
      ['relationship_mood', "relationship_mood TEXT NOT NULL DEFAULT 'Calm'"]
    ]);

    await tx.execute('CREATE INDEX IF NOT EXISTS idx_characters_interactions ON characters(interactions DESC)');
    await tx.execute('CREATE INDEX IF NOT EXISTS idx_characters_likes ON characters(likes DESC)');
    await tx.execute('CREATE INDEX IF NOT EXISTS idx_characters_created_at ON characters(created_at DESC)');
    await tx.execute('CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(name COLLATE NOCASE)');
    await tx.execute('CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC)');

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
