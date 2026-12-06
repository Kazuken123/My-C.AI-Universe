const VERSION = '20261127-story-mode';

/**
 * Story Mode Schema Migration (Idempotent, SQLite & Turso libSQL compatible).
 *
 * Adds first-class `stories`, `story_cast`, `story_lorebooks`, and `story_memories` tables,
 * adds `metadata_json` on `chat_messages`, and safely migrates `chat_sessions` so `character_id`
 * becomes nullable while adding `mode`, `story_id`, and `story_config_json` with zero data loss
 * and preserved `memory_privacy_delete_session` trigger + foreign keys.
 */
export async function applyStoryModeMigration(raw) {
  await raw.execute(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  await raw.executeMultiple(`
    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      origin_type TEXT NOT NULL DEFAULT 'original' CHECK (origin_type IN ('wiki', 'original')),
      title TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      cover_image TEXT NOT NULL DEFAULT '',
      wiki_source_url TEXT NOT NULL DEFAULT '',
      genre_tags_json TEXT NOT NULL DEFAULT '["Roleplay"]',
      world_premise TEXT NOT NULL DEFAULT '',
      world_rules TEXT NOT NULL DEFAULT '',
      tone_style TEXT NOT NULL DEFAULT '',
      arcs_json TEXT NOT NULL DEFAULT '[]',
      event_deck_json TEXT NOT NULL DEFAULT '[]',
      canon_overrides_json TEXT NOT NULL DEFAULT '[]',
      starting_hooks_json TEXT NOT NULL DEFAULT '[]',
      visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'draft')),
      creator TEXT NOT NULL DEFAULT '@you',
      owner_user_id TEXT,
      interactions INTEGER NOT NULL DEFAULT 0,
      likes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS story_cast (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL,
      source_character_id TEXT,
      name TEXT NOT NULL,
      role_tier TEXT NOT NULL DEFAULT 'supporting' CHECK (role_tier IN ('lead', 'supporting', 'antagonist', 'minor')),
      avatar TEXT NOT NULL DEFAULT '',
      expressions_json TEXT NOT NULL DEFAULT '{}',
      appearance TEXT NOT NULL DEFAULT '',
      personality TEXT NOT NULL DEFAULT '',
      motivation TEXT NOT NULL DEFAULT '',
      friction_trigger TEXT NOT NULL DEFAULT '',
      speech_style TEXT NOT NULL DEFAULT '',
      canon_arc_intro TEXT NOT NULL DEFAULT '',
      keywords_json TEXT NOT NULL DEFAULT '[]',
      is_playable_canon INTEGER NOT NULL DEFAULT 0,
      wiki_url TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
      FOREIGN KEY (source_character_id) REFERENCES characters(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS story_lorebooks (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'lore' CHECK (category IN ('location', 'faction', 'rule', 'event', 'arc', 'item', 'lore')),
      keywords_json TEXT NOT NULL DEFAULT '[]',
      content TEXT NOT NULL DEFAULT '',
      priority INTEGER NOT NULL DEFAULT 5,
      cooldown_turns INTEGER NOT NULL DEFAULT 2,
      arc_scope TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS story_memories (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'fact', 'npc_update', 'divergence')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS story_likes (
      story_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (story_id, user_id),
      FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stories_origin_vis ON stories(origin_type, visibility, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_stories_owner ON stories(owner_user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_cast_story ON story_cast(story_id, sort_order ASC);
    CREATE INDEX IF NOT EXISTS idx_story_lorebooks_story ON story_lorebooks(story_id, priority DESC);
    CREATE INDEX IF NOT EXISTS idx_story_memories_session ON story_memories(session_id, created_at DESC);
  `);

  // Ensure chat_messages has metadata_json column
  const msgCols = new Set((await raw.execute('PRAGMA table_info(chat_messages)')).rows.map(r => r.name));
  if (!msgCols.has('metadata_json')) {
    await raw.execute("ALTER TABLE chat_messages ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
  }

  // Inspect chat_sessions columns to determine whether guarded table rebuild is needed
  const sessTableInfo = (await raw.execute('PRAGMA table_info(chat_sessions)')).rows || [];
  const colMap = new Map(sessTableInfo.map(r => [r.name, r]));
  const charIdCol = colMap.get('character_id');
  const needsRebuild = !colMap.has('mode') || !colMap.has('story_id') || !colMap.has('story_config_json') || Number(charIdCol?.notnull) === 1;

  if (needsRebuild) {
    const hasRevision = colMap.has('revision');
    const hasNarrativeState = colMap.has('narrative_state');
    const hasVoiceId = colMap.has('voice_id_override');
    const hasVoiceName = colMap.has('voice_name_override');
    const hasMode = colMap.has('mode');
    const hasStoryId = colMap.has('story_id');
    const hasStoryConfig = colMap.has('story_config_json');

    const selectCols = [
      'id',
      'user_id',
      'character_id',
      hasMode ? "COALESCE(mode, 'character')" : "'character'",
      hasStoryId ? 'story_id' : 'NULL',
      hasStoryConfig ? "COALESCE(story_config_json, '{}')" : "'{}'",
      'persona_id',
      'title',
      "COALESCE(provider, 'gemini')",
      'COALESCE(affinity, 0)',
      'COALESCE(trust, 0)',
      'COALESCE(strain, 0)',
      "COALESCE(relationship_stage, 'Stranger / Neutral')",
      "COALESCE(relationship_mood, 'Calm')",
      hasVoiceId ? "COALESCE(voice_id_override, '')" : "''",
      hasVoiceName ? "COALESCE(voice_name_override, '')" : "''",
      hasRevision ? 'COALESCE(revision, 0)' : '0',
      hasNarrativeState ? "COALESCE(narrative_state, '{}')" : "'{}'",
      'created_at',
      'updated_at'
    ].join(', ');

    // Drop and restore triggers inside the atomic rebuild so SQLite/Turso Hrana
    // validates `ALTER TABLE ... RENAME TO chat_sessions` without requiring
    // `PRAGMA legacy_alter_table` (which Turso HTTP rejects with 400).
    const trigRows = (await raw.execute("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL")).rows || [];
    const dropTrigsSql = trigRows
      .map(r => `DROP TRIGGER IF EXISTS "${String(r.name).replace(/"/g, '""')}";`)
      .join('\n      ');
    const restoreExtraTrigsSql = trigRows
      .filter(r => !['memory_privacy_delete_session', 'story_memories_delete_session'].includes(r.name))
      .map(r => `${String(r.sql).trim().replace(/;+\s*$/, '')};`)
      .join('\n      ');

    // Execute as a single multi-statement batch so PRAGMA foreign_keys stays pinned
    // on the same connection and child FK definitions are preserved intact.
    await raw.executeMultiple(`
      PRAGMA foreign_keys = OFF;
      BEGIN IMMEDIATE;

      ${dropTrigsSql}

      CREATE TABLE chat_sessions_v2 (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        character_id TEXT,
        mode TEXT NOT NULL DEFAULT 'character' CHECK (mode IN ('character', 'story')),
        story_id TEXT,
        story_config_json TEXT NOT NULL DEFAULT '{}',
        persona_id TEXT,
        title TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'gemini',
        affinity INTEGER NOT NULL DEFAULT 0,
        trust INTEGER NOT NULL DEFAULT 0,
        strain INTEGER NOT NULL DEFAULT 0,
        relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral',
        relationship_mood TEXT NOT NULL DEFAULT 'Calm',
        voice_id_override TEXT NOT NULL DEFAULT '',
        voice_name_override TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 0,
        narrative_state TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((mode = 'character' AND character_id IS NOT NULL) OR (mode = 'story' AND story_id IS NOT NULL)),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
        FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
        FOREIGN KEY (persona_id) REFERENCES user_personas(id) ON DELETE SET NULL
      );

      INSERT INTO chat_sessions_v2 (
        id, user_id, character_id, mode, story_id, story_config_json,
        persona_id, title, provider,
        affinity, trust, strain, relationship_stage, relationship_mood,
        voice_id_override, voice_name_override,
        revision, narrative_state,
        created_at, updated_at
      )
      SELECT ${selectCols} FROM chat_sessions;

      DROP TABLE chat_sessions;
      ALTER TABLE chat_sessions_v2 RENAME TO chat_sessions;

      CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id ON chat_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_character ON chat_sessions(character_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_story ON chat_sessions(story_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_mode ON chat_sessions(mode, user_id, updated_at DESC);

      CREATE TRIGGER IF NOT EXISTS memory_privacy_delete_session
        BEFORE DELETE ON chat_sessions BEGIN
          DELETE FROM character_memories WHERE session_id = OLD.id;
        END;

      CREATE TRIGGER IF NOT EXISTS story_memories_delete_session
        BEFORE DELETE ON chat_sessions BEGIN
          DELETE FROM story_memories WHERE session_id = OLD.id;
        END;

      ${restoreExtraTrigsSql}

      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  } else {
    await raw.executeMultiple(`
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_story ON chat_sessions(story_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_sessions_mode ON chat_sessions(mode, user_id, updated_at DESC);
      CREATE TRIGGER IF NOT EXISTS story_memories_delete_session
        BEFORE DELETE ON chat_sessions BEGIN
          DELETE FROM story_memories WHERE session_id = OLD.id;
        END;
    `);
  }

  await raw.execute({
    sql: 'INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)',
    args: [VERSION, new Date().toISOString()]
  });
}
