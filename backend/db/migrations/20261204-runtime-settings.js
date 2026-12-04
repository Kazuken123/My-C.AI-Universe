/**
 * Runtime Settings Migration (Idempotent, SQLite & Turso libSQL compatible).
 * Stores dynamic runtime configuration such as the active Colab G4 GLM endpoint.
 */
export async function applyRuntimeSettingsMigration(rawClient) {
  await rawClient.execute(`
    CREATE TABLE IF NOT EXISTS runtime_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}
