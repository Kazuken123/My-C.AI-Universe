import fs from 'node:fs';
import path from 'node:path';
import { DB_DIR } from '../config/index.js';
import { applyLegacyColumnsMigration } from './migrations/20261026-legacy-columns.js';
import { applyMemoryPrivacyMigration } from './migrations/20261027-memory-privacy.js';
import { applyTurnStateMigration } from './migrations/20261028-turn-state.js';
import { applyCharacterVoiceMigration } from './migrations/20261030-character-voice.js';
import { applyResponseLabMigration } from './migrations/20261102-response-lab.js';
import { applyStoryModeMigration } from './migrations/20261127-story-mode.js';
import { applyRuntimeSettingsMigration } from './migrations/20261204-runtime-settings.js';
import { applyOshiNoKoStoryMigration } from './migrations/20261204-oshi-no-ko-story.js';
import { applyStoryMediaAssetsMigration } from './migrations/20261204-story-media-assets.js';
import { applyCharacterExpressionsMigration } from './migrations/20261204-character-expressions.js';
import { applyStoryCastExpressionsMigration } from './migrations/20261206-story-cast-expressions.js';
import { applyResponseLabReviewedBatchesMigration } from './migrations/20261211-response-lab-reviewed-batches.js';
import { applyStoryChronicleMemoryMigration } from './migrations/20261211-story-chronicle-memory.js';
import { applySessionSummaryCheckpointsMigration } from './migrations/20261212-session-summary-checkpoints.js';
import { applyRestoreOshiNoKoStoryMigration } from './migrations/20261218-restore-oshi-no-ko-story.js';
import { applyUserPreferencesMigration } from './migrations/20261220-user-preferences.js';
import { applyStoryChronicleCursorMigration } from './migrations/20261229-story-chronicle-cursor.js';

const DEFAULT_SCHEMA_SQL_PATH = path.join(DB_DIR, 'schema.sql');

export const SCHEMA_MIGRATIONS = [
  { name: '20261026-legacy-columns', apply: applyLegacyColumnsMigration, selfTracked: true },
  { name: '20261027-memory-privacy', apply: applyMemoryPrivacyMigration, selfTracked: true },
  { name: '20261028-turn-state', apply: applyTurnStateMigration },
  { name: '20261030-character-voice', apply: applyCharacterVoiceMigration },
  { name: '20261102-response-lab', apply: applyResponseLabMigration },
  { name: '20261127-story-mode', apply: applyStoryModeMigration, selfTracked: true },
  { name: '20261204-runtime-settings', apply: applyRuntimeSettingsMigration },
  { name: '20261204-oshi-no-ko-story', apply: applyOshiNoKoStoryMigration, content: true, selfTracked: true },
  { name: '20261204-story-media-assets', apply: applyStoryMediaAssetsMigration, content: true, selfTracked: true },
  { name: '20261204-character-expressions', apply: applyCharacterExpressionsMigration },
  { name: '20261206-story-cast-expressions', apply: applyStoryCastExpressionsMigration, content: true, selfTracked: true },
  { name: '20261211-response-lab-reviewed-batches', apply: applyResponseLabReviewedBatchesMigration },
  { name: '20261211-story-chronicle-memory', apply: applyStoryChronicleMemoryMigration },
  { name: '20261212-session-summary-checkpoints', apply: applySessionSummaryCheckpointsMigration },
  { name: '20261218-restore-oshi-no-ko-story', apply: applyRestoreOshiNoKoStoryMigration, content: true, selfTracked: true },
  { name: '20261220-user-preferences', apply: applyUserPreferencesMigration },
  { name: '20261229-story-chronicle-cursor', apply: applyStoryChronicleCursorMigration }
];

export const SCHEMA_MIGRATION_VERSIONS = Object.freeze(SCHEMA_MIGRATIONS.map((m) => m.name));

/**
 * Unified, fail-fast database schema & migration runner.
 * Preserves existing `schema_migrations` version identifiers on live SQLite and Turso databases.
 */
export async function runSchemaMigrations(
  raw,
  {
    schemaSqlPath = DEFAULT_SCHEMA_SQL_PATH,
    migrations = SCHEMA_MIGRATIONS,
    skipContentMigrations = false
  } = {}
) {
  if (!raw) return;

  try {
    await raw.execute('PRAGMA foreign_keys = ON;');
  } catch {
    // Remote libSQL engines may manage foreign_keys globally or reject pragma statements.
  }

  if (schemaSqlPath && fs.existsSync(schemaSqlPath)) {
    const schemaSql = fs.readFileSync(schemaSqlPath, 'utf8');
    await raw.executeMultiple(schemaSql);
  }

  await raw.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const appliedRes = await raw.execute('SELECT name FROM schema_migrations');
  const applied = new Set((appliedRes.rows || []).map((row) => row.name));

  for (const migration of migrations) {
    if (skipContentMigrations && migration.content) continue;
    if (!migration.selfTracked && applied.has(migration.name)) continue;

    await migration.apply(raw);

    if (!migration.selfTracked) {
      await raw.execute({
        sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
        args: [migration.name, new Date().toISOString()]
      });
    }
  }
}

export async function runContentMigrations(raw) {
  for (const migration of SCHEMA_MIGRATIONS) {
    if (migration.content) {
      await migration.apply(raw);
    }
  }
}
