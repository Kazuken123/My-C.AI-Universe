import fs from 'node:fs';
import path from 'node:path';
import { DB_DIR } from '../config/index.js';
import { compileCharacterSystemPrompt } from '../core/character-defaults.js';

const DEFAULT_SEED_SQL_PATH = path.join(DB_DIR, 'seed.sql');

/**
 * Seeds initial starter characters when the `characters` table is empty.
 * Kept isolated from `DatabaseConnection` and schema DDL migrations.
 */
export async function seedInitialCharactersIfEmpty(raw, { seedSqlPath = DEFAULT_SEED_SQL_PATH } = {}) {
  if (!raw || !seedSqlPath || !fs.existsSync(seedSqlPath)) {
    return { seeded: 0 };
  }

  const countRes = await raw.execute('SELECT COUNT(*) AS count FROM characters');
  const count = Number(countRes.rows[0]?.count || 0);
  if (count > 0) {
    return { seeded: 0 };
  }

  const seedSql = fs.readFileSync(seedSqlPath, 'utf8');
  await raw.executeMultiple(seedSql);

  const rowsRes = await raw.execute('SELECT * FROM characters');
  for (const row of rowsRes.rows) {
    const compiled = compileCharacterSystemPrompt(row);
    await raw.execute({
      sql: 'UPDATE characters SET system_prompt = ? WHERE id = ?',
      args: [compiled, row.id]
    });
  }

  console.log(`[SQL DB] Initialized schema and seeded ${rowsRes.rows.length} characters into database`);
  return { seeded: rowsRes.rows.length };
}
