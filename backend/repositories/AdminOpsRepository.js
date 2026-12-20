import { getDatabase } from '../db/database.js';
import { sanitizeText } from '../core/logger.js';
import { runtimeSettingsRepository } from './RuntimeSettingsRepository.js';

// SQL identifiers below come only from this module, never from a request or sqlite_master.
const TABLES = [
  'users', 'user_personas', 'password_resets', 'characters',
  'stories', 'story_cast', 'story_lorebooks', 'story_likes',
  'chat_sessions', 'chat_messages', 'message_variants',
  'character_memories', 'story_memories', 'chat_state_events', 'chat_summary_checkpoints',
  'media_assets', 'response_labs', 'response_lab_trials', 'response_lab_reviewed_batches',
  'runtime_settings', 'schema_migrations'
];

const ACTIVITY_METRICS = [
  ['newUsers', 'users', 'created_at'],
  ['activeSessions', 'chat_sessions', 'updated_at'],
  ['newMessages', 'chat_messages', 'created_at'],
  ['newCharacters', 'characters', 'created_at'],
  ['newStories', 'stories', 'created_at']
];

// Compute both rolling windows in a single pass over each table.
const ACTIVITY_SQL = `
  WITH bounds(dayStart, weekStart, now) AS (VALUES (?, ?, ?))
  ${ACTIVITY_METRICS.map(([metric, table, column]) => `
    SELECT '${metric}' AS metric, COUNT(CASE WHEN ${column} >= dayStart THEN 1 END) AS last24h,
           COUNT(*) AS last7d
    FROM ${table}, bounds WHERE ${column} BETWEEN weekStart AND now
  `).join(' UNION ALL ')}
`;

// Keep this predicate aligned with the memory_privacy_update trigger. Check it again
// at write time in case the session was removed after the administrator loaded the list.
const LIVE_MEMORY_SESSION = `EXISTS (
  SELECT 1 FROM chat_sessions s
  JOIN users u ON u.id = s.user_id
  JOIN characters c ON c.id = s.character_id
  WHERE s.id = character_memories.session_id AND s.character_id = character_memories.character_id
)`;

function boundedLimit(limit, fallback) {
  const n = Number(limit);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 100) : fallback;
}

async function distribution(db, table, column) {
  const rows = await db.prepare(`SELECT ${column} AS label, COUNT(*) AS count
    FROM ${table} GROUP BY ${column} ORDER BY count DESC, label`).all();
  return Object.fromEntries(rows.map(row => [row.label, row.count]));
}

function topActivity(db, mode, weekStart, now) {
  const [table, name] = mode === 'character' ? ['characters', 'name'] : ['stories', 'title'];
  return db.prepare(`
    SELECT entity.id, entity.${name}, COUNT(DISTINCT s.id) AS sessionCount, COUNT(m.id) AS messageCount
    FROM chat_sessions s
    JOIN ${table} entity ON entity.id = s.${mode}_id
    LEFT JOIN chat_messages m ON m.session_id = s.id AND m.created_at BETWEEN ? AND ?
    WHERE s.mode = ? AND s.updated_at BETWEEN ? AND ?
    GROUP BY entity.id, entity.${name}
    ORDER BY messageCount DESC, sessionCount DESC, entity.id LIMIT 5
  `).all(weekStart, now, mode, weekStart, now);
}

function endpointPreview(json) {
  if (!json) return '[redacted]';
  try {
    const { endpointUrl, modelName, quantTier, maxContext, source } = JSON.parse(json);
    const fields = [];
    if (typeof endpointUrl === 'string') {
      const url = new URL(endpointUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') fields.push(sanitizeText(url.hostname));
    }
    if (typeof modelName === 'string' && /^[\w.-]{1,128}$/.test(modelName)) {
      fields.push(sanitizeText(modelName));
    }
    if (typeof quantTier === 'string' && /^\d{1,2}\.\d{1,2}$/.test(quantTier)) fields.push(`${quantTier} bpw`);
    if (Number.isInteger(maxContext) && maxContext >= 1024 && maxContext <= 1048576) {
      fields.push(`${maxContext} tokens`);
    }
    if (source === 'admin' || source === 'webhook') fields.push(source);
    return fields.join(' · ') || '[redacted]';
  } catch {
    return '[redacted]';
  }
}

/** Cross-table administration queries. Never load messages, reset codes, or trial payloads. */
export class AdminOpsRepository {
  get db() { return getDatabase(); }

  async pingDatabase() {
    const started = performance.now();
    try {
      await this.db.prepare('SELECT 1').get();
      return { ok: true, latencyMs: Math.round(performance.now() - started), error: null };
    } catch {
      // Database driver errors may include connection strings.
      return { ok: false, latencyMs: Math.round(performance.now() - started), error: 'Database probe failed' };
    }
  }

  async getAppliedMigrations() {
    return this.db.prepare('SELECT name, applied_at FROM schema_migrations ORDER BY applied_at DESC, name DESC').all();
  }

  async getTableRowCounts() {
    const db = this.db;
    const rows = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const present = new Set(rows.map(row => row.name));
    // One round trip for all counts, including zeros for optional tables on older databases.
    const columns = TABLES.map(table => present.has(table)
      ? `(SELECT COUNT(*) FROM ${table}) AS ${table}`
      : `0 AS ${table}`);
    const counts = await db.prepare(`SELECT ${columns.join(', ')}`).get();
    return { ...counts };
  }

  async getActivitySummary() {
    const db = this.db;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const dayStart = new Date(nowMs - 86_400_000).toISOString();
    const weekStart = new Date(nowMs - 7 * 86_400_000).toISOString();
    const [windows, sessionsByMode, sessionsByProvider, memories, trialsByStatus,
      totals, topCharacters, topStories] = await Promise.all([
      db.prepare(ACTIVITY_SQL).all(dayStart, weekStart, now),
      distribution(db, 'chat_sessions', 'mode'),
      distribution(db, 'chat_sessions', 'provider'),
      distribution(db, 'character_memories', 'visibility'),
      distribution(db, 'response_lab_trials', 'status'),
      db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM story_memories) AS storyMemories,
          (SELECT COUNT(*) FROM media_assets) AS mediaCount,
          (SELECT COALESCE(SUM(size), 0) FROM media_assets) AS totalBytes,
          (SELECT COUNT(*) FROM password_resets) AS resetCount,
          (SELECT COUNT(*) FROM password_resets WHERE used = 0 AND expires_at > ?) AS active,
          (SELECT COUNT(*) FROM response_labs) AS labCount,
          (SELECT COUNT(*) FROM response_lab_trials WHERE status = 'generating' AND lease_until < ?) AS staleGenerating,
          (SELECT COUNT(*) FROM response_lab_reviewed_batches) AS reviewedBatches
      `).get(now, nowMs),
      topActivity(db, 'character', weekStart, now),
      topActivity(db, 'story', weekStart, now)
    ]);
    return {
      last24h: Object.fromEntries(windows.map(row => [row.metric, row.last24h])),
      last7d: Object.fromEntries(windows.map(row => [row.metric, row.last7d])),
      sessionsByMode: { character: 0, story: 0, ...sessionsByMode },
      sessionsByProvider,
      characterMemoriesByVisibility: { global: 0, session: 0, quarantined: 0, ...memories },
      storyMemories: totals.storyMemories,
      media: { count: totals.mediaCount, totalBytes: totals.totalBytes },
      passwordResets: {
        total: totals.resetCount, active: totals.active, usedOrExpired: totals.resetCount - totals.active
      },
      responseLab: {
        count: totals.labCount,
        trialsByStatus: { ready: 0, generating: 0, interrupted: 0, ...trialsByStatus },
        staleGenerating: totals.staleGenerating, reviewedBatches: totals.reviewedBatches
      },
      topCharacters,
      topStories
    };
  }

  async getRecentSessions(limit = 25) {
    return this.db.prepare(`
      WITH recent AS (
        SELECT id, title, mode, provider, user_id, character_id, story_id,
               relationship_stage, relationship_mood, updated_at, created_at
        FROM chat_sessions ORDER BY updated_at DESC, id LIMIT ?
      )
      SELECT s.id, s.title, s.mode, s.provider, u.username, c.name AS characterName, t.title AS storyTitle,
             (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS messageCount,
             s.relationship_stage AS relationshipStage, s.relationship_mood AS relationshipMood,
             s.updated_at AS updatedAt, s.created_at AS createdAt,
             s.character_id AS characterId, s.story_id AS storyId
      FROM recent s
      LEFT JOIN users u ON u.id = s.user_id
      LEFT JOIN characters c ON c.id = s.character_id
      LEFT JOIN stories t ON t.id = s.story_id
      ORDER BY s.updated_at DESC, s.id
    `).all(boundedLimit(limit, 25));
  }

  async getEnrichedUsers() {
    return this.db.prepare(`
      SELECT u.id, u.username, COALESCE(NULLIF(u.email, ''), 'N/A') AS email, u.role,
             u.display_name AS displayName, u.avatar, u.auth_provider AS authProvider,
             u.created_at AS createdAt, u.updated_at AS updatedAt,
             (SELECT COUNT(*) FROM chat_sessions s WHERE s.user_id = u.id) AS sessionCount,
             COALESCE(c.total, 0) AS characterCount,
             (SELECT COUNT(*) FROM stories t WHERE t.owner_user_id = u.id) AS storyCount,
             (SELECT COUNT(*) FROM user_personas p WHERE p.user_id = u.id) AS personaCount
      FROM users u
      LEFT JOIN (
        SELECT owner_user_id, COUNT(*) AS total FROM characters GROUP BY owner_user_id
      ) c ON c.owner_user_id = u.id
      ORDER BY u.created_at DESC, u.id
    `).all();
  }

  async getAdminStories() {
    return this.db.prepare(`
      SELECT t.id, t.title, t.tagline, t.origin_type AS originType, t.visibility, t.creator,
             t.owner_user_id AS ownerUserId, t.interactions, t.likes,
             (SELECT COUNT(*) FROM story_cast c WHERE c.story_id = t.id) AS castCount,
             (SELECT COUNT(*) FROM story_lorebooks l WHERE l.story_id = t.id) AS lorebookCount,
             (SELECT COUNT(*) FROM chat_sessions s WHERE s.story_id = t.id) AS sessionCount,
             t.created_at AS createdAt, t.updated_at AS updatedAt
      FROM stories t ORDER BY t.updated_at DESC, t.id
    `).all();
  }

  async updateStoryVisibility(storyId, visibility) {
    if (!['public', 'draft'].includes(visibility)) return 0;
    const result = await this.db.prepare('UPDATE stories SET visibility = ?, updated_at = ? WHERE id = ?')
      .run(visibility, new Date().toISOString(), storyId);
    return result.changes;
  }

  async deleteStoryById(storyId) {
    // Story children and sessions use ON DELETE CASCADE in both schema.sql and the story migration.
    const result = await this.db.prepare('DELETE FROM stories WHERE id = ?').run(storyId);
    return result.changes;
  }

  async getQuarantinedMemories(limit = 50) {
    const rows = await this.db.prepare(`
      SELECT character_memories.id, c.name AS characterName, session_id AS sessionId, content, source,
             character_memories.created_at AS createdAt, ${LIVE_MEMORY_SESSION} AS canPromoteToSession
      FROM character_memories LEFT JOIN characters c ON c.id = character_memories.character_id
      WHERE visibility = 'quarantined' ORDER BY character_memories.created_at DESC, character_memories.id LIMIT ?
    `).all(boundedLimit(limit, 50));
    return rows.map(row => ({ ...row, canPromoteToSession: Boolean(row.canPromoteToSession) }));
  }

  async updateMemoryVisibility(memoryId, visibility) {
    if (!['session', 'global'].includes(visibility)) return 0;
    const result = await this.db.prepare(`
      UPDATE character_memories
      SET visibility = ?, session_id = CASE WHEN ? = 'global' THEN NULL ELSE session_id END
      WHERE id = ? AND visibility = 'quarantined' AND (? = 'global' OR ${LIVE_MEMORY_SESSION})
    `).run(visibility, visibility, memoryId, visibility);
    return result.changes;
  }

  async deleteMemoryById(memoryId) {
    const result = await this.db.prepare("DELETE FROM character_memories WHERE id = ? AND visibility = 'quarantined'")
      .run(memoryId);
    return result.changes;
  }

  async listRuntimeSettings() {
    const rows = await this.db.prepare(`
      SELECT key, updated_at, CASE WHEN key = 'colab_glm_endpoint' THEN value_json END AS endpoint
      FROM runtime_settings ORDER BY updated_at DESC, key
    `).all();
    return rows.map(({ key, updated_at, endpoint }) => ({ key, updated_at, preview: endpointPreview(endpoint) }));
  }

  async deleteRuntimeSetting(key) {
    // Delegate cache invalidation to the same repository that reads these settings.
    return Number(await runtimeSettingsRepository.delete(key, this.db));
  }

  async purgeExpiredPasswordResets() {
    const result = await this.db.prepare('DELETE FROM password_resets WHERE used = 1 OR expires_at <= ?')
      .run(new Date().toISOString());
    return result.changes;
  }

  async expireStaleResponseLabTrials() {
    const result = await this.db.prepare(`
      UPDATE response_lab_trials SET status = 'interrupted', revision = revision + 1, lease_until = 0
      WHERE status = 'generating' AND lease_until < ?
    `).run(Date.now());
    return result.changes;
  }

  async recalculateCharacterInteractions() {
    // Use sync-real-stats.js's user-message definition without touching likes.
    const result = await this.db.prepare(`
      UPDATE characters SET interactions = (
        SELECT COUNT(m.id)
        FROM chat_sessions s JOIN chat_messages m ON s.id = m.session_id
        WHERE s.character_id = characters.id AND m.role = 'user'
      )
    `).run();
    return result.changes;
  }
}

export const adminOpsRepository = new AdminOpsRepository();
