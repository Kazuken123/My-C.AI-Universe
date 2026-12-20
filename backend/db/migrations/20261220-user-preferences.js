/**
 * User Preferences Migration (2026-12-20)
 * Adds `preferences_json` to `users` for account-synced chat, story, and audio defaults.
 */
export async function applyUserPreferencesMigration(raw) {
  if (!raw) return;

  const tx = await raw.transaction('write');
  try {
    const userColsRes = await tx.execute('PRAGMA table_info(users)');
    const userCols = new Set((userColsRes.rows || []).map((r) => r.name));

    if (!userCols.has('preferences_json')) {
      await tx.execute("ALTER TABLE users ADD COLUMN preferences_json TEXT NOT NULL DEFAULT '{}'");
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
