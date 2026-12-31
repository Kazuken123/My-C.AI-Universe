-- ============================================================================
-- My C.AI Universe — Relational SQL Schema (SQLite / PostgreSQL Compatible)
-- Implements the core + Story Mode ERD:
--   0. users, password_resets, schema_migrations
--   1. user_personas
--   2. characters
--   3. stories, story_cast, story_lorebooks
--   4. chat_sessions (mode = 'character' | 'story')
--   5. chat_messages, message_variants
--   6. character_memories, story_memories
--   7. chat_state_events, chat_summary_checkpoints
--   8. media_assets
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 0. USER Table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '👤',
    role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
    auth_provider TEXT NOT NULL DEFAULT 'local',
    provider_id TEXT,
    preferences_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 0.1 PASSWORD_RESETS Table
CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE,
    code TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_email_code ON password_resets(email, code);

-- 1. USER_PERSONA Table
CREATE TABLE IF NOT EXISTS user_personas (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '🌟',
    description TEXT NOT NULL DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 2. CHARACTER Table
CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT '',
    expressions_json TEXT NOT NULL DEFAULT '{}',
    greeting TEXT NOT NULL DEFAULT '',
    personality TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    abilities TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    speaking_style TEXT NOT NULL DEFAULT '',
    example_dialogues TEXT NOT NULL DEFAULT '',
    initial_memory TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL,
    wiki TEXT NOT NULL DEFAULT '',
    wiki_url TEXT NOT NULL DEFAULT '',
    categories_json TEXT NOT NULL DEFAULT '["Roleplay"]',
    creator TEXT NOT NULL DEFAULT '@you',
    owner_user_id TEXT,
    interactions INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    is_liked INTEGER NOT NULL DEFAULT 0,
    initial_affinity INTEGER NOT NULL DEFAULT 0,
    initial_relationship_stage TEXT NOT NULL DEFAULT 'Stranger / Neutral',
    relationship_dynamic TEXT NOT NULL DEFAULT '',
    voice_provider TEXT NOT NULL DEFAULT 'fish_audio',
    voice_id TEXT NOT NULL DEFAULT '',
    voice_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- 2.5 STORY & WORLD Tables (Before chat_sessions so story_id FK resolves)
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

-- 3. CHAT_SESSION Table
CREATE TABLE IF NOT EXISTS chat_sessions (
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

-- 4. CHAT_MESSAGE Table
CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'model', 'system')),
    content TEXT NOT NULL,
    selected_variant_index INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);

-- 5. MESSAGE_VARIANT Table
CREATE TABLE IF NOT EXISTS message_variants (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    variant_index INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
);

-- 6. CHARACTER_MEMORY & STORY_MEMORY Tables
CREATE TABLE IF NOT EXISTS character_memories (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    session_id TEXT,
    visibility TEXT NOT NULL DEFAULT 'quarantined' CHECK (visibility IN ('global', 'session', 'quarantined')),
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'conversation',
    created_at TEXT NOT NULL,
    FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS story_memories (
    id TEXT PRIMARY KEY,
    story_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'fact', 'npc_update', 'divergence', 'chronicle')),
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

-- 7. TURN STATE & CHECKPOINTS Tables
CREATE TABLE IF NOT EXISTS chat_state_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    message_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL,
    before_state TEXT NOT NULL,
    after_state TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_summary_checkpoints (
    session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
    message_count INTEGER NOT NULL,
    revision INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS story_chronicle_checkpoints (
    session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
    summarized_count INTEGER NOT NULL DEFAULT 0,
    last_message_id TEXT,
    revision INTEGER NOT NULL,
    updated_at TEXT NOT NULL
);

-- 8. MEDIA_ASSET Table (Persistent cloud storage for user uploaded images: webp, png, jpg, gif, svg)
CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    filename TEXT UNIQUE NOT NULL,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- Relational Indexes for Performance
-- Note: idx_chat_sessions_story and idx_chat_sessions_mode are created by 20261127-story-mode.js
-- after inspecting/rebuilding legacy chat_sessions tables so legacy DB startup never fails here.
CREATE INDEX IF NOT EXISTS idx_personas_user_id ON user_personas(user_id);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id ON chat_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated ON chat_sessions(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_character_updated ON chat_sessions(user_id, character_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_characters_interactions ON characters(interactions DESC);
CREATE INDEX IF NOT EXISTS idx_characters_likes ON characters(likes DESC);
CREATE INDEX IF NOT EXISTS idx_characters_created_at ON characters(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_stories_origin_vis ON stories(origin_type, visibility, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_owner ON stories(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_story_cast_story ON story_cast(story_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_story_lorebooks_story ON story_lorebooks(story_id, priority DESC);
CREATE INDEX IF NOT EXISTS idx_story_memories_session ON story_memories(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_character ON chat_sessions(character_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, position ASC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_latest ON chat_messages(session_id, position DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_variants_message ON message_variants(message_id, variant_index ASC);
CREATE INDEX IF NOT EXISTS idx_character_memories_character ON character_memories(character_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_character_memories_session_source ON character_memories(session_id, source);
CREATE INDEX IF NOT EXISTS idx_chat_state_events_session ON chat_state_events(session_id, position);
CREATE INDEX IF NOT EXISTS idx_media_assets_filename ON media_assets(filename);

CREATE TRIGGER IF NOT EXISTS story_memories_delete_session
    BEFORE DELETE ON chat_sessions BEGIN
        DELETE FROM story_memories WHERE session_id = OLD.id;
    END;
