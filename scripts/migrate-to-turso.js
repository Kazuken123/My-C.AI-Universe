#!/usr/bin/env node

/**
 * Migrate Local SQLite to Turso Cloud Database
 * Usage:
 *   TURSO_DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." node scripts/migrate-to-turso.js
 * Or configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env and run:
 *   npm run db:turso:push
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { createClient } from '@libsql/client';
import { fileURLToPath } from 'url';
import { applyMemoryPrivacyMigration } from '../backend/db/migrations/20261027-memory-privacy.js';
import { applyTurnStateMigration } from '../backend/db/migrations/20261028-turn-state.js';
import { applyCharacterVoiceMigration } from '../backend/db/migrations/20261030-character-voice.js';
import { applyResponseLabMigration } from '../backend/db/migrations/20261102-response-lab.js';
import { applyStoryModeMigration } from '../backend/db/migrations/20261127-story-mode.js';
import { applyOshiNoKoStoryMigration } from '../backend/db/migrations/20261204-oshi-no-ko-story.js';
import { applyStoryMediaAssetsMigration } from '../backend/db/migrations/20261204-story-media-assets.js';
import { applyCharacterExpressionsMigration } from '../backend/db/migrations/20261204-character-expressions.js';
import { applyStoryCastExpressionsMigration } from '../backend/db/migrations/20261206-story-cast-expressions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const LOCAL_DB_PATH = path.join(PROJECT_ROOT, 'backend', 'db', 'universe.sqlite');
const SCHEMA_SQL_PATH = path.join(PROJECT_ROOT, 'backend', 'db', 'schema.sql');

export const MIGRATION_TABLES = [
  {
    name: 'users',
    pk: 'id',
    cols: [
      'id', 'username', 'email', 'password_hash', 'display_name', 'avatar',
      'role', 'auth_provider', 'provider_id', 'created_at', 'updated_at'
    ]
  },
  {
    name: 'password_resets',
    pk: 'id',
    cols: ['id', 'email', 'code', 'expires_at', 'used', 'created_at']
  },
  {
    name: 'user_personas',
    pk: 'id',
    cols: ['id', 'user_id', 'name', 'avatar', 'description', 'is_default', 'created_at', 'updated_at']
  },
  {
    name: 'characters',
    pk: 'id',
    cols: [
      'id', 'name', 'tagline', 'avatar', 'expressions_json', 'greeting', 'personality', 'appearance', 'abilities',
      'background', 'speaking_style', 'example_dialogues', 'initial_memory',
      'initial_affinity', 'initial_relationship_stage', 'relationship_dynamic',
      'voice_provider', 'voice_id', 'voice_name',
      'system_prompt', 'wiki', 'wiki_url', 'categories_json', 'creator', 'owner_user_id',
      'interactions', 'likes', 'is_liked', 'created_at', 'updated_at'
    ]
  },
  {
    name: 'stories',
    pk: 'id',
    cols: [
      'id', 'origin_type', 'title', 'tagline', 'cover_image', 'wiki_source_url',
      'genre_tags_json', 'world_premise', 'world_rules', 'tone_style',
      'arcs_json', 'event_deck_json', 'canon_overrides_json', 'starting_hooks_json',
      'visibility', 'creator', 'owner_user_id', 'interactions', 'likes',
      'created_at', 'updated_at'
    ]
  },
  {
    name: 'story_cast',
    pk: 'id',
    cols: [
      'id', 'story_id', 'source_character_id', 'name', 'role_tier', 'avatar',
      'appearance', 'personality', 'motivation', 'friction_trigger', 'speech_style',
      'canon_arc_intro', 'keywords_json', 'is_playable_canon', 'wiki_url', 'sort_order'
    ]
  },
  {
    name: 'story_lorebooks',
    pk: 'id',
    cols: [
      'id', 'story_id', 'title', 'category', 'keywords_json', 'content',
      'priority', 'cooldown_turns', 'arc_scope'
    ]
  },
  {
    name: 'chat_sessions',
    pk: 'id',
    cols: [
      'id', 'user_id', 'character_id', 'mode', 'story_id', 'story_config_json',
      'persona_id', 'title', 'provider',
      'affinity', 'trust', 'strain', 'relationship_stage', 'relationship_mood',
      'voice_id_override', 'voice_name_override',
      'revision', 'narrative_state',
      'created_at', 'updated_at'
    ]
  },
  {
    name: 'chat_messages',
    pk: 'id',
    cols: [
      'id', 'session_id', 'role', 'content', 'selected_variant_index',
      'is_pinned', 'rating', 'position', 'metadata_json', 'created_at'
    ]
  },
  {
    name: 'message_variants',
    pk: 'id',
    cols: ['id', 'message_id', 'variant_index', 'text', 'created_at']
  },
  {
    name: 'character_memories',
    pk: 'id',
    cols: ['id', 'character_id', 'session_id', 'visibility', 'content', 'source', 'created_at']
  },
  {
    name: 'story_memories',
    pk: 'id',
    cols: ['id', 'story_id', 'session_id', 'kind', 'content', 'created_at']
  },
  {
    name: 'chat_state_events',
    pk: 'id',
    cols: ['id', 'session_id', 'message_id', 'position', 'kind', 'before_state', 'after_state', 'created_at']
  },
  {
    name: 'chat_summary_checkpoints',
    pk: 'session_id',
    cols: ['session_id', 'message_count', 'revision']
  },
  {
    name: 'media_assets',
    pk: 'id',
    cols: ['id', 'filename', 'mime_type', 'data_base64', 'size', 'created_at']
  },
  {
    name: 'response_labs',
    pk: 'id',
    cols: ['id', 'user_id', 'title', 'snapshot_json', 'created_at']
  },
  {
    name: 'response_lab_trials',
    pk: 'id',
    cols: ['id', 'lab_id', 'user_id', 'payload_json', 'status', 'revision', 'lease_until', 'created_at']
  },
  {
    name: 'schema_migrations',
    pk: 'name',
    cols: ['name', 'applied_at']
  }
];

export async function syncDatabaseToTurso(localClient, remoteClient, { logger = console } = {}) {
  // 1. Initialize Schema & Idempotent JS Migrations on Remote
  logger.log?.('\n📜 Initializing schema on Turso Cloud...');
  const schemaSql = fs.readFileSync(SCHEMA_SQL_PATH, 'utf8');
  await remoteClient.executeMultiple(schemaSql);
  await applyMemoryPrivacyMigration(remoteClient);
  await applyTurnStateMigration(remoteClient);
  await applyCharacterVoiceMigration(remoteClient);
  await applyResponseLabMigration(remoteClient);
  await applyStoryModeMigration(remoteClient);
  await applyCharacterExpressionsMigration(remoteClient);
  logger.log?.('✅ Schema and migrations initialized successfully.');

  // 2. Sync Tables in Dependency Order
  for (const { name, pk = 'id', cols } of MIGRATION_TABLES) {
    const existsRes = await localClient.execute({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      args: [name]
    });
    if (!existsRes.rows || existsRes.rows.length === 0) {
      logger.log?.(`ℹ️  Table [${name}]: missing in local SQLite, skipping.`);
      continue;
    }

    const localRows = (await localClient.execute(`SELECT * FROM ${name}`)).rows || [];
    if (localRows.length === 0) {
      logger.log?.(`ℹ️  Table [${name}]: 0 rows found in local SQLite, skipping.`);
      continue;
    }

    const localInfo = await localClient.execute(`PRAGMA table_info(${name})`);
    const localColSet = new Set((localInfo.rows || []).map(r => r.name));
    const activeCols = cols.filter(c => localColSet.has(c));
    if (!activeCols.includes(pk)) {
      logger.log?.(`ℹ️  Table [${name}]: primary key '${pk}' missing locally, skipping.`);
      continue;
    }

    logger.log?.(`⏳ Table [${name}]: Migrating ${localRows.length} rows to Turso...`);
    const placeholders = activeCols.map(() => '?').join(', ');
    const updateCols = activeCols.filter(c => c !== pk);
    const conflictClause = updateCols.length > 0
      ? `ON CONFLICT(${pk}) DO UPDATE SET ${updateCols.map(c => `${c} = excluded.${c}`).join(', ')}`
      : `ON CONFLICT(${pk}) DO NOTHING`;
    const upsertSql = `
      INSERT INTO ${name} (${activeCols.join(', ')})
      VALUES (${placeholders})
      ${conflictClause}
    `;

    for (const row of localRows) {
      const args = activeCols.map(c => row[c] === undefined ? null : row[c]);
      await remoteClient.execute({ sql: upsertSql, args });
    }

    const countRes = await remoteClient.execute(`SELECT COUNT(*) AS c FROM ${name}`);
    logger.log?.(`✅ Table [${name}]: ${countRes.rows[0].c} rows confirmed on Turso Cloud.`);
  }

  // Seed after the copy so the import can carry over a previously applied content migration.
  await applyOshiNoKoStoryMigration(remoteClient);
  await applyStoryMediaAssetsMigration(remoteClient);
  await applyStoryCastExpressionsMigration(remoteClient);
}

export async function migrate() {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!tursoUrl) {
    console.error('❌ Error: TURSO_DATABASE_URL environment variable is not defined.');
    console.error('👉 Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to your .env file or export them before running.');
    process.exit(1);
  }

  if (!fs.existsSync(LOCAL_DB_PATH)) {
    console.error(`❌ Local database not found at: ${LOCAL_DB_PATH}`);
    process.exit(1);
  }

  console.log('🚀 Connecting to Local SQLite and Turso Cloud Database...');
  console.log(`📂 Source: ${LOCAL_DB_PATH}`);
  console.log(`🌐 Target: ${tursoUrl}`);

  const localClient = createClient({ url: `file:${path.resolve(LOCAL_DB_PATH)}` });
  const remoteClient = createClient({
    url: tursoUrl,
    authToken: tursoToken || undefined
  });

  try {
    await syncDatabaseToTurso(localClient, remoteClient);
    console.log('\n✨ Migration Complete! Local SQLite has been successfully mirrored to Turso Cloud.');
  } finally {
    localClient.close();
    remoteClient.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  migrate().catch(err => {
    console.error('\n❌ Migration Failed:', err);
    process.exit(1);
  });
}
