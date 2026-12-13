import { normalizeRelationshipStage } from '../../shared/domain/relationship-contract.js';
import crypto from 'node:crypto';
import { BaseEntity } from './BaseEntity.js';
import { ValidationError } from '../core/errors.js';

export const RELATIONSHIP_KEYS = ['affinity', 'trust', 'strain', 'relationshipStage', 'relationshipMood'];

export function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function parseNullableJsonObject(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return Object.keys(raw).length > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0
        ? parsed
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function parseJsonArray(raw) {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function snapshot(session) {
  return structuredClone(
    Object.fromEntries(
      [...RELATIONSHIP_KEYS, 'narrativeState'].map(k => [k, session?.[k] ?? (k === 'narrativeState' ? {} : null)])
    )
  );
}

export function textFingerprint(text) {
  return crypto
    .createHash('sha256')
    .update(String(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim())
    .digest('hex');
}

export const memoryKey = item => textFingerprint(`${item.kind}:${item.content}`);

export function activeMemories(state = {}) {
  const forgotten = new Set(state.forgottenMemoryKeys || []);
  return (state.memories || []).filter(item => !forgotten.has(memoryKey(item)));
}

/**
 * MessageVariant Domain Entity Class
 * Represents a single swipeable response alternative within a ChatMessage.
 */
export class MessageVariant extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `var_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      createdAt: props.createdAt || props.created_at
    });
    this.messageId = props.messageId || props.message_id || '';
    this.variantIndex = Number(props.variantIndex ?? props.variant_index ?? 0);
    this.text = props.text || '';
    this.metadata = parseJsonObject(props.metadata ?? props.metadata_json);
    this.storyState = parseNullableJsonObject(props.storyState ?? props.story_state ?? props.story_state_json);
    this.storyMemories = parseJsonArray(props.storyMemories ?? props.story_memories ?? props.story_memories_json);
  }

  hasStorySnapshot() {
    return Boolean(this.storyState && typeof this.storyState === 'object' && Object.keys(this.storyState).length > 0);
  }

  static fromDatabaseRow(row) {
    if (!row) return null;
    return new MessageVariant({
      id: row.id,
      messageId: row.message_id,
      variantIndex: row.variant_index,
      text: row.text,
      metadata_json: row.metadata_json,
      story_state_json: row.story_state_json,
      story_memories_json: row.story_memories_json,
      createdAt: row.created_at
    });
  }

  toJSON() {
    return {
      id: this.id,
      text: this.text,
      createdAt: this.createdAt,
      ...(this.metadata && Object.keys(this.metadata).length > 0 ? { metadata: this.metadata } : {}),
      ...(this.storyState ? { storyState: this.storyState } : {}),
      ...(Array.isArray(this.storyMemories) && this.storyMemories.length > 0 ? { storyMemories: this.storyMemories } : {})
    };
  }
}

/**
 * ChatMessage Domain Entity Class (Composition of MessageVariants)
 */
export class ChatMessage extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      createdAt: props.createdAt || props.created_at
    });
    this.sessionId = props.sessionId || props.session_id || '';
    this.role = props.role || 'model';
    this.content = props.content || '';
    this.selectedVariantIndex = Number(props.selectedVariantIndex ?? props.selected_variant_index ?? 0);
    this.isPinned = Boolean(props.isPinned ?? props.is_pinned ?? false);
    this.rating = Number(props.rating ?? 0);
    this.position = Number(props.position ?? 0);
    this.metadata = parseJsonObject(props.metadata ?? props.metadata_json);

    const rawVariants = Array.isArray(props.variants) && props.variants.length > 0
      ? props.variants
      : [{ id: `${this.id}_v1`, text: this.content, metadata: this.metadata, createdAt: this.createdAt }];

    this.variants = rawVariants.map((v, idx) =>
      v instanceof MessageVariant
        ? v
        : new MessageVariant({
            id: v.id || `${this.id}_v${idx + 1}`,
            messageId: this.id,
            variantIndex: idx,
            text: v.text ?? this.content,
            metadata: v.metadata ?? v.metadata_json,
            storyState: v.storyState ?? v.story_state ?? v.story_state_json,
            storyMemories: v.storyMemories ?? v.story_memories ?? v.story_memories_json,
            createdAt: v.createdAt || this.createdAt
          })
    );
  }

  /**
   * Add a newly regenerated swipe variant and select it
   */
  addVariant(text, snapshotProps = {}) {
    const newVar = new MessageVariant({
      id: `${this.id}_v_${crypto.randomBytes(8).toString('hex')}`,
      messageId: this.id,
      variantIndex: this.variants.length,
      text,
      metadata: snapshotProps?.metadata,
      storyState: snapshotProps?.storyState,
      storyMemories: snapshotProps?.storyMemories,
      createdAt: snapshotProps?.createdAt || new Date().toISOString()
    });
    this.variants.push(newVar);
    this.selectedVariantIndex = this.variants.length - 1;
    this.content = text;
    if (snapshotProps?.metadata && typeof snapshotProps.metadata === 'object' && !Array.isArray(snapshotProps.metadata)) {
      this.metadata = structuredClone(snapshotProps.metadata);
    }
    return newVar;
  }

  /**
   * Switch active swipe variant index
   */
  selectVariant(index) {
    if (index >= 0 && index < this.variants.length) {
      const selected = this.variants[index];
      this.selectedVariantIndex = index;
      this.content = selected.text;
      if (selected.hasStorySnapshot() || (selected.metadata && Object.keys(selected.metadata).length > 0)) {
        this.metadata = structuredClone(selected.metadata || {});
      }
      return selected;
    }
    return null;
  }

  /**
   * Retrieve the text of the active swipe variant, falling back to content
   */
  getSelectedText() {
    return (this.variants && this.variants[this.selectedVariantIndex]?.text) || this.content;
  }

  /**
   * Edit the active message content in place
   */
  updateContent(newText) {
    this.content = newText.trim();
    if (this.variants[this.selectedVariantIndex]) {
      this.variants[this.selectedVariantIndex].text = this.content;
    }
  }

  static fromDatabaseRow(row, variantRows = []) {
    if (!row) return null;
    const variants = variantRows.map(v => MessageVariant.fromDatabaseRow(v));
    return new ChatMessage({
      id: row.id,
      sessionId: row.session_id,
      role: row.role,
      content: row.content,
      selectedVariantIndex: row.selected_variant_index,
      isPinned: Boolean(row.is_pinned),
      rating: row.rating,
      position: row.position,
      metadata: parseJsonObject(row.metadata_json),
      createdAt: row.created_at,
      variants
    });
  }

  toJSON() {
    return {
      id: this.id,
      role: this.role,
      content: this.content,
      selectedVariantIndex: this.selectedVariantIndex,
      isPinned: this.isPinned,
      rating: this.rating,
      metadata: this.metadata,
      createdAt: this.createdAt,
      variants: this.variants.map(v => v.toJSON())
    };
  }
}

/**
 * ChatSession Domain Entity Class (Aggregation of ChatMessages)
 */
export class ChatSession extends BaseEntity {
  constructor(props = {}) {
    super({
      id: props.id || `chat_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: props.createdAt || props.created_at,
      updatedAt: props.updatedAt || props.updated_at
    });
    this.userId = props.userId || props.user_id || null;
    const rawMode = String(props.mode ?? 'character').trim();
    this.mode = rawMode || 'character';
    const rawCharId = props.characterId ?? props.character_id ?? null;
    const rawStoryId = props.storyId ?? props.story_id ?? null;
    this.storyId = rawStoryId ? String(rawStoryId).trim() : null;
    this.characterId = this.mode === 'story' ? null : (rawCharId ? String(rawCharId).trim() : null);
    this.storyConfig = parseJsonObject(props.storyConfig ?? props.story_config ?? props.story_config_json);
    this.personaId = props.personaId || props.persona_id || 'persona_default';
    this.title = props.title || 'Chat';
    this.provider = props.provider || 'gemini';
    this.affinity = Number(props.affinity ?? 0);
    this.trust = Number(props.trust ?? this.affinity);
    this.strain = Number(props.strain ?? 0);
    this.relationshipStage = normalizeRelationshipStage(props.relationshipStage || props.relationship_stage);
    this.revision = Number.isInteger(props.revision) ? props.revision : null;
    this.narrativeState = props.narrativeState || {};
    this.relationshipMood = props.relationshipMood || props.relationship_mood || 'Calm';
    this.voiceIdOverride = (props.voiceIdOverride || props.voice_id_override || '').trim();
    this.voiceNameOverride = (props.voiceNameOverride || props.voice_name_override || '').trim();
    this.messages = Array.isArray(props.messages)
      ? props.messages.map((m, idx) =>
          m instanceof ChatMessage ? m : new ChatMessage({ ...m, sessionId: this.id, position: idx })
        )
      : [];
  }

  validate() {
    if (this.mode !== 'character' && this.mode !== 'story') {
      throw new ValidationError(`Invalid session mode: ${this.mode}`, 'mode');
    }
    if (this.mode === 'character' && !this.characterId) {
      throw new ValidationError('characterId is required for character chat sessions', 'characterId');
    }
    if (this.mode === 'story' && !this.storyId) {
      throw new ValidationError('storyId is required for story chat sessions', 'storyId');
    }
    return true;
  }

  addMessage(msgProps) {
    const msg = msgProps instanceof ChatMessage
      ? msgProps
      : new ChatMessage({ ...msgProps, sessionId: this.id, position: this.messages.length });
    this.messages.push(msg);
    this.touch();
    return msg;
  }

  getPinnedMessages() {
    return this.messages.filter(m => m.isPinned);
  }

  getLastModelMessage() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === 'model') return this.messages[i];
    }
    return null;
  }

  snapshotState() {
    return snapshot(this);
  }

  rewindToMessage(messageId) {
    const idx = this.messages.findIndex(m => m.id === messageId);
    if (idx === -1) return false;
    this.messages = this.messages.slice(0, idx + 1);
    this.touch();
    return true;
  }

  static fromDatabaseRow(row, messages = []) {
    if (!row) return null;
    return new ChatSession({
      id: row.id,
      userId: row.user_id || null,
      characterId: row.character_id || null,
      mode: row.mode || 'character',
      storyId: row.story_id || null,
      storyConfig: row.story_config_json,
      personaId: row.persona_id || 'persona_default',
      title: row.title,
      provider: row.provider || 'gemini',
      affinity: row.affinity,
      trust: row.trust,
      strain: row.strain,
      revision: Number(row.revision ?? 0),
      narrativeState: JSON.parse(row.narrative_state || '{}'),
      relationshipStage: row.relationship_stage,
      relationshipMood: row.relationship_mood,
      voiceIdOverride: row.voice_id_override,
      voiceNameOverride: row.voice_name_override,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messages
    });
  }

  toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      characterId: this.characterId,
      mode: this.mode,
      storyId: this.storyId,
      storyConfig: this.storyConfig,
      directorEffort: this.storyConfig?.directorEffort || (this.mode === 'story' ? 'medium' : 'low'),
      personaId: this.personaId,
      title: this.title,
      provider: this.provider,
      affinity: this.affinity,
      trust: this.trust,
      strain: this.strain,
      relationshipStage: this.relationshipStage,
      relationshipMood: this.relationshipMood,
      voice_id_override: this.voiceIdOverride,
      voiceIdOverride: this.voiceIdOverride,
      voice_name_override: this.voiceNameOverride,
      voiceNameOverride: this.voiceNameOverride,
      revision: this.revision,
      narrativeState: this.narrativeState,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      messages: this.messages.map(m => m.toJSON())
    };
  }
}
