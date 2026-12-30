import { BaseRepository } from './BaseRepository.js';
import {
  Story,
  StoryCastMember,
  StoryLorebookEntry,
  StoryMemory,
  parseJsonArray
} from '../models/Story.js';

/**
 * StoryRepository Class
 * Manages relational SQL persistence across `stories`, `story_cast`, `story_lorebooks`, and `story_memories`.
 */
export class StoryRepository extends BaseRepository {
  constructor() {
    super('stories');
  }

  async findAll(targetDb = null) {
    const conn = targetDb || this.db;
    const rows = await conn.prepare('SELECT * FROM stories ORDER BY updated_at DESC').all();
    return rows.map(row => Story.fromDatabaseRow(row));
  }

  async findAllFiltered({
    origin = null,
    q = '',
    mine = false,
    viewerUserId = null,
    isAdmin = false,
    sort = 'popular',
    limit = 200,
    offset = 0
  } = {}, targetDb = null) {
    const conn = targetDb || this.db;
    const whereClauses = [];
    const params = [];

    if (mine) {
      if (!viewerUserId) return [];
      whereClauses.push('owner_user_id = ?');
      params.push(viewerUserId);
    } else if (!isAdmin) {
      if (viewerUserId) {
        whereClauses.push("(visibility = 'public' OR owner_user_id = ?)");
        params.push(viewerUserId);
      } else {
        whereClauses.push("visibility = 'public'");
      }
    }

    if (origin === 'wiki' || origin === 'original') {
      whereClauses.push('origin_type = ?');
      params.push(origin);
    }

    const search = typeof q === 'string' ? q.trim().toLowerCase() : '';
    if (search) {
      const escaped = search.replace(/[\\%_]/g, '\\$&');
      const pattern = `%${escaped}%`;
      whereClauses.push(`(
        LOWER(COALESCE(title, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(tagline, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(world_premise, '')) LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM json_each(
            CASE
              WHEN json_valid(genre_tags_json) AND json_type(genre_tags_json) = 'array'
              THEN genre_tags_json
              ELSE '[]'
            END
          )
          WHERE LOWER(CAST(value AS TEXT)) LIKE ? ESCAPE '\\'
        )
      )`);
      params.push(pattern, pattern, pattern, pattern);
    }

    const orderMap = {
      popular: 'COALESCE(interactions, 0) DESC, updated_at DESC',
      likes: 'COALESCE(likes, 0) DESC, updated_at DESC',
      newest: 'created_at DESC, updated_at DESC',
      name: 'LOWER(title) ASC, updated_at DESC'
    };
    const orderBy = orderMap[sort] || orderMap.popular;

    const parsedLimit = Number.parseInt(limit, 10);
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 200) : 200;
    const parsedOffset = Number.parseInt(offset, 10);
    const safeOffset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;

    let sql = `
      SELECT
        id,
        origin_type,
        title,
        tagline,
        cover_image,
        wiki_source_url,
        genre_tags_json,
        tone_style,
        visibility,
        creator,
        owner_user_id,
        interactions,
        likes,
        created_at,
        updated_at,
        CASE
          WHEN json_valid(arcs_json) AND json_type(arcs_json) = 'array'
          THEN json_array_length(arcs_json)
          ELSE 0
        END AS arc_count,
        CASE
          WHEN json_valid(starting_hooks_json) AND json_type(starting_hooks_json) = 'array'
          THEN json_array_length(starting_hooks_json)
          ELSE 0
        END AS hook_count,
        CASE
          WHEN json_valid(canon_overrides_json) AND json_type(canon_overrides_json) = 'array'
          THEN json_array_length(canon_overrides_json)
          ELSE 0
        END AS canon_overrides_count
      FROM stories
    `;
    if (whereClauses.length > 0) {
      sql += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    sql += ` ORDER BY ${orderBy} LIMIT ? OFFSET ?`;

    const rows = await conn.prepare(sql).all(...params, safeLimit, safeOffset);
    if (rows.length === 0) return [];

    const storyIds = rows.map(row => row.id);
    const placeholders = storyIds.map(() => '?').join(',');
    const castRows = await conn
      .prepare(`
        SELECT id, story_id, name, role_tier, avatar, sort_order, cast_count
        FROM (
          SELECT
            id,
            story_id,
            name,
            role_tier,
            avatar,
            sort_order,
            COUNT(*) OVER (PARTITION BY story_id) AS cast_count,
            ROW_NUMBER() OVER (PARTITION BY story_id ORDER BY sort_order ASC, id ASC) AS rn
          FROM story_cast
          WHERE story_id IN (${placeholders})
        )
        WHERE rn <= 4
        ORDER BY story_id ASC, sort_order ASC, id ASC
      `)
      .all(...storyIds);

    const castByStory = new Map();
    for (const row of castRows) {
      let entry = castByStory.get(row.story_id);
      if (!entry) {
        entry = {
          castCount: Number(row.cast_count ?? 0) || 0,
          preview: []
        };
        castByStory.set(row.story_id, entry);
      }
      entry.preview.push({
        id: row.id,
        storyId: row.story_id,
        name: String(row.name || '').trim(),
        roleTier: String(row.role_tier || 'supporting').trim() || 'supporting',
        avatar: String(row.avatar || '').trim(),
        sortOrder: Number(row.sort_order ?? 0) || 0
      });
    }

    return rows.map(row => {
      const parsedGenreTags = parseJsonArray(row.genre_tags_json, ['Roleplay'])
        .map(tag => String(tag || '').trim())
        .filter(Boolean);
      const genreTags = parsedGenreTags.length > 0 ? parsedGenreTags : ['Roleplay'];
      const castEntry = castByStory.get(row.id);

      return {
        id: row.id,
        originType: String(row.origin_type || 'original').trim() || 'original',
        title: String(row.title || '').trim(),
        tagline: String(row.tagline || '').trim(),
        coverImage: String(row.cover_image || '').trim(),
        wikiSourceUrl: String(row.wiki_source_url || '').trim(),
        genreTags,
        toneStyle: String(row.tone_style || '').trim(),
        visibility: String(row.visibility || 'public').trim() || 'public',
        creator: String(row.creator || '@you').trim() || '@you',
        ownerUserId: row.owner_user_id ? String(row.owner_user_id).trim() : null,
        interactions: Number(row.interactions ?? 0) || 0,
        likes: Number(row.likes ?? 0) || 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        castCount: castEntry ? castEntry.castCount : 0,
        arcCount: Number(row.arc_count ?? 0) || 0,
        hookCount: Number(row.hook_count ?? 0) || 0,
        canonOverridesCount: Number(row.canon_overrides_count ?? 0) || 0,
        cast: castEntry ? castEntry.preview : []
      };
    });
  }

  /**
   * Lightweight existence check for a story by ID without loading cast or lorebooks.
   * @param {string} id
   * @param {Object} [targetDb]
   * @returns {Promise<boolean>}
   */
  async existsById(id, targetDb = null) {
    if (typeof id !== 'string' || !id.trim()) return false;
    const conn = targetDb || this.db;
    const row = await conn.prepare('SELECT 1 AS hit FROM stories WHERE id = ? LIMIT 1').get(id);
    return Boolean(row);
  }

  /**
   * Lightweight access metadata lookup for a story by ID without loading cast or lorebooks.
   * @param {string} id
   * @param {Object} [targetDb]
   * @returns {Promise<{ visibility: string, ownerUserId: string|null, creator: string }|null>}
   */
  async findAccessInfoById(id, targetDb = null) {
    if (typeof id !== 'string' || !id.trim()) return null;
    const conn = targetDb || this.db;
    const row = await conn
      .prepare('SELECT visibility, owner_user_id, creator FROM stories WHERE id = ? LIMIT 1')
      .get(id);
    if (!row) return null;
    return {
      visibility: String(row.visibility || 'public').trim() || 'public',
      ownerUserId: row.owner_user_id ? String(row.owner_user_id).trim() : null,
      creator: String(row.creator || '').trim()
    };
  }

  async findById(id, targetDb = null) {
    if (!id) return null;
    const conn = targetDb || this.db;
    const [row, castRows, loreRows] = await Promise.all([
      conn.prepare('SELECT * FROM stories WHERE id = ?').get(id),
      conn.prepare('SELECT * FROM story_cast WHERE story_id = ? ORDER BY sort_order ASC').all(id),
      conn.prepare('SELECT * FROM story_lorebooks WHERE story_id = ? ORDER BY priority DESC, title ASC').all(id)
    ]);
    if (!row) return null;

    return Story.fromDatabaseRow(row, castRows, loreRows);
  }

  // The ledger needs only the authored baseline and its access fields.
  async findLedgerCanonById(id, { textLimit, jsonByteLimit }) {
    const row = await this.db.prepare(`
      SELECT id, visibility, owner_user_id,
        substr(title, 1, ?) AS title,
        substr(world_premise, 1, ?) AS world_premise,
        substr(world_rules, 1, ?) AS world_rules,
        CASE WHEN length(CAST(arcs_json AS BLOB)) <= ? THEN arcs_json END AS arcs_json,
        CASE WHEN length(CAST(canon_overrides_json AS BLOB)) <= ? THEN canon_overrides_json END AS canon_overrides_json,
        length(CAST(arcs_json AS BLOB)) > ? AS arcs_oversize,
        length(CAST(canon_overrides_json AS BLOB)) > ? AS overrides_oversize
      FROM stories WHERE id = ? LIMIT 1
    `).get(textLimit + 1, textLimit + 1, textLimit + 1,
      jsonByteLimit, jsonByteLimit, jsonByteLimit, jsonByteLimit, id);
    return row ? {
      story: new Story(row),
      arcsOversize: Boolean(row.arcs_oversize),
      overridesOversize: Boolean(row.overrides_oversize)
    } : null;
  }

  async save(storyObj, targetDb = null) {
    const conn = targetDb || this.db;
    const story = storyObj instanceof Story ? storyObj : new Story(storyObj);
    story.validate();
    const row = story.toDatabaseRow();

    await conn.prepare(`
      INSERT INTO stories (
        id, origin_type, title, tagline, cover_image, wiki_source_url,
        genre_tags_json, world_premise, world_rules, tone_style,
        arcs_json, event_deck_json, canon_overrides_json, starting_hooks_json,
        visibility, creator, owner_user_id, interactions, likes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        origin_type = excluded.origin_type,
        title = excluded.title,
        tagline = excluded.tagline,
        cover_image = excluded.cover_image,
        wiki_source_url = excluded.wiki_source_url,
        genre_tags_json = excluded.genre_tags_json,
        world_premise = excluded.world_premise,
        world_rules = excluded.world_rules,
        tone_style = excluded.tone_style,
        arcs_json = excluded.arcs_json,
        event_deck_json = excluded.event_deck_json,
        canon_overrides_json = excluded.canon_overrides_json,
        starting_hooks_json = excluded.starting_hooks_json,
        visibility = excluded.visibility,
        creator = excluded.creator,
        owner_user_id = COALESCE(stories.owner_user_id, excluded.owner_user_id),
        interactions = excluded.interactions,
        likes = excluded.likes,
        updated_at = excluded.updated_at
    `).run(
      row.id,
      row.origin_type,
      row.title,
      row.tagline,
      row.cover_image,
      row.wiki_source_url,
      row.genre_tags_json,
      row.world_premise,
      row.world_rules,
      row.tone_style,
      row.arcs_json,
      row.event_deck_json,
      row.canon_overrides_json,
      row.starting_hooks_json,
      row.visibility,
      row.creator,
      row.owner_user_id,
      row.interactions,
      row.likes,
      row.created_at,
      row.updated_at
    );

    return story;
  }

  async saveStoryWithAssets(storyObj, cast = null, lorebooks = null, targetDb = null) {
    const story = storyObj instanceof Story ? storyObj : new Story(storyObj);
    const castInput = cast !== null ? cast : (Array.isArray(story.cast) ? story.cast : []);
    const loreInput = lorebooks !== null ? lorebooks : (Array.isArray(story.lorebooks) ? story.lorebooks : []);

    const normalizedCast = castInput.map((c, idx) => {
      const member = c instanceof StoryCastMember
        ? new StoryCastMember({ ...c.toJSON(), storyId: story.id, sortOrder: c.sortOrder ?? idx })
        : new StoryCastMember({ ...c, storyId: story.id, sortOrder: c?.sortOrder ?? c?.sort_order ?? idx });
      member.validate();
      return member;
    });

    const normalizedLore = loreInput.map(l => {
      const entry = l instanceof StoryLorebookEntry
        ? new StoryLorebookEntry({ ...l.toJSON(), storyId: story.id })
        : new StoryLorebookEntry({ ...l, storyId: story.id });
      entry.validate();
      return entry;
    });

    const persistInConn = async (db) => {
      await this.save(story, db);

      const requestedCharIds = [...new Set(normalizedCast.map(c => c.sourceCharacterId).filter(Boolean))];
      if (requestedCharIds.length > 0) {
        const charPlaceholders = requestedCharIds.map(() => '?').join(',');
        const foundChars = await db.prepare(`SELECT id FROM characters WHERE id IN (${charPlaceholders})`).all(...requestedCharIds);
        const existingCharIds = new Set((foundChars || []).map(r => r.id));
        for (const member of normalizedCast) {
          if (member.sourceCharacterId && !existingCharIds.has(member.sourceCharacterId)) {
            member.sourceCharacterId = null;
          }
        }
      }

      const keepCastIds = normalizedCast.map(c => c.id);
      if (keepCastIds.length > 0) {
        const placeholders = keepCastIds.map(() => '?').join(',');
        await db.prepare(`DELETE FROM story_cast WHERE story_id = ? AND id NOT IN (${placeholders})`).run(story.id, ...keepCastIds);
      } else {
        await db.prepare('DELETE FROM story_cast WHERE story_id = ?').run(story.id);
      }

      const upsertCastStmt = db.prepare(`
        INSERT INTO story_cast (
          id, story_id, source_character_id, name, role_tier, avatar, expressions_json,
          appearance, personality, motivation, friction_trigger, speech_style,
          canon_arc_intro, keywords_json, is_playable_canon, wiki_url, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          source_character_id = excluded.source_character_id,
          name = excluded.name,
          role_tier = excluded.role_tier,
          avatar = excluded.avatar,
          expressions_json = excluded.expressions_json,
          appearance = excluded.appearance,
          personality = excluded.personality,
          motivation = excluded.motivation,
          friction_trigger = excluded.friction_trigger,
          speech_style = excluded.speech_style,
          canon_arc_intro = excluded.canon_arc_intro,
          keywords_json = excluded.keywords_json,
          is_playable_canon = excluded.is_playable_canon,
          wiki_url = excluded.wiki_url,
          sort_order = excluded.sort_order
      `);

      for (const member of normalizedCast) {
        const r = member.toDatabaseRow();
        await upsertCastStmt.run(
          r.id, r.story_id, r.source_character_id, r.name, r.role_tier, r.avatar, r.expressions_json,
          r.appearance, r.personality, r.motivation, r.friction_trigger, r.speech_style,
          r.canon_arc_intro, r.keywords_json, r.is_playable_canon, r.wiki_url, r.sort_order
        );
      }

      const keepLoreIds = normalizedLore.map(l => l.id);
      if (keepLoreIds.length > 0) {
        const placeholders = keepLoreIds.map(() => '?').join(',');
        await db.prepare(`DELETE FROM story_lorebooks WHERE story_id = ? AND id NOT IN (${placeholders})`).run(story.id, ...keepLoreIds);
      } else {
        await db.prepare('DELETE FROM story_lorebooks WHERE story_id = ?').run(story.id);
      }

      const upsertLoreStmt = db.prepare(`
        INSERT INTO story_lorebooks (
          id, story_id, title, category, keywords_json, content,
          priority, cooldown_turns, arc_scope
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          category = excluded.category,
          keywords_json = excluded.keywords_json,
          content = excluded.content,
          priority = excluded.priority,
          cooldown_turns = excluded.cooldown_turns,
          arc_scope = excluded.arc_scope
      `);

      for (const entry of normalizedLore) {
        const r = entry.toDatabaseRow();
        await upsertLoreStmt.run(
          r.id, r.story_id, r.title, r.category, r.keywords_json, r.content,
          r.priority, r.cooldown_turns, r.arc_scope
        );
      }
    };

    if (targetDb) {
      await persistInConn(targetDb);
    } else {
      await this.runInTransaction(persistInConn);
    }

    story.cast = normalizedCast;
    story.lorebooks = normalizedLore;
    return story;
  }

  async incrementInteractions(id, updatedAt = new Date().toISOString(), targetDb = null) {
    if (!id) return false;
    const conn = targetDb || this.db;
    const res = await conn.prepare(`
      UPDATE stories
      SET interactions = COALESCE(interactions, 0) + 1,
          updated_at = ?
      WHERE id = ?
    `).run(updatedAt, id);
    return res.changes > 0;
  }

  async toggleLikeAtomic(id, likedOrDb = true, maybeDb = null) {
    if (!id) return null;
    let liked = true;
    let targetDb = maybeDb;
    if (typeof likedOrDb === 'boolean') {
      liked = likedOrDb;
    } else if (likedOrDb && typeof likedOrDb.prepare === 'function') {
      targetDb = likedOrDb;
      liked = true;
    }

    const conn = targetDb || this.db;
    const incFlag = liked ? 1 : 0;

    const row = await conn.prepare(`
      UPDATE stories
      SET likes = CASE WHEN ? = 1 THEN COALESCE(likes, 0) + 1 ELSE MAX(0, COALESCE(likes, 0) - 1) END
      WHERE id = ?
      RETURNING likes
    `).get(incFlag, id);
    if (!row) return null;
    return {
      likes: Number(row.likes || 0),
      liked: Boolean(liked),
      isLiked: Boolean(liked)
    };
  }

  async toggleUserLikeAtomic(id, userId, explicitLiked = null, targetDbOrOptions = null, maybeOptions = null) {
    if (!id) return null;
    let targetDb = null;
    let options = {};
    if (targetDbOrOptions && typeof targetDbOrOptions.prepare === 'function') {
      targetDb = targetDbOrOptions;
      options = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
    } else if (targetDbOrOptions && typeof targetDbOrOptions === 'object') {
      options = targetDbOrOptions;
    } else if (maybeOptions && typeof maybeOptions === 'object') {
      options = maybeOptions;
    }
    const allowDraft = Boolean(options.allowDraft);

    if (!userId) {
      return await this.toggleLikeAtomic(id, explicitLiked === null ? true : Boolean(explicitLiked), targetDb);
    }

    const executeInConn = async (db) => {
      const storyRow = await db.prepare('SELECT id, likes, visibility, owner_user_id FROM stories WHERE id = ?').get(id);
      if (!storyRow) return null;
      if (storyRow.visibility === 'draft' && !allowDraft && storyRow.owner_user_id !== userId) {
        return null;
      }

      const existing = await db.prepare('SELECT 1 AS hit FROM story_likes WHERE story_id = ? AND user_id = ?').get(id, userId);
      const nextLiked = explicitLiked === null ? !existing : Boolean(explicitLiked);

      if (nextLiked && !existing) {
        await db.prepare('INSERT OR IGNORE INTO story_likes (story_id, user_id, created_at) VALUES (?, ?, ?)').run(id, userId, new Date().toISOString());
        await db.prepare('UPDATE stories SET likes = COALESCE(likes, 0) + 1 WHERE id = ?').run(id);
      } else if (!nextLiked && existing) {
        await db.prepare('DELETE FROM story_likes WHERE story_id = ? AND user_id = ?').run(id, userId);
        await db.prepare('UPDATE stories SET likes = MAX(0, COALESCE(likes, 0) - 1) WHERE id = ?').run(id);
      }

      const updated = await db.prepare('SELECT likes FROM stories WHERE id = ?').get(id);
      return {
        likes: Number(updated?.likes || 0),
        liked: nextLiked,
        isLiked: nextLiked
      };
    };

    if (targetDb) return await executeInConn(targetDb);
    return await this.runInTransaction(executeInConn);
  }

  async addStoryMemory({ storyId, sessionId, kind = 'event', content, createdAt } = {}, targetDb = null) {
    const conn = targetDb || this.db;
    const memory = new StoryMemory({ storyId, sessionId, kind, content, createdAt });
    memory.validate();
    const row = memory.toDatabaseRow();

    const normalizedContent = String(row.content || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (row.session_id && normalizedContent) {
      const recentRows = await conn.prepare(
        'SELECT content FROM story_memories WHERE session_id = ? ORDER BY created_at DESC LIMIT 20'
      ).all(row.session_id);
      const isDuplicate = recentRows.some(
        r => String(r?.content || '').trim().toLowerCase().replace(/\s+/g, ' ') === normalizedContent
      );
      if (isDuplicate) return null;
    }

    await conn.prepare(`
      INSERT INTO story_memories (id, story_id, session_id, kind, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(row.id, row.story_id, row.session_id, row.kind, row.content, row.created_at);

    return memory;
  }

  async addMemory(opts = {}, targetDb = null) {
    return await this.addStoryMemory(opts, targetDb);
  }

  async getStoryMemories(sessionId, { kind = null, excludeKinds = null, limit = 50 } = {}, targetDb = null) {
    if (!sessionId) return [];
    const conn = targetDb || this.db;
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

    if (kind) {
      const rows = await conn.prepare(
        'SELECT * FROM story_memories WHERE session_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
      ).all(sessionId, kind, safeLimit);
      return rows.map(r => StoryMemory.fromDatabaseRow(r));
    }

    const excluded = Array.isArray(excludeKinds)
      ? excludeKinds.map(k => String(k || '').trim()).filter(Boolean)
      : [];
    if (excluded.length > 0) {
      const placeholders = excluded.map(() => '?').join(', ');
      const rows = await conn.prepare(
        `SELECT * FROM story_memories WHERE session_id = ? AND kind NOT IN (${placeholders}) ORDER BY created_at DESC, rowid DESC LIMIT ?`
      ).all(sessionId, ...excluded, safeLimit);
      return rows.map(r => StoryMemory.fromDatabaseRow(r));
    }

    const rows = await conn.prepare(
      'SELECT * FROM story_memories WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
    ).all(sessionId, safeLimit);
    return rows.map(r => StoryMemory.fromDatabaseRow(r));
  }

  async findMemoriesBySession(sessionId, limit = 20, targetDb = null) {
    return await this.getStoryMemories(sessionId, { limit }, targetDb);
  }

  async listLedgerMemories(sessionId, storyId, { rowLimit, textLimit, keyLimit }) {
    return this.db.prepare(`
      SELECT substr(id, 1, ?) AS id, substr(kind, 1, ?) AS kind,
        substr(content, 1, ?) AS content, substr(created_at, 1, ?) AS createdAt
      FROM story_memories WHERE session_id = ? AND story_id = ?
      ORDER BY story_memories.created_at DESC, rowid DESC LIMIT ?
    `).all(keyLimit + 1, keyLimit + 1, textLimit + 1, keyLimit + 1, sessionId, storyId, rowLimit);
  }

  async findChronicleSummary(sessionId, targetDb = null) {
    if (!sessionId) return null;
    const conn = targetDb || this.db;
    const row = await conn.prepare(
      "SELECT * FROM story_memories WHERE session_id = ? AND kind = 'chronicle' ORDER BY created_at DESC, rowid DESC LIMIT 1"
    ).get(sessionId);
    return StoryMemory.fromDatabaseRow(row);
  }

  async upsertChronicleSummary(storyId, sessionId, content, targetDb = null) {
    if (!storyId || !sessionId || !content || !String(content).trim()) return null;
    const replaceChronicle = async (db) => {
      await db.prepare(
        "DELETE FROM story_memories WHERE session_id = ? AND kind = 'chronicle'"
      ).run(sessionId);
      return await this.addStoryMemory({
        storyId,
        sessionId,
        kind: 'chronicle',
        content: String(content).trim().slice(0, 2000)
      }, db);
    };
    if (targetDb) return await replaceChronicle(targetDb);
    return await this.runInTransaction(replaceChronicle);
  }

  async deleteStoryMemoriesBySession(sessionId, targetDb = null) {
    if (!sessionId) return 0;
    const conn = targetDb || this.db;
    const res = await conn.prepare('DELETE FROM story_memories WHERE session_id = ?').run(sessionId);
    return res.changes || 0;
  }

  async deleteStoryMemoriesAfter(sessionId, cutoffIso, targetDb = null, { exclusive = false } = {}) {
    if (!sessionId || !cutoffIso) return 0;
    const conn = targetDb || this.db;
    const op = exclusive ? '>' : '>=';
    const res = await conn
      .prepare(`DELETE FROM story_memories WHERE session_id = ? AND created_at ${op} ?`)
      .run(sessionId, cutoffIso);
    return res.changes || 0;
  }

  async deleteDraftsByOwnerUserId(ownerUserId, targetDb = null) {
    if (!ownerUserId) return 0;
    const conn = targetDb || this.db;
    const res = await conn
      .prepare("DELETE FROM stories WHERE owner_user_id = ? AND visibility = 'draft'")
      .run(ownerUserId);
    return res.changes || 0;
  }

  async anonymizeCreatorByOwnerUserId(ownerUserId, creator = '@deleted', targetDb = null) {
    if (!ownerUserId) return 0;
    const conn = targetDb || this.db;
    const updatedAt = new Date().toISOString();
    const res = await conn
      .prepare('UPDATE stories SET creator = ?, owner_user_id = NULL, updated_at = ? WHERE owner_user_id = ?')
      .run(creator, updatedAt, ownerUserId);
    return res.changes || 0;
  }
}

export const storyRepository = new StoryRepository();
