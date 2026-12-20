import { randomUUID } from 'node:crypto';
import { BaseRepository } from './BaseRepository.js';
import { memoryRepository as defaultMemoryRepository } from './MemoryRepository.js';
import { storyRepository as defaultStoryRepository } from './StoryRepository.js';
import { ChatSession, ChatMessage, snapshot, activeMemories } from '../models/ChatSession.js';
import { ConflictError } from '../core/errors.js';

const UPSERT_CHAT_SESSION_SQL = `
  INSERT INTO chat_sessions (
    id, user_id, character_id, mode, story_id, story_config_json,
    persona_id, title, provider,
    affinity, trust, strain, relationship_stage, relationship_mood,
    voice_id_override, voice_name_override,
    created_at, updated_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    user_id = COALESCE(excluded.user_id, chat_sessions.user_id),
    character_id = excluded.character_id,
    mode = excluded.mode,
    story_id = excluded.story_id,
    story_config_json = excluded.story_config_json,
    persona_id = excluded.persona_id,
    title = excluded.title,
    provider = excluded.provider,
    affinity = excluded.affinity,
    trust = excluded.trust,
    strain = excluded.strain,
    relationship_stage = excluded.relationship_stage,
    relationship_mood = excluded.relationship_mood,
    voice_id_override = excluded.voice_id_override,
    voice_name_override = excluded.voice_name_override,
    updated_at = excluded.updated_at
`;

const UPSERT_CHAT_MESSAGE_PREFIX = `
  INSERT INTO chat_messages (
    id, session_id, role, content, selected_variant_index, is_pinned, rating, position, metadata_json, created_at
  )
`;

const UPSERT_CHAT_MESSAGE_SUFFIX = `
  ON CONFLICT(id) DO UPDATE SET
    role = excluded.role,
    content = excluded.content,
    selected_variant_index = excluded.selected_variant_index,
    is_pinned = excluded.is_pinned,
    rating = excluded.rating,
    position = excluded.position,
    metadata_json = excluded.metadata_json
`;

const UPSERT_MESSAGE_VARIANT_PREFIX = 'INSERT INTO message_variants (id, message_id, variant_index, text, metadata_json, story_state_json, story_memories_json, created_at)';

const UPSERT_MESSAGE_VARIANT_SUFFIX = `
  ON CONFLICT(id) DO UPDATE SET
    variant_index = excluded.variant_index,
    text = excluded.text,
    metadata_json = excluded.metadata_json,
    story_state_json = excluded.story_state_json,
    story_memories_json = excluded.story_memories_json
`;

const UPSERT_MESSAGE_VARIANT_SQL = `
  ${UPSERT_MESSAGE_VARIANT_PREFIX}
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ${UPSERT_MESSAGE_VARIANT_SUFFIX}
`;

const MAX_UPSERT_BIND_PARAMS = 800;

async function runChunkedUpsert(db, { prefix, suffix, columnsPerRow, params }) {
  if (params.length === 0) return;
  const rowsPerChunk = Math.max(1, Math.floor(MAX_UPSERT_BIND_PARAMS / columnsPerRow));
  const paramsPerChunk = rowsPerChunk * columnsPerRow;
  const rowPlaceholder = `(${Array(columnsPerRow).fill('?').join(', ')})`;

  for (let offset = 0; offset < params.length; offset += paramsPerChunk) {
    const chunk = params.slice(offset, offset + paramsPerChunk);
    const rowCount = chunk.length / columnsPerRow;
    const valuesSql = Array(rowCount).fill(rowPlaceholder).join(', ');
    await db.prepare(`${prefix} VALUES ${valuesSql} ${suffix}`).run(chunk);
  }
}

/**
 * ChatSessionRepository Class
 * Manages relational SQL persistence across `chat_sessions`, `chat_messages`, and `message_variants`.
 */
export class ChatSessionRepository extends BaseRepository {
  constructor({ memoryRepository = defaultMemoryRepository, storyRepository = defaultStoryRepository } = {}) {
    super('chat_sessions');
    this.memoryRepository = memoryRepository;
    this.storyRepository = storyRepository;
  }


  async claimRevision(db, session) {
    if (session.revision === null) {
      if (await db.prepare('SELECT id FROM chat_sessions WHERE id = ?').get(session.id)) {
        throw new ConflictError('Session changed; reload before trying again.');
      }
      return;
    }
    const result = await db.prepare('UPDATE chat_sessions SET revision = revision + 1 WHERE id = ? AND revision = ?').run(session.id, session.revision);
    if (result.changes !== 1) {
      throw new ConflictError('Session changed or was deleted; reload before trying again.');
    }
  }

  async writeState(db, session, stateOptions = {}) {
    const opts = stateOptions || {};
    const invalidateEventsFrom = opts.invalidateEventsFrom ?? session.invalidateEventsFrom;
    const invalidateSummary = opts.invalidateSummary ?? session.invalidateSummary;
    const events = Array.isArray(opts.events)
      ? opts.events
      : (session.pendingEvent ? [session.pendingEvent] : []);

    await db.prepare('UPDATE chat_sessions SET narrative_state = ?, affinity = ?, trust = ?, strain = ?, relationship_stage = ?, relationship_mood = ? WHERE id = ?')
      .run(JSON.stringify(session.narrativeState || {}), session.affinity, session.trust, session.strain, session.relationshipStage, session.relationshipMood, session.id);

    if (invalidateEventsFrom !== undefined) {
      let cutoffAt = opts.storyMemoryCutoffAt ?? null;
      const eventMinRow = await db.prepare('SELECT MIN(created_at) AS min_at FROM chat_state_events WHERE session_id = ? AND position >= ?')
        .get(session.id, invalidateEventsFrom);
      const msgMinRow = await db.prepare('SELECT MIN(created_at) AS min_at FROM chat_messages WHERE session_id = ? AND position >= ?')
        .get(session.id, invalidateEventsFrom);
      const candidates = [cutoffAt, eventMinRow?.min_at, msgMinRow?.min_at].filter(Boolean).sort();
      cutoffAt = candidates[0] || null;

      await db.prepare('DELETE FROM chat_state_events WHERE session_id = ? AND position >= ?').run(session.id, invalidateEventsFrom);
      await this.memoryRepository.deleteBySessionAndSources(session.id, ['conversation', 'story_summary'], db);
      await db.prepare('DELETE FROM chat_summary_checkpoints WHERE session_id = ?').run(session.id);

      if (invalidateEventsFrom <= 0) {
        await this.storyRepository.deleteStoryMemoriesBySession(session.id, db);
      } else if (cutoffAt) {
        await this.storyRepository.deleteStoryMemoriesAfter(session.id, cutoffAt, db);
      } else {
        let lastKeptCreatedAt = Array.isArray(session.messages)
          ? session.messages[invalidateEventsFrom - 1]?.createdAt || null
          : null;
        if (!lastKeptCreatedAt) {
          const lastKeptRow = await db.prepare(
            'SELECT created_at FROM chat_messages WHERE session_id = ? AND position <= ? ORDER BY position DESC, created_at DESC LIMIT 1'
          ).get(session.id, invalidateEventsFrom - 1);
          lastKeptCreatedAt = lastKeptRow?.created_at || null;
        }
        if (lastKeptCreatedAt) {
          await this.storyRepository.deleteStoryMemoriesAfter(session.id, lastKeptCreatedAt, db, { exclusive: true });
        }
      }
    } else if (invalidateSummary) {
      await this.memoryRepository.deleteBySessionAndSources(session.id, ['story_summary'], db);
      await db.prepare('DELETE FROM chat_summary_checkpoints WHERE session_id = ?').run(session.id);
    }

    if (opts.autoAgreeMessageId) {
      await db.prepare('UPDATE chat_messages SET rating = 4 WHERE id = ? AND session_id = ? AND (rating IS NULL OR rating = 0)')
        .run(opts.autoAgreeMessageId, session.id);
    }

    for (const event of events) {
      await db.prepare('INSERT INTO chat_state_events (id,session_id,message_id,position,kind,before_state,after_state,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(
          randomUUID(),
          session.id,
          event.messageId ?? null,
          event.position ?? 0,
          event.kind,
          JSON.stringify(event.before ?? snapshot(session)),
          JSON.stringify(event.after ?? snapshot(session)),
          new Date().toISOString()
        );
    }

    if (opts.updateStateEvent) {
      const ev = opts.updateStateEvent;
      const afterJson = JSON.stringify(ev.after ?? snapshot(session));
      let updatedChanges = 0;
      if (ev.messageId) {
        const updateRes = await db.prepare(
          'UPDATE chat_state_events SET after_state = ? WHERE session_id = ? AND message_id = ?'
        ).run(afterJson, session.id, ev.messageId);
        updatedChanges = updateRes?.changes || 0;
      }
      if (updatedChanges === 0) {
        await db.prepare(
          'INSERT INTO chat_state_events (id,session_id,message_id,position,kind,before_state,after_state,created_at) VALUES (?,?,?,?,?,?,?,?)'
        ).run(
          randomUUID(),
          session.id,
          ev.messageId ?? null,
          ev.position ?? 0,
          ev.kind || 'turn',
          JSON.stringify(ev.before ?? snapshot(session)),
          afterJson,
          new Date().toISOString()
        );
      }
    }

    if (opts.replaceTurnStoryMemories) {
      const {
        previousMemories = [],
        nextMemories = [],
        storyId = session.storyId
      } = opts.replaceTurnStoryMemories;
      const validKinds = new Set(['event', 'fact', 'npc_update', 'divergence']);

      for (const mem of (Array.isArray(previousMemories) ? previousMemories : [])) {
        if (!mem || typeof mem !== 'object') continue;
        if (mem.id) {
          await db.prepare('DELETE FROM story_memories WHERE session_id = ? AND id = ?')
            .run(session.id, String(mem.id));
        } else if (mem.content) {
          const kind = validKinds.has(mem.kind) ? mem.kind : 'event';
          await db.prepare('DELETE FROM story_memories WHERE session_id = ? AND kind = ? AND content = ?')
            .run(session.id, kind, String(mem.content).trim());
        }
      }

      for (const mem of (Array.isArray(nextMemories) ? nextMemories : [])) {
        if (!mem || typeof mem !== 'object') continue;
        const content = String(mem.content || '').trim();
        const targetStoryId = mem.storyId || storyId || session.storyId;
        if (!content || !targetStoryId) continue;
        const kind = validKinds.has(mem.kind) ? mem.kind : 'event';
        const memId = mem.id ? String(mem.id) : `smem_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const createdAt = mem.createdAt || new Date().toISOString();
        await db.prepare(`
          INSERT OR REPLACE INTO story_memories (id, story_id, session_id, kind, content, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(memId, targetStoryId, session.id, kind, content, createdAt);
      }
    }
  }

  committed(session) {
    session.revision = session.revision === null ? 0 : session.revision + 1;
    delete session.pendingEvent;
    delete session.invalidateSummary;
    delete session.invalidateEventsFrom;
  }

  async listStateEvents(sessionId) {
    if (!sessionId) return [];
    return await this.db
      .prepare('SELECT * FROM chat_state_events WHERE session_id = ? ORDER BY position ASC, rowid ASC')
      .all(sessionId);
  }

  async findStateAtPosition(sessionId, position) {
    const event = await this.db
      .prepare('SELECT after_state FROM chat_state_events WHERE session_id = ? AND position <= ? ORDER BY position DESC, rowid DESC LIMIT 1')
      .get(sessionId, position);
    if (event) return { source: 'after', state: JSON.parse(event.after_state) };

    const first = await this.db
      .prepare('SELECT before_state FROM chat_state_events WHERE session_id = ? ORDER BY position, rowid LIMIT 1')
      .get(sessionId);
    if (first) return { source: 'before', state: JSON.parse(first.before_state) };

    return {
      source: 'legacy',
      state: { narrativeState: { lastChange: 'Earlier relationship snapshots are unavailable for this legacy chat.' } }
    };
  }

  async getSummaryCheckpoint(sessionId) {
    if (!sessionId) return null;
    return await this.db
      .prepare('SELECT message_count, revision FROM chat_summary_checkpoints WHERE session_id = ?')
      .get(sessionId);
  }

  async commitSummaryCheckpoint(sessionId, messageCount, expectedRevision, upsertFn) {
    if (!sessionId || typeof upsertFn !== 'function') return null;
    return await this.runInTransaction(async (db) => {
      const current = await db.prepare('SELECT revision FROM chat_sessions WHERE id = ?').get(sessionId);
      if (!current || Number(current.revision) !== expectedRevision) return null;
      const result = await upsertFn(db);
      await db.prepare(
        'INSERT INTO chat_summary_checkpoints (session_id, message_count, revision) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET message_count = excluded.message_count, revision = excluded.revision'
      ).run(sessionId, messageCount, expectedRevision);
      return result;
    });
  }

  async findStorySummaryFromNarrativeState(sessionId) {
    if (!sessionId) return '';
    const row = await this.db
      .prepare('SELECT narrative_state FROM chat_sessions WHERE id = ?')
      .get(sessionId);
    if (!row?.narrative_state) return '';
    try {
      const state = JSON.parse(row.narrative_state);
      return String(state?.story?.rollingSummary || state?.storySummary || '').trim();
    } catch {
      return '';
    }
  }

  async saveDirectorPreplan(sessionId, expectedRevision, preplan) {
    if (!sessionId) return false;
    return await this.runInTransaction(async (db) => {
      const row = await db
        .prepare('SELECT revision, narrative_state FROM chat_sessions WHERE id = ?')
        .get(sessionId);
      if (!row) return false;
      if (Number.isInteger(expectedRevision) && Number(row.revision) !== expectedRevision) {
        return false;
      }
      let state;
      try {
        state = row.narrative_state ? JSON.parse(row.narrative_state) : {};
      } catch {
        state = {};
      }
      if (preplan) {
        state.directorPreplan = preplan;
        if (preplan.mode === 'story' && state.story && typeof state.story === 'object') {
          state.story.preplannedBeat = preplan;
        }
      } else {
        delete state.directorPreplan;
        if (state.story && typeof state.story === 'object') {
          delete state.story.preplannedBeat;
        }
      }
      await db
        .prepare('UPDATE chat_sessions SET narrative_state = ? WHERE id = ?')
        .run(JSON.stringify(state), sessionId);
      return true;
    });
  }

  async restoreStateAt(session, position) {
    const forgotten = session.narrativeState?.forgottenMemoryKeys || [];
    const found = await this.findStateAtPosition(session.id, position);
    Object.assign(session, found.state);
    session.narrativeState = session.narrativeState || {};
    delete session.narrativeState.directorPreplan;
    if (session.narrativeState.story && typeof session.narrativeState.story === 'object') {
      delete session.narrativeState.story.preplannedBeat;
    }
    session.narrativeState.forgottenMemoryKeys = [...new Set([...(session.narrativeState.forgottenMemoryKeys || []), ...forgotten])];
    session.narrativeState.memories = activeMemories(session.narrativeState);
    const stateOptions = { invalidateEventsFrom: position + 1 };
    session.invalidateEventsFrom = stateOptions.invalidateEventsFrom;
    return stateOptions;
  }

  /**
   * Assemble a ChatSession model from pre-fetched session, message, and variant rows.
   */
  _assembleSession(sessionRow, msgRows = [], allVariants = []) {
    if (!sessionRow) return null;
    if (!msgRows || msgRows.length === 0) {
      return ChatSession.fromDatabaseRow(sessionRow, []);
    }

    // Group variants by message_id
    const variantsByMsg = new Map();
    for (const v of allVariants) {
      const arr = variantsByMsg.get(v.message_id);
      if (arr) arr.push(v);
      else variantsByMsg.set(v.message_id, [v]);
    }

    const messages = msgRows.map(mRow =>
      ChatMessage.fromDatabaseRow(mRow, variantsByMsg.get(mRow.id) || [])
    );

    return ChatSession.fromDatabaseRow(sessionRow, messages);
  }

  /**
   * Hydrate messages and variants for a given session row.
   * Uses a single batch query for all variants instead of N+1 per-message queries.
   */
  async _hydrateSession(sessionRow, targetDb = null) {
    if (!sessionRow) return null;
    const conn = targetDb || this.db;
    const [msgRows, allVariants] = await Promise.all([
      conn
        .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY position ASC, created_at ASC')
        .all(sessionRow.id),
      conn
        .prepare('SELECT * FROM message_variants WHERE message_id IN (SELECT id FROM chat_messages WHERE session_id = ?) ORDER BY variant_index ASC')
        .all(sessionRow.id)
    ]);

    return this._assembleSession(sessionRow, msgRows, allVariants);
  }

  /**
   * Find the most recently updated chat session for a character and optional userId
   * @param {string} characterId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findLatestForCharacter(characterId, userId = null, targetDb = null) {
    if (!characterId) return null;
    const conn = targetDb || this.db;
    let query = 'SELECT * FROM chat_sessions WHERE character_id = ?';
    const params = [characterId];

    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    } else {
      query += ' AND user_id IS NULL';
    }

    query += ' ORDER BY updated_at DESC LIMIT 1';
    const row = await conn.prepare(query).get(...params);
    if (!row) return null;

    return await this._hydrateSession(row, conn);
  }

  /**
   * Find all chat sessions (optionally filtered by characterId and userId)
   * @param {string|null} characterId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession[]>}
   */
  async findAll(characterId = null, userId = null, targetDb = null) {
    const conn = targetDb || this.db;
    let query = 'SELECT * FROM chat_sessions WHERE 1=1';
    const params = [];

    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    } else {
      query += ' AND user_id IS NULL';
    }

    if (characterId) {
      query += ' AND character_id = ?';
      params.push(characterId);
    }

    query += ' ORDER BY updated_at DESC';
    const rows = await conn.prepare(query).all(...params);

    const hydratedSessions = [];
    for (const row of rows) {
      const s = await this._hydrateSession(row, conn);
      if (s) hydratedSessions.push(s);
    }

    return hydratedSessions;
  }

  /**
   * Find the most recently updated story session for a given storyId and optional userId
   * @param {string} storyId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findLatestForStory(storyId, userId = null, targetDb = null) {
    if (!storyId) return null;
    const conn = targetDb || this.db;
    let query = "SELECT * FROM chat_sessions WHERE mode = 'story' AND story_id = ?";
    const params = [storyId];

    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    } else {
      query += ' AND user_id IS NULL';
    }

    query += ' ORDER BY updated_at DESC LIMIT 1';
    const row = await conn.prepare(query).get(...params);
    if (!row) return null;

    return await this._hydrateSession(row, conn);
  }

  /**
   * Find all story sessions for a given storyId and optional userId
   * @param {string} storyId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession[]>}
   */
  async findAllByStory(storyId, userId = null, targetDb = null) {
    if (!storyId) return [];
    const conn = targetDb || this.db;
    let query = "SELECT * FROM chat_sessions WHERE mode = 'story' AND story_id = ?";
    const params = [storyId];

    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    } else {
      query += ' AND user_id IS NULL';
    }

    query += ' ORDER BY updated_at DESC';
    const rows = await conn.prepare(query).all(...params);
    const hydratedSessions = [];
    for (const row of rows) {
      const s = await this._hydrateSession(row, conn);
      if (s) hydratedSessions.push(s);
    }
    return hydratedSessions;
  }

  /**
   * O(1) Atomic update for session voice override
   * @param {string} sessionId
   * @param {Object} param1
   * @returns {Promise<boolean>}
   */
  async updateVoiceOverride(sessionId, { voiceIdOverride = '', voiceNameOverride = '' } = {}, targetDb = null) {
    if (!sessionId) return false;
    const conn = targetDb || this.db;
    const res = await conn.prepare(`
      UPDATE chat_sessions
      SET voice_id_override = ?,
          voice_name_override = ?,
          updated_at = ?
      WHERE id = ?
    `).run(voiceIdOverride, voiceNameOverride, new Date().toISOString(), sessionId);
    return res.changes > 0;
  }

  /**
   * Lightweight session listing: returns metadata (id, title, counts, last message)
   * without hydrating all messages and variants. Uses 1 SQL query total.
   * @param {string|null} characterId
   * @param {string|null} userId
   * @returns {Promise<Object[]>}
   */
  async findAllLean(characterId = null, userId = null) {
    let query = `
      SELECT
        s.id, s.user_id, s.character_id, s.mode, s.story_id, s.story_config_json, s.persona_id,
        s.title, s.provider, s.affinity, s.trust, s.strain,
        s.relationship_stage, s.relationship_mood,
        s.created_at, s.updated_at,
        st.title AS story_title,
        st.cover_image AS story_cover_image,
        st.origin_type AS story_origin_type,
        COUNT(m.id) AS message_count,
        (
          SELECT cm.content FROM chat_messages cm
          WHERE cm.session_id = s.id
          ORDER BY cm.position DESC, cm.created_at DESC
          LIMIT 1
        ) AS last_message
      FROM chat_sessions s
      LEFT JOIN stories st ON st.id = s.story_id
      LEFT JOIN chat_messages m ON m.session_id = s.id
      WHERE 1=1
    `;
    const params = [];

    if (userId) {
      query += ' AND s.user_id = ?';
      params.push(userId);
    } else {
      query += ' AND s.user_id IS NULL';
    }

    if (characterId) {
      query += ' AND s.character_id = ?';
      params.push(characterId);
    }

    query += ' GROUP BY s.id ORDER BY s.updated_at DESC';
    return await this.db.prepare(query).all(...params);
  }

  /**
   * Find a single chat session header/metadata row by ID scoped to userId (1 SQL query, no message hydration)
   * @param {string} sessionId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findMetaById(sessionId, userId = null, targetDb = null) {
    if (!sessionId || !userId) return null;
    const conn = targetDb || this.db;
    const row = await conn.prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId);
    return row ? ChatSession.fromDatabaseRow(row, []) : null;
  }

  /**
   * Find a single chat session header/metadata row by ID without user ownership scoping (Admin privileged only, 1 SQL query)
   * @param {string} sessionId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findMetaByIdAdmin(sessionId, targetDb = null) {
    if (!sessionId) return null;
    const conn = targetDb || this.db;
    const row = await conn.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(sessionId);
    return row ? ChatSession.fromDatabaseRow(row, []) : null;
  }

  /**
   * Find a single message and its variants within a verified session without hydrating the rest of the transcript
   * @param {string} sessionId
   * @param {string} messageId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatMessage|null>}
   */
  async findMessageById(sessionId, messageId, targetDb = null) {
    if (!sessionId || !messageId) return null;
    const conn = targetDb || this.db;
    const msgRow = await conn
      .prepare('SELECT * FROM chat_messages WHERE id = ? AND session_id = ?')
      .get(messageId, sessionId);
    if (!msgRow) return null;
    const variantRows = await conn
      .prepare('SELECT * FROM message_variants WHERE message_id = ? ORDER BY variant_index ASC')
      .all(msgRow.id);
    return ChatMessage.fromDatabaseRow(msgRow, variantRows);
  }

  /**
   * Find the latest message position and identifier in a session without hydrating messages (1 SQL query)
   * @param {string} sessionId
   * @param {Object} [targetDb]
   * @returns {Promise<{ position: number, messageId: string|null }>}
   */
  async findLastMessagePosition(sessionId, targetDb = null) {
    if (!sessionId) return { position: -1, messageId: null };
    const conn = targetDb || this.db;
    const row = await conn
      .prepare('SELECT id, position FROM chat_messages WHERE session_id = ? ORDER BY position DESC, created_at DESC LIMIT 1')
      .get(sessionId);
    if (!row) return { position: -1, messageId: null };
    return {
      position: Number(row.position ?? 0),
      messageId: row.id || null
    };
  }

  /**
   * Find the latest model message position and identifier in a session without hydrating messages (1 SQL query)
   * @param {string} sessionId
   * @param {Object} [targetDb]
   * @returns {Promise<{ position: number, messageId: string|null }>}
   */
  async findLastModelMessagePosition(sessionId, targetDb = null) {
    if (!sessionId) return { position: -1, messageId: null };
    const conn = targetDb || this.db;
    const row = await conn
      .prepare("SELECT id, position FROM chat_messages WHERE session_id = ? AND role = 'model' ORDER BY position DESC, created_at DESC LIMIT 1")
      .get(sessionId);
    if (!row) return { position: -1, messageId: null };
    return {
      position: Number(row.position ?? 0),
      messageId: row.id || null
    };
  }

  /**
   * Find a single chat session by ID
   * @param {string} sessionId
   * @param {string|null} userId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findById(sessionId, userId = null, targetDb = null) {
    if (!sessionId || !userId) return null;
    const conn = targetDb || this.db;
    const [row, msgRows, allVariants] = await Promise.all([
      conn.prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId),
      conn.prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY position ASC, created_at ASC').all(sessionId),
      conn.prepare('SELECT * FROM message_variants WHERE message_id IN (SELECT id FROM chat_messages WHERE session_id = ?) ORDER BY variant_index ASC').all(sessionId)
    ]);
    if (!row) return null;
    return this._assembleSession(row, msgRows, allVariants);
  }

  /**
   * Find a single chat session by ID without user ownership scoping (Admin privileged only)
   * @param {string} sessionId
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession|null>}
   */
  async findByIdAdmin(sessionId, targetDb = null) {
    if (!sessionId) return null;
    const conn = targetDb || this.db;
    const row = await conn.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(sessionId);
    return await this._hydrateSession(row, conn);
  }

  async _upsertSessionRow(db, session) {
    await db.prepare(UPSERT_CHAT_SESSION_SQL).run(
      session.id,
      session.userId || null,
      session.mode === 'story' ? null : (session.characterId || null),
      session.mode || 'character',
      session.storyId || null,
      JSON.stringify(session.storyConfig || {}),
      session.personaId || null,
      session.title,
      session.provider,
      Number(session.affinity ?? 0),
      Number(session.trust ?? session.affinity ?? 0),
      Number(session.strain ?? 0),
      String(session.relationshipStage || 'Stranger / Neutral'),
      String(session.relationshipMood || 'Calm'),
      String(session.voiceIdOverride || ''),
      String(session.voiceNameOverride || ''),
      session.createdAt,
      session.updatedAt
    );
  }

  async _upsertMessagesWithVariants(db, sessionId, messageEntries) {
    const messageParams = [];
    const variantParams = [];

    for (const { msg, position } of messageEntries) {
      messageParams.push(
        msg.id,
        sessionId,
        msg.role,
        msg.content,
        msg.selectedVariantIndex,
        msg.isPinned ? 1 : 0,
        msg.rating,
        position,
        JSON.stringify(msg.metadata || {}),
        msg.createdAt
      );

      if (Array.isArray(msg.variants)) {
        for (let varIdx = 0; varIdx < msg.variants.length; varIdx++) {
          const v = msg.variants[varIdx];
          variantParams.push(
            v.id || `${msg.id}_v${varIdx + 1}`,
            msg.id,
            varIdx,
            v.text,
            JSON.stringify(v.metadata || {}),
            v.storyState ? JSON.stringify(v.storyState) : null,
            JSON.stringify(Array.isArray(v.storyMemories) ? v.storyMemories : []),
            v.createdAt
          );
        }
      }
    }

    await runChunkedUpsert(db, {
      prefix: UPSERT_CHAT_MESSAGE_PREFIX,
      suffix: UPSERT_CHAT_MESSAGE_SUFFIX,
      columnsPerRow: 10,
      params: messageParams
    });

    await runChunkedUpsert(db, {
      prefix: UPSERT_MESSAGE_VARIANT_PREFIX,
      suffix: UPSERT_MESSAGE_VARIANT_SUFFIX,
      columnsPerRow: 8,
      params: variantParams
    });
  }

  /**
   * Save a single ChatSession and its composed ChatMessages and MessageVariants in an ACID transaction
   * @param {ChatSession|Object} sessionObj
   * @param {Object} [targetDb]
   * @returns {Promise<ChatSession>}
   */
  async save(sessionObj, targetDbOrOptions = null, stateOptions = {}) {
    const isDb = targetDbOrOptions && typeof targetDbOrOptions.prepare === 'function';
    const targetDb = isDb ? targetDbOrOptions : null;
    const resolvedStateOptions = isDb ? stateOptions : (targetDbOrOptions || stateOptions);
    const session = sessionObj instanceof ChatSession ? sessionObj : new ChatSession(sessionObj);
    session.validate();

    const persistInConn = async (db) => {
      await this.claimRevision(db, session);
      await this._upsertSessionRow(db, session);

      let storyMemoryCutoffAt = resolvedStateOptions?.storyMemoryCutoffAt ?? null;
      const invFrom = resolvedStateOptions?.invalidateEventsFrom ?? session.invalidateEventsFrom;
      if (!storyMemoryCutoffAt && invFrom !== undefined) {
        const minRow = await db.prepare(
          'SELECT MIN(created_at) AS min_at FROM chat_messages WHERE session_id = ? AND position >= ?'
        ).get(session.id, invFrom);
        if (minRow?.min_at) storyMemoryCutoffAt = minRow.min_at;
      }

      // Only remove messages that are no longer part of this session (e.g. on rewind)
      const currentMsgIds = session.messages.map(m => m.id);
      if (currentMsgIds.length > 0) {
        const placeholders = currentMsgIds.map(() => '?').join(',');
        await db.prepare(`DELETE FROM chat_messages WHERE session_id = ? AND id NOT IN (${placeholders})`).run(session.id, ...currentMsgIds);
      } else {
        await db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(session.id);
      }

      await this._upsertMessagesWithVariants(
        db,
        session.id,
        session.messages.map((msg, position) => ({ msg, position }))
      );
      await this.writeState(db, session, { ...resolvedStateOptions, storyMemoryCutoffAt });
    };

    if (targetDb) {
      await persistInConn(targetDb);
    } else {
      await this.runInTransaction(async (txDb) => {
        await persistInConn(txDb);
      });
    }

    this.committed(session);
    return session;
  }

  /**
   * O(1) Fast append for newly created messages in an existing or new session
   * Avoids re-iterating and re-upserting the entire message history on every chat turn.
   * @param {ChatSession} session
   * @param {ChatMessage[]} newMessages
   */
  async appendMessages(session, newMessages = [], stateOptions = {}) {
    if (!newMessages || newMessages.length === 0) {
      return await this.save(session, null, stateOptions);
    }
    session.validate();

    await this.runInTransaction(async (db) => {
      await this.claimRevision(db, session);
      await this._upsertSessionRow(db, session);

      const messageEntries = newMessages.map((msg) => {
        const posIdx = session.messages.indexOf(msg);
        return {
          msg,
          position: posIdx !== -1 ? posIdx : Math.max(0, session.messages.length - 1)
        };
      });
      await this._upsertMessagesWithVariants(db, session.id, messageEntries);
      await this.writeState(db, session, stateOptions);
    });

    this.committed(session);
    return session;
  }

  /**
   * O(1) Fast insert for a newly regenerated swipe variant on an existing message
   * @param {ChatSession} session
   * @param {ChatMessage} message
   * @param {MessageVariant} newVariant
   * @param {Object} [stateOptions]
   */
  async appendVariant(session, message, newVariant, stateOptions = {}) {
    await this.runInTransaction(async (db) => {
      await this.claimRevision(db, session);
      await db.prepare(UPSERT_MESSAGE_VARIANT_SQL).run(
        newVariant.id || `${message.id}_v${message.variants.length}`,
        message.id,
        newVariant.variantIndex ?? (message.variants.length - 1),
        newVariant.text,
        JSON.stringify(newVariant.metadata || {}),
        newVariant.storyState ? JSON.stringify(newVariant.storyState) : null,
        JSON.stringify(Array.isArray(newVariant.storyMemories) ? newVariant.storyMemories : []),
        newVariant.createdAt
      );

      await db.prepare(`
        UPDATE chat_messages
        SET content = ?, selected_variant_index = ?, metadata_json = ?
        WHERE id = ? AND session_id = ?
      `).run(
        message.content,
        message.selectedVariantIndex,
        JSON.stringify(message.metadata || {}),
        message.id,
        session.id
      );

      await db.prepare(`
        UPDATE chat_sessions SET updated_at = ? WHERE id = ?
      `).run(session.updatedAt, session.id);
      await this.writeState(db, session, stateOptions);
    });
    this.committed(session);
  }

  /**
   * Fast targeted update for a single message in a session without rewriting the entire session
   * @param {string} sessionId
   * @param {string} messageId
   * @param {Object} fields
   * @param {ChatSession|null} [session]
   * @param {Object} [stateOptions]
   * @returns {Promise<boolean>}
   */
  async updateMessageFields(sessionId, messageId, fields = {}, session = null, stateOptions = {}) {
    const sets = [];
    const params = [];

    if (typeof fields.selectedVariantIndex === 'number') {
      sets.push('selected_variant_index = ?');
      params.push(fields.selectedVariantIndex);
    }
    if (typeof fields.content === 'string') {
      sets.push('content = ?');
      params.push(fields.content);
    }
    if (typeof fields.isPinned === 'boolean') {
      sets.push('is_pinned = ?');
      params.push(fields.isPinned ? 1 : 0);
    }
    if (typeof fields.rating === 'number') {
      sets.push('rating = ?');
      params.push(fields.rating);
    }
    if (fields.metadata && typeof fields.metadata === 'object' && !Array.isArray(fields.metadata)) {
      sets.push('metadata_json = ?');
      params.push(JSON.stringify(fields.metadata));
    }

    if (sets.length === 0) return false;

    const syncVariantText = stateOptions?.syncVariantText !== false;
    params.push(messageId, sessionId);
    await this.runInTransaction(async db => {
      if (session) await this.claimRevision(db, session);
      else await db.prepare('UPDATE chat_sessions SET revision = revision + 1 WHERE id = ?').run(sessionId);
      await db.prepare(`UPDATE chat_messages SET ${sets.join(', ')} WHERE id = ? AND session_id = ?`).run(...params);
      if (typeof fields.content === 'string' && syncVariantText) {
        await db.prepare('UPDATE message_variants SET text = ? WHERE message_id = ? AND variant_index = (SELECT selected_variant_index FROM chat_messages WHERE id = ? AND session_id = ?)')
          .run(fields.content, messageId, messageId, sessionId);
      }
      await db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), sessionId);
      if (session) await this.writeState(db, session, stateOptions);
    });
    if (session) this.committed(session);
    return true;
  }

  /**
   * O(1) single-row update for a message's metadata_json without rewriting session history.
   * @param {string} sessionId
   * @param {string} messageId
   * @param {Object} metadata
   * @param {ChatSession|null} [session]
   * @param {Object} [stateOptions]
   */
  async updateMessageMetadata(sessionId, messageId, metadata = {}, session = null, stateOptions = {}) {
    if (!sessionId || !messageId) return false;
    const now = new Date().toISOString();
    await this.runInTransaction(async (db) => {
      if (session) await this.claimRevision(db, session);
      else await db.prepare('UPDATE chat_sessions SET revision = revision + 1 WHERE id = ?').run(sessionId);
      await db.prepare('UPDATE chat_messages SET metadata_json = ? WHERE id = ? AND session_id = ?')
        .run(JSON.stringify(metadata || {}), messageId, sessionId);
      await db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
      if (session) await this.writeState(db, session, stateOptions);
    });
    if (session) this.committed(session);
    return true;
  }

  /**
   * O(1) single-row update for Story Mode session configuration (style, length, thinking depth,
   * director effort, persistent User Note) without rewriting messages or variants.
   * @param {string} sessionId
   * @param {Object} storyConfig
   * @param {ChatSession|null} [session]
   */
  async updateStoryConfig(sessionId, storyConfig = {}, session = null) {
    if (!sessionId) return false;
    const now = new Date().toISOString();
    await this.runInTransaction(async (db) => {
      if (session) await this.claimRevision(db, session);
      else await db.prepare('UPDATE chat_sessions SET revision = revision + 1 WHERE id = ?').run(sessionId);
      await db.prepare('UPDATE chat_sessions SET story_config_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(storyConfig || {}), now, sessionId);
    });
    if (session) this.committed(session);
    return true;
  }

  /**
   * O(1) Fast update for session relationship state and metrics
   * @param {string} sessionId
   * @param {Object} state
   * @param {ChatSession|null} [session]
   * @param {Object} [stateOptions]
   */
  async updateRelationshipState(sessionId, state = {}, session = null, stateOptions = {}) {
    if (!sessionId) return false;
    await this.runInTransaction(async db => {
    if (session) await this.claimRevision(db,session);
    else await db.prepare("UPDATE chat_sessions SET revision = revision + 1 WHERE id = ?").run(sessionId);
    await db.prepare(`
      UPDATE chat_sessions
      SET affinity = COALESCE(?, affinity),
          trust = COALESCE(?, trust),
          strain = COALESCE(?, strain),
          relationship_stage = COALESCE(?, relationship_stage),
          relationship_mood = COALESCE(?, relationship_mood),
          updated_at = ?
      WHERE id = ?
    `).run(
      typeof state.affinity === 'number' ? Number(state.affinity) : null,
      typeof state.trust === 'number' ? Number(state.trust) : (typeof state.affinity === 'number' ? Number(state.affinity) : null),
      typeof state.strain === 'number' ? Number(state.strain) : null,
      (typeof state.relationshipStage === 'string' && state.relationshipStage.trim()) ? state.relationshipStage.trim() : null,
      (typeof state.relationshipMood === 'string' && state.relationshipMood.trim()) ? state.relationshipMood.trim() : null,
      new Date().toISOString(),
      sessionId
    );
    if (session) await this.writeState(db, session, stateOptions);
    });
    if (session) this.committed(session);
    return true;
  }

  /**
   * Count total chat messages across all sessions
   * @param {Object} [targetDb]
   * @returns {Promise<number>}
   */
  async countMessages(targetDb = null) {
    const conn = targetDb || this.db;
    try {
      const row = await conn.prepare('SELECT COUNT(*) AS count FROM chat_messages').get();
      return Number(row?.count) || 0;
    } catch {
      return 0;
    }
  }

  /**
   * Count total message variants across all sessions
   * @param {Object} [targetDb]
   * @returns {Promise<number>}
   */
  async countVariants(targetDb = null) {
    const conn = targetDb || this.db;
    try {
      const row = await conn.prepare('SELECT COUNT(*) AS count FROM message_variants').get();
      return Number(row?.count) || 0;
    } catch {
      return 0;
    }
  }

  /**
   * Aggregate session count grouped by user_id
   * @param {Object} [targetDb]
   * @returns {Promise<Map<string, number>>}
   */
  async countByUser(targetDb = null) {
    const conn = targetDb || this.db;
    try {
      const rows = await conn.prepare(`
        SELECT user_id, COUNT(*) as count
        FROM chat_sessions
        WHERE user_id IS NOT NULL
        GROUP BY user_id
      `).all();
      return new Map((rows || []).map(r => [r.user_id, Number(r.count) || 0]));
    } catch {
      return new Map();
    }
  }
}

export const chatSessionRepository = new ChatSessionRepository();
