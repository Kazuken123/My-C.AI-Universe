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

  const tx = await raw.transaction('write');
  try {
    const countRes = await tx.execute('SELECT COUNT(*) AS count FROM characters');
    const count = Number(countRes.rows[0]?.count || 0);
    if (count > 0) {
      await tx.rollback().catch(() => {});
      return { seeded: 0 };
    }

    const seedSql = fs.readFileSync(seedSqlPath, 'utf8');
    await tx.executeMultiple(seedSql);

    const rowsRes = await tx.execute('SELECT * FROM characters');
    for (const row of rowsRes.rows) {
      const compiled = compileCharacterSystemPrompt(row);
      await tx.execute({
        sql: 'UPDATE characters SET system_prompt = ? WHERE id = ?',
        args: [compiled, row.id]
      });
    }

    await tx.commit();
    console.log(`[SQL DB] Initialized schema and seeded ${rowsRes.rows.length} characters into database`);
    return { seeded: rowsRes.rows.length };
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}
