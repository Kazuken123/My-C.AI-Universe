/**
 * Character Expressions Migration (2026-12-04)
 * Adds `expressions_json` to characters for mood-reactive expression portraits.
 */
export async function applyCharacterExpressionsMigration(raw) {
  if (!raw) return;

  const tx = await raw.transaction('write');
  try {
    const charColsRes = await tx.execute('PRAGMA table_info(characters)');
    const charCols = new Set((charColsRes.rows || []).map(r => r.name));

    if (!charCols.has('expressions_json')) {
      await tx.execute("ALTER TABLE characters ADD COLUMN expressions_json TEXT NOT NULL DEFAULT '{}'");
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
