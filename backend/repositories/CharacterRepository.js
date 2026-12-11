import { BaseRepository } from './BaseRepository.js';
import { Character } from '../models/Character.js';

const CHARACTER_SUMMARY_COLUMNS = [
  'id',
  'name',
  'tagline',
  'avatar',
  'categories_json',
  'creator',
  'owner_user_id',
  'interactions',
  'likes',
  'is_liked',
  'created_at',
  'updated_at'
].join(', ');

function parseCategoriesJson(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapCharacterSummaryRow(row) {
  return {
    id: row.id,
    name: row.name || '',
    tagline: row.tagline || '',
    avatar: row.avatar || '',
    categories: parseCategoriesJson(row.categories_json),
    creator: row.creator || '',
    ownerUserId: row.owner_user_id || null,
    interactions: Number(row.interactions) || 0,
    likes: Number(row.likes) || 0,
    isLiked: Boolean(row.is_liked),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * CharacterRepository Class
 * Manages relational SQL persistence for Character domain entities.
 */
export class CharacterRepository extends BaseRepository {
  constructor() {
    super('characters');
  }

  /**
   * Find all characters as Character model instances
   * @param {Object} [targetDb]
   * @returns {Promise<Character[]>}
   */
  async findAll(targetDb = null) {
    const conn = targetDb || this.db;
    const rows = await conn.prepare('SELECT * FROM characters ORDER BY created_at DESC').all();
    return rows.map(row => Character.fromDatabaseRow(row));
  }

  /**
   * Find all characters as lightweight summary objects ordered by created_at DESC
   * @param {Object} [targetDb]
   * @returns {Promise<Array<Object>>}
   */
  async findAllSummary(targetDb = null) {
    const conn = targetDb || this.db;
    const rows = await conn
      .prepare(`SELECT ${CHARACTER_SUMMARY_COLUMNS} FROM characters ORDER BY created_at DESC`)
      .all();
    return rows.map(mapCharacterSummaryRow);
  }

  /**
   * Find characters with search, category filter, and sorting
   * @param {Object} [options]
   * @returns {Promise<Array<Object|Character>>}
   */
  async findAllFiltered(
    { search = '', category = 'All', sort = 'popular', limit = 200, offset = 0, view = 'summary' } = {},
    targetDb = null
  ) {
    const conn = targetDb || this.db;
    const whereClauses = ["TRIM(COALESCE(name, '')) != ''"];
    const params = [];

    const trimmedSearch = typeof search === 'string' ? search.trim().toLowerCase() : '';
    if (trimmedSearch) {
      const escaped = trimmedSearch.replace(/[\\%_]/g, '\\$&');
      const pattern = `%${escaped}%`;
      whereClauses.push(
        "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(tagline, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(personality, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(categories_json, '')) LIKE ? ESCAPE '\\')"
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const trimmedCategory = typeof category === 'string' ? category.trim() : 'All';
    if (trimmedCategory && trimmedCategory !== 'All') {
      whereClauses.push(
        "EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(categories_json) AND json_type(categories_json) = 'array' THEN categories_json ELSE '[]' END) WHERE LOWER(CAST(value AS TEXT)) = ?)"
      );
      params.push(trimmedCategory.toLowerCase());
    }

    const orderMap = {
      popular: 'COALESCE(interactions, 0) DESC, created_at DESC',
      likes: 'COALESCE(likes, 0) DESC, created_at DESC',
      name: 'LOWER(name) ASC, created_at DESC',
      newest: 'created_at DESC'
    };
    const orderBy = orderMap[sort] || orderMap.popular;

    const parsedLimit = Number.parseInt(limit, 10);
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 200) : 200;
    const parsedOffset = Number.parseInt(offset, 10);
    const safeOffset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;

    const isFullView = view === 'full';
    const selectClause = isFullView ? '*' : CHARACTER_SUMMARY_COLUMNS;
    const sql = `SELECT ${selectClause} FROM characters WHERE ${whereClauses.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
    const rows = await conn.prepare(sql).all(...params, safeLimit, safeOffset);
    return isFullView
      ? rows.map(row => Character.fromDatabaseRow(row))
      : rows.map(mapCharacterSummaryRow);
  }

  /**
   * Fetch lightweight character metadata for a set of character IDs without heavy prompt/wiki blobs.
   * @param {string[]} ids
   * @param {Object} [targetDb]
   * @returns {Promise<Array<Object>>}
   */
  async findSummaryByIds(ids = [], targetDb = null) {
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.trim().length > 0))];
    if (uniqueIds.length === 0) return [];

    const conn = targetDb || this.db;
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = await conn
      .prepare(
        `SELECT ${CHARACTER_SUMMARY_COLUMNS} FROM characters WHERE id IN (${placeholders})`
      )
      .all(...uniqueIds);

    return rows.map(mapCharacterSummaryRow);
  }

  /**
   * Find a single character by ID
   * @param {string} id
   * @param {Object} [targetDb]
   * @returns {Promise<Character|null>}
   */
  async findById(id, targetDb = null) {
    const conn = targetDb || this.db;
    const row = await conn.prepare('SELECT * FROM characters WHERE id = ?').get(id);
    return Character.fromDatabaseRow(row);
  }

  /**
   * Insert or update a single Character entity in SQL
   * @param {Character|Object} charObj
   * @param {Object} [targetDb]
   * @returns {Promise<Character>}
   */
  async save(charObj, targetDb = null) {
    const conn = targetDb || this.db;
    const char = charObj instanceof Character ? charObj : new Character(charObj);
    char.validate();

    const stmt = conn.prepare(`
      INSERT INTO characters (
        id, name, tagline, avatar, expressions_json, greeting, personality, appearance, abilities,
        background, speaking_style, example_dialogues, initial_memory,
        initial_affinity, initial_relationship_stage, relationship_dynamic,
        voice_provider, voice_id, voice_name,
        system_prompt, wiki, wiki_url, categories_json, creator, owner_user_id,
        interactions, likes, is_liked, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        tagline = excluded.tagline,
        avatar = excluded.avatar,
        expressions_json = excluded.expressions_json,
        greeting = excluded.greeting,
        personality = excluded.personality,
        appearance = excluded.appearance,
        abilities = excluded.abilities,
        background = excluded.background,
        speaking_style = excluded.speaking_style,
        example_dialogues = excluded.example_dialogues,
        initial_memory = excluded.initial_memory,
        initial_affinity = excluded.initial_affinity,
        initial_relationship_stage = excluded.initial_relationship_stage,
        relationship_dynamic = excluded.relationship_dynamic,
        voice_provider = excluded.voice_provider,
        voice_id = excluded.voice_id,
        voice_name = excluded.voice_name,
        system_prompt = excluded.system_prompt,
        wiki = excluded.wiki,
        wiki_url = excluded.wiki_url,
        categories_json = excluded.categories_json,
        creator = excluded.creator,
        owner_user_id = COALESCE(characters.owner_user_id, excluded.owner_user_id),
        interactions = excluded.interactions,
        likes = excluded.likes,
        is_liked = excluded.is_liked,
        updated_at = excluded.updated_at
    `);

    await stmt.run(
      char.id,
      char.name,
      char.tagline,
      char.avatar,
      JSON.stringify(char.expressions || {}),
      char.greeting,
      char.personality,
      char.appearance,
      char.abilities,
      char.background,
      char.speaking_style,
      char.example_dialogues,
      char.initial_memory,
      char.initialAffinity,
      char.initialRelationshipStage,
      char.relationshipDynamic,
      char.voiceProvider,
      char.voiceId,
      char.voiceName,
      char.systemPrompt,
      char.wiki,
      char.wikiUrl,
      JSON.stringify(char.categories),
      char.creator,
      char.ownerUserId || null,
      char.interactions,
      char.likes,
      char.isLiked ? 1 : 0,
      char.createdAt,
      char.updatedAt
    );

    return char;
  }

  /**
   * O(1) Atomic interaction counter increment without rewriting full character row
   * @param {string} id
   * @param {string} [updatedAt]
   */
  async incrementInteractions(id, updatedAt = new Date().toISOString(), targetDb = null) {
    if (!id) return false;
    const conn = targetDb || this.db;
    const res = await conn.prepare(`
      UPDATE characters
      SET interactions = COALESCE(interactions, 0) + 1,
          updated_at = ?
      WHERE id = ?
    `).run(updatedAt, id);
    return res.changes > 0;
  }

  /**
   * O(1) Atomic like counter and toggle without rewriting full character row
   * @param {string} id
   * @param {Object} [targetDb]
   * @returns {Promise<{ likes: number, isLiked: boolean }|null>}
   */
  async toggleLikeAtomic(id, targetDb = null) {
    if (!id) return null;
    const conn = targetDb || this.db;
    try {
      const row = await conn.prepare(`
        UPDATE characters
        SET
          is_liked = CASE WHEN is_liked = 1 THEN 0 ELSE 1 END,
          likes = CASE WHEN is_liked = 1 THEN MAX(0, likes - 1) ELSE likes + 1 END
        WHERE id = ?
        RETURNING likes, is_liked
      `).get(id);
      if (row) {
        return {
          likes: Number(row.likes || 0),
          isLiked: Boolean(row.is_liked)
        };
      }
    } catch {
      const existing = await this.findById(id, conn);
      if (!existing) return null;
      const result = existing.toggleLike();
      await conn.prepare(`
        UPDATE characters
        SET likes = ?, is_liked = ?
        WHERE id = ?
      `).run(result.likes, result.isLiked ? 1 : 0, id);
      return result;
    }
    return null;
  }

  /**
   * Bulk synchronize character collection inside a transaction
   * @param {Character[]} chars
   */
  async saveAll(chars) {
    return await this.runInTransaction(async (db) => {
      const keepIds = chars.map(c => c.id);
      if (keepIds.length === 0) {
        await db.prepare('DELETE FROM characters').run();
        return;
      }
      const placeholders = keepIds.map(() => '?').join(',');
      await db.prepare(`DELETE FROM characters WHERE id NOT IN (${placeholders})`).run(...keepIds);
      for (const c of chars) {
        await this.save(c, db);
      }
    });
  }

  /**
   * Anonymize creator handle and detach ownership for characters owned by a deleted user
   * @param {string} ownerUserId
   * @param {string} [creator='@deleted']
   * @param {Object} [targetDb]
   * @returns {Promise<number>}
   */
  async anonymizeCreatorByOwnerUserId(ownerUserId, creator = '@deleted', targetDb = null) {
    if (!ownerUserId) return 0;
    const conn = targetDb || this.db;
    const updatedAt = new Date().toISOString();
    const res = await conn
      .prepare('UPDATE characters SET creator = ?, owner_user_id = NULL, updated_at = ? WHERE owner_user_id = ?')
      .run(creator, updatedAt, ownerUserId);
    return res.changes || 0;
  }
}

export const characterRepository = new CharacterRepository();
