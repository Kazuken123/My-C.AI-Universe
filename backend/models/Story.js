import crypto from 'node:crypto';
import { BaseEntity } from './BaseEntity.js';
import { ValidationError } from '../core/errors.js';
import { RESERVED_USERNAMES } from '../config/index.js';

export const ALLOWED_ORIGIN_TYPES = new Set(['wiki', 'original']);
export const ALLOWED_VISIBILITIES = new Set(['public', 'draft']);
export const ALLOWED_ROLE_TIERS = new Set(['lead', 'supporting', 'antagonist', 'minor']);
export const ALLOWED_LORE_CATEGORIES = new Set(['location', 'faction', 'rule', 'event', 'arc', 'item', 'lore']);
export const ALLOWED_MEMORY_KINDS = new Set(['event', 'fact', 'npc_update', 'divergence']);
export const ALLOWED_OVERRIDE_TYPES = new Set(['delete_event', 'alter_event', 'add_fact', 'alter_relationship']);

const SAFE_IMAGE_URL_REGEX = /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$)/i;
const ALLOWED_CAST_EXPRESSION_KEYS = new Set(['neutral', 'happy', 'blushing', 'angry', 'sad', 'surprised']);

export function parseJsonArray(value, fallback = []) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [...fallback];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [...fallback];
    } catch {
      return [...fallback];
    }
  }
  return [...fallback];
}

export function isSafeImageRef(value) {
  if (typeof value !== 'string') return false;
  const str = value.trim();
  if (!str) return false;
  if (str.length <= 8 && !/[<>"'\/\\&;:]/.test(str)) {
    return true;
  }
  return SAFE_IMAGE_URL_REGEX.test(str);
}

export function sanitizeCanonOverrides(rawOverrides, { allowUndefined = false, fieldName = 'canonOverrides' } = {}) {
  if (rawOverrides === undefined) {
    if (allowUndefined) return [];
    throw new ValidationError(`${fieldName} must be an array`, fieldName);
  }
  if (!Array.isArray(rawOverrides)) {
    throw new ValidationError(`${fieldName} must be an array`, fieldName);
  }
  return rawOverrides.map((ov, idx) => {
    if (!ov || typeof ov !== 'object' || Array.isArray(ov)) {
      throw new ValidationError(`Invalid canonOverride at index ${idx}`, fieldName);
    }
    if (!ALLOWED_OVERRIDE_TYPES.has(ov.type)) {
      throw new ValidationError(`Invalid canonOverride type: ${ov.type}`, fieldName);
    }
    const target = String(ov.target || '').trim();
    const replacement = String(ov.replacement || '').trim();
    if (!target && !replacement) {
      throw new ValidationError('Each canonOverride requires a target or replacement', fieldName);
    }
    return {
      id: String(ov.id || `ov_${idx + 1}`),
      type: ov.type,
      target,
      replacement,
      note: String(ov.note || '').trim()
    };
  });
}

/**
 * StoryCastMember Domain Entity (`story_cast`)
 */
export class StoryCastMember extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `cast_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`
    });
    this.storyId = String(props.storyId ?? props.story_id ?? '').trim();
    const rawSourceCharId = props.sourceCharacterId ?? props.source_character_id ?? null;
    this.sourceCharacterId = rawSourceCharId ? String(rawSourceCharId).trim() : null;
    this.name = String(props.name || '').trim();
    this.roleTier = String(props.roleTier ?? props.role_tier ?? 'supporting').trim() || 'supporting';
    this.avatar = String(props.avatar || '').trim();
    this.expressions = StoryCastMember.sanitizeExpressions(props.expressions ?? props.expressions_json, { strict: false });
    this.appearance = String(props.appearance || '').trim();
    this.personality = String(props.personality || '').trim();
    this.motivation = String(props.motivation || '').trim();
    this.frictionTrigger = String(props.frictionTrigger ?? props.friction_trigger ?? '').trim();
    this.speechStyle = String(props.speechStyle ?? props.speech_style ?? '').trim();
    this.canonArcIntro = String(props.canonArcIntro ?? props.canon_arc_intro ?? '').trim();
    this.keywords = parseJsonArray(props.keywords ?? props.keywords_json, [])
      .map(k => String(k || '').trim())
      .filter(Boolean);
    this.isPlayableCanon = Boolean(props.isPlayableCanon ?? props.is_playable_canon ?? false);
    this.wikiUrl = String(props.wikiUrl ?? props.wiki_url ?? '').trim();
    this.sortOrder = Number(props.sortOrder ?? props.sort_order ?? 0) || 0;
  }

  static sanitizeExpressions(raw, { strict = false } = {}) {
    let source = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) return {};
      try {
        source = JSON.parse(trimmed);
      } catch {
        if (strict) throw new ValidationError('Invalid cast expressions JSON', 'expressions');
        return {};
      }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return {};
    }
    const clean = {};
    for (const [k, v] of Object.entries(source)) {
      const key = String(k || '').trim().toLowerCase();
      if (!ALLOWED_CAST_EXPRESSION_KEYS.has(key)) continue;
      const val = String(v || '').trim();
      if (!val) continue;
      if (!isSafeImageRef(val)) {
        if (strict) throw new ValidationError(`Invalid expression image URL for "${key}"`, 'expressions');
        continue;
      }
      clean[key] = val;
    }
    return clean;
  }

  validate() {
    if (!this.name) {
      throw new ValidationError('Cast member name is required', 'name');
    }
    if (this.name.length > 100) {
      throw new ValidationError('Cast member name too long (max 100 characters)', 'name');
    }
    if (!ALLOWED_ROLE_TIERS.has(this.roleTier)) {
      throw new ValidationError(`Invalid role tier: ${this.roleTier}`, 'roleTier');
    }
    if (this.avatar && !isSafeImageRef(this.avatar)) {
      throw new ValidationError('Invalid cast member avatar format', 'avatar');
    }
    this.expressions = StoryCastMember.sanitizeExpressions(this.expressions, { strict: true });
    if (this.wikiUrl) {
      if (this.wikiUrl.length > 1000 || !/^https?:\/\//i.test(this.wikiUrl)) {
        throw new ValidationError('Cast member wikiUrl must start with http:// or https:// and be <= 1000 characters', 'wikiUrl');
      }
    }
    return true;
  }

  static fromDatabaseRow(row) {
    if (!row) return null;
    return new StoryCastMember(row);
  }

  toJSON() {
    return {
      id: this.id,
      storyId: this.storyId,
      sourceCharacterId: this.sourceCharacterId,
      name: this.name,
      roleTier: this.roleTier,
      avatar: this.avatar,
      expressions: { ...this.expressions },
      appearance: this.appearance,
      personality: this.personality,
      motivation: this.motivation,
      frictionTrigger: this.frictionTrigger,
      speechStyle: this.speechStyle,
      canonArcIntro: this.canonArcIntro,
      keywords: [...this.keywords],
      isPlayableCanon: this.isPlayableCanon,
      wikiUrl: this.wikiUrl,
      sortOrder: this.sortOrder
    };
  }

  toDatabaseRow() {
    return {
      id: this.id,
      story_id: this.storyId,
      source_character_id: this.sourceCharacterId || null,
      name: this.name,
      role_tier: this.roleTier,
      avatar: this.avatar,
      expressions_json: JSON.stringify(this.expressions || {}),
      appearance: this.appearance,
      personality: this.personality,
      motivation: this.motivation,
      friction_trigger: this.frictionTrigger,
      speech_style: this.speechStyle,
      canon_arc_intro: this.canonArcIntro,
      keywords_json: JSON.stringify(this.keywords),
      is_playable_canon: this.isPlayableCanon ? 1 : 0,
      wiki_url: this.wikiUrl,
      sort_order: this.sortOrder
    };
  }
}

/**
 * StoryLorebookEntry Domain Entity (`story_lorebooks`)
 */
export class StoryLorebookEntry extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `lore_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`
    });
    this.storyId = String(props.storyId ?? props.story_id ?? '').trim();
    this.title = String(props.title || '').trim();
    this.category = String(props.category || 'lore').trim() || 'lore';
    this.keywords = parseJsonArray(props.keywords ?? props.keywords_json, [])
      .map(k => String(k || '').trim())
      .filter(Boolean);
    this.content = String(props.content || '').trim();
    const rawPriority = Number(props.priority ?? 5);
    this.priority = Number.isFinite(rawPriority) ? Math.max(1, Math.min(10, Math.round(rawPriority))) : 5;
    const rawCooldown = Number(props.cooldownTurns ?? props.cooldown_turns ?? 2);
    this.cooldownTurns = Number.isFinite(rawCooldown) ? Math.max(0, Math.round(rawCooldown)) : 2;
    this.arcScope = String(props.arcScope ?? props.arc_scope ?? '').trim();
  }

  static sanitizeExpressions(raw, { strict = false } = {}) {
    let source = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) return {};
      try {
        source = JSON.parse(trimmed);
      } catch {
        if (strict) throw new ValidationError('Invalid cast expressions JSON', 'expressions');
        return {};
      }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return {};
    }
    const clean = {};
    for (const [k, v] of Object.entries(source)) {
      const key = String(k || '').trim().toLowerCase();
      if (!ALLOWED_CAST_EXPRESSION_KEYS.has(key)) continue;
      const val = String(v || '').trim();
      if (!val) continue;
      if (!isSafeImageRef(val)) {
        if (strict) throw new ValidationError(`Invalid expression image URL for "${key}"`, 'expressions');
        continue;
      }
      clean[key] = val;
    }
    return clean;
  }

  validate() {
    if (!this.title) {
      throw new ValidationError('Lorebook entry title is required', 'title');
    }
    if (this.title.length > 120) {
      throw new ValidationError('Lorebook entry title too long (max 120 characters)', 'title');
    }
    if (!ALLOWED_LORE_CATEGORIES.has(this.category)) {
      throw new ValidationError(`Invalid lorebook category: ${this.category}`, 'category');
    }
    if (this.content.length > 800) {
      throw new ValidationError('Lorebook entry content too long (max 800 characters)', 'content');
    }
    return true;
  }

  static fromDatabaseRow(row) {
    if (!row) return null;
    return new StoryLorebookEntry(row);
  }

  toJSON() {
    return {
      id: this.id,
      storyId: this.storyId,
      title: this.title,
      category: this.category,
      keywords: [...this.keywords],
      content: this.content,
      priority: this.priority,
      cooldownTurns: this.cooldownTurns,
      arcScope: this.arcScope
    };
  }

  toDatabaseRow() {
    return {
      id: this.id,
      story_id: this.storyId,
      title: this.title,
      category: this.category,
      keywords_json: JSON.stringify(this.keywords),
      content: this.content,
      priority: this.priority,
      cooldown_turns: this.cooldownTurns,
      arc_scope: this.arcScope
    };
  }
}

/**
 * StoryMemory Domain Entity (`story_memories`)
 */
export class StoryMemory extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `smem_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: props.createdAt || props.created_at
    });
    this.storyId = String(props.storyId ?? props.story_id ?? '').trim();
    this.sessionId = String(props.sessionId ?? props.session_id ?? '').trim();
    this.kind = String(props.kind || 'event').trim() || 'event';
    this.content = String(props.content || '').trim();
  }

  static sanitizeExpressions(raw, { strict = false } = {}) {
    let source = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) return {};
      try {
        source = JSON.parse(trimmed);
      } catch {
        if (strict) throw new ValidationError('Invalid cast expressions JSON', 'expressions');
        return {};
      }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return {};
    }
    const clean = {};
    for (const [k, v] of Object.entries(source)) {
      const key = String(k || '').trim().toLowerCase();
      if (!ALLOWED_CAST_EXPRESSION_KEYS.has(key)) continue;
      const val = String(v || '').trim();
      if (!val) continue;
      if (!isSafeImageRef(val)) {
        if (strict) throw new ValidationError(`Invalid expression image URL for "${key}"`, 'expressions');
        continue;
      }
      clean[key] = val;
    }
    return clean;
  }

  validate() {
    if (!this.storyId) {
      throw new ValidationError('StoryMemory storyId is required', 'storyId');
    }
    if (!this.sessionId) {
      throw new ValidationError('StoryMemory sessionId is required', 'sessionId');
    }
    if (!ALLOWED_MEMORY_KINDS.has(this.kind)) {
      throw new ValidationError(`Invalid story memory kind: ${this.kind}`, 'kind');
    }
    if (!this.content) {
      throw new ValidationError('StoryMemory content is required', 'content');
    }
    if (this.content.length > 2000) {
      throw new ValidationError('StoryMemory content too long (max 2000 characters)', 'content');
    }
    return true;
  }

  static fromDatabaseRow(row) {
    if (!row) return null;
    return new StoryMemory(row);
  }

  toJSON() {
    return {
      id: this.id,
      storyId: this.storyId,
      sessionId: this.sessionId,
      kind: this.kind,
      content: this.content,
      createdAt: this.createdAt
    };
  }

  toDatabaseRow() {
    return {
      id: this.id,
      story_id: this.storyId,
      session_id: this.sessionId,
      kind: this.kind,
      content: this.content,
      created_at: this.createdAt
    };
  }
}

/**
 * Story Domain Entity (`stories`)
 */
export class Story extends BaseEntity {
  static isSafeImageRef = isSafeImageRef;

  constructor(props = {}) {
    super({
      id: props.id || `story_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: props.createdAt || props.created_at,
      updatedAt: props.updatedAt || props.updated_at
    });

    this.originType = String(props.originType ?? props.origin_type ?? 'original').trim() || 'original';
    this.title = String(props.title || '').trim();
    this.tagline = String(props.tagline || '').trim();
    this.coverImage = String(props.coverImage ?? props.cover_image ?? '').trim();
    this.wikiSourceUrl = String(props.wikiSourceUrl ?? props.wiki_source_url ?? '').trim();
    this.genreTags = parseJsonArray(props.genreTags ?? props.genre_tags ?? props.genre_tags_json, ['Roleplay'])
      .map(t => String(t || '').trim())
      .filter(Boolean);
    if (this.genreTags.length === 0) {
      this.genreTags = ['Roleplay'];
    }
    this.worldPremise = String(props.worldPremise ?? props.world_premise ?? '').trim();
    this.worldRules = String(props.worldRules ?? props.world_rules ?? '').trim();
    this.toneStyle = String(props.toneStyle ?? props.tone_style ?? '').trim();
    this.arcs = parseJsonArray(props.arcs ?? props.arcs_json, []);
    this.eventDeck = parseJsonArray(props.eventDeck ?? props.event_deck ?? props.event_deck_json, []);
    this.canonOverrides = parseJsonArray(props.canonOverrides ?? props.canon_overrides ?? props.canon_overrides_json, []);
    this.startingHooks = parseJsonArray(props.startingHooks ?? props.starting_hooks ?? props.starting_hooks_json, []);
    this.visibility = String(props.visibility ?? 'public').trim() || 'public';
    this.creator = String(props.creator || '@you').trim() || '@you';
    const rawOwner = props.ownerUserId ?? props.owner_user_id ?? null;
    this.ownerUserId = rawOwner ? String(rawOwner).trim() : null;
    this.interactions = Number(props.interactions ?? 0) || 0;
    this.likes = Number(props.likes ?? 0) || 0;

    this.cast = Array.isArray(props.cast)
      ? props.cast.map((c, idx) =>
          c instanceof StoryCastMember
            ? c
            : new StoryCastMember({ ...c, storyId: this.id, sortOrder: c?.sortOrder ?? c?.sort_order ?? idx })
        )
      : undefined;

    this.lorebooks = Array.isArray(props.lorebooks)
      ? props.lorebooks.map(l =>
          l instanceof StoryLorebookEntry ? l : new StoryLorebookEntry({ ...l, storyId: this.id })
        )
      : undefined;
  }

  canModify(user) {
    if (!user) return false;
    if (typeof user.isAdmin === 'function' && user.isAdmin()) return true;
    if (user.role === 'admin') return true;
    if (this.ownerUserId) {
      return Boolean(user.id && this.ownerUserId === user.id);
    }
    const creatorHandle = String(this.creator || '').trim().toLowerCase();
    const cleanHandle = creatorHandle.startsWith('@') ? creatorHandle.slice(1) : creatorHandle;
    if (RESERVED_USERNAMES.has(cleanHandle)) {
      return false;
    }
    if (creatorHandle && user.username && creatorHandle === `@${user.username.toLowerCase()}`) {
      return true;
    }
    return false;
  }

  static sanitizeExpressions(raw, { strict = false } = {}) {
    let source = raw;
    if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) return {};
      try {
        source = JSON.parse(trimmed);
      } catch {
        if (strict) throw new ValidationError('Invalid cast expressions JSON', 'expressions');
        return {};
      }
    }
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return {};
    }
    const clean = {};
    for (const [k, v] of Object.entries(source)) {
      const key = String(k || '').trim().toLowerCase();
      if (!ALLOWED_CAST_EXPRESSION_KEYS.has(key)) continue;
      const val = String(v || '').trim();
      if (!val) continue;
      if (!isSafeImageRef(val)) {
        if (strict) throw new ValidationError(`Invalid expression image URL for "${key}"`, 'expressions');
        continue;
      }
      clean[key] = val;
    }
    return clean;
  }

  validate() {
    if (!ALLOWED_ORIGIN_TYPES.has(this.originType)) {
      throw new ValidationError(`Invalid originType: ${this.originType}`, 'originType');
    }
    if (!this.title) {
      throw new ValidationError('Story title is required', 'title');
    }
    if (this.title.length > 120) {
      throw new ValidationError('Story title too long (max 120 characters)', 'title');
    }
    if (this.tagline.length > 300) {
      throw new ValidationError('Story tagline too long (max 300 characters)', 'tagline');
    }
    if (this.worldPremise.length > 10000) {
      throw new ValidationError('World premise too long (max 10000 characters)', 'worldPremise');
    }
    if (this.worldRules.length > 8000) {
      throw new ValidationError('World rules too long (max 8000 characters)', 'worldRules');
    }
    if (this.toneStyle.length > 1000) {
      throw new ValidationError('Tone style too long (max 1000 characters)', 'toneStyle');
    }
    if (this.coverImage && !isSafeImageRef(this.coverImage)) {
      throw new ValidationError('Invalid cover image format', 'coverImage');
    }
    if (this.wikiSourceUrl) {
      if (this.wikiSourceUrl.length > 1000 || !/^https?:\/\//i.test(this.wikiSourceUrl)) {
        throw new ValidationError('wikiSourceUrl must start with http:// or https:// and be <= 1000 characters', 'wikiSourceUrl');
      }
    }
    if (!ALLOWED_VISIBILITIES.has(this.visibility)) {
      throw new ValidationError(`Invalid visibility: ${this.visibility}`, 'visibility');
    }
    this.canonOverrides = sanitizeCanonOverrides(this.canonOverrides);
    return true;
  }

  static fromDatabaseRow(row, castRows = null, loreRows = null) {
    if (!row) return null;
    const story = new Story(row);
    if (Array.isArray(castRows)) {
      story.cast = castRows.map(r => (r instanceof StoryCastMember ? r : StoryCastMember.fromDatabaseRow(r)));
    }
    if (Array.isArray(loreRows)) {
      story.lorebooks = loreRows.map(r => (r instanceof StoryLorebookEntry ? r : StoryLorebookEntry.fromDatabaseRow(r)));
    }
    return story;
  }

  toJSON() {
    const out = {
      id: this.id,
      originType: this.originType,
      title: this.title,
      tagline: this.tagline,
      coverImage: this.coverImage,
      wikiSourceUrl: this.wikiSourceUrl,
      genreTags: [...this.genreTags],
      worldPremise: this.worldPremise,
      worldRules: this.worldRules,
      toneStyle: this.toneStyle,
      arcs: this.arcs,
      eventDeck: this.eventDeck,
      canonOverrides: this.canonOverrides,
      startingHooks: this.startingHooks,
      visibility: this.visibility,
      creator: this.creator,
      ownerUserId: this.ownerUserId,
      interactions: this.interactions,
      likes: this.likes,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt
    };
    if (Array.isArray(this.cast)) {
      out.cast = this.cast.map(c => c.toJSON());
    }
    if (Array.isArray(this.lorebooks)) {
      out.lorebooks = this.lorebooks.map(l => l.toJSON());
    }
    return out;
  }

  toDatabaseRow() {
    return {
      id: this.id,
      origin_type: this.originType,
      title: this.title,
      tagline: this.tagline,
      cover_image: this.coverImage,
      wiki_source_url: this.wikiSourceUrl,
      genre_tags_json: JSON.stringify(this.genreTags),
      world_premise: this.worldPremise,
      world_rules: this.worldRules,
      tone_style: this.toneStyle,
      arcs_json: JSON.stringify(this.arcs),
      event_deck_json: JSON.stringify(this.eventDeck),
      canon_overrides_json: JSON.stringify(this.canonOverrides),
      starting_hooks_json: JSON.stringify(this.startingHooks),
      visibility: this.visibility,
      creator: this.creator,
      owner_user_id: this.ownerUserId || null,
      interactions: this.interactions,
      likes: this.likes,
      created_at: this.createdAt,
      updated_at: this.updatedAt
    };
  }
}
