import {
  RELATIONSHIP_KEYS,
  snapshot,
  textFingerprint,
  memoryKey,
  activeMemories
} from '../models/ChatSession.js';
import {
  characterRepository,
  chatSessionRepository,
  personaRepository,
  storyRepository
} from '../repositories/index.js';
import { aiOrchestrator, enforceProviderAccess } from '../ai/index.js';
import { normalizeReasoningLevel } from '../ai/providers/colabGlm.js';
import { memoryService } from './memory.service.js';
import { appraisalService } from './appraisal.service.js';
import { relationshipService } from './relationship.service.js';
import { responsePreferencesService } from './response-preferences.service.js';
import { storyDirectorService } from './story-director.service.js';
import { ValidationError, NotFoundError } from '../core/errors.js';
import { config } from '../config/index.js';
import { normalizeProviderName, resolveProviderForCharacter } from '../ai/providerSelection.js';
import { RELATIONSHIP_MOODS, normalizeRelationshipStage } from '../../shared/domain/relationship-contract.js';
import {
  prepareNarrativeState,
  narrativeContext,
  prepareResponseContext,
  buildNewCharacterSession
} from './chat-turn/turn-context.js';
import { executeCharacterTurn } from './chat-turn/direct-turn-executor.js';
import { executeStoryTurn } from './chat-turn/story-turn-executor.js';

export {
  RELATIONSHIP_KEYS,
  snapshot,
  textFingerprint,
  memoryKey,
  activeMemories,
  prepareNarrativeState,
  narrativeContext,
  prepareResponseContext
};

/**
 * Facade coordinating character and interactive story chat turns, message edits,
 * timeline rewinds, relationship overrides, and session state memories.
 */
export class ChatTurnPipeline {
  constructor({
    sessionsRepo = chatSessionRepository,
    charsRepo = characterRepository,
    personasRepo = personaRepository,
    storiesRepo = storyRepository,
    storyDirector = storyDirectorService,
    memoryService: memService = memoryService,
    ai = aiOrchestrator,
    relationshipService: relService = relationshipService,
    appraiser = appraisalService,
    preferencesService = responsePreferencesService,
    scheduleBackground = (fn) => setImmediate(fn)
  } = {}) {
    this.sessionsRepo = sessionsRepo;
    this.charsRepo = charsRepo;
    this.personasRepo = personasRepo;
    this.storiesRepo = storiesRepo;
    this.storyDirector = storyDirector;
    this.memoryService = memService;
    this.ai = ai;
    this.relationshipService = relService;
    this.appraiser = appraiser;
    this.preferencesService = preferencesService;
    this.scheduleBackground = scheduleBackground;
  }

  async prepareTurnContext(args) {
    return await prepareResponseContext({
      appraiser: this.appraiser,
      relationships: this.relationshipService,
      preferences: this.preferencesService,
      ...args
    });
  }

  async createSession({ userId = null, user = null, characterId, personaId = null, provider: requestedProvider, title = '' }) {
    const provider = requestedProvider === undefined ? undefined : normalizeProviderName(requestedProvider);
    if (!characterId) {
      throw new ValidationError('characterId is required', 'characterId');
    }

    const [character, activePersona] = await Promise.all([
      this.charsRepo.findById(characterId),
      personaId ? this.personasRepo.findById(personaId, userId) : this.personasRepo.findDefault(userId)
    ]);

    if (!character) {
      throw new NotFoundError('Character not found');
    }

    const resolvedProvider = enforceProviderAccess(resolveProviderForCharacter(character, provider), user);
    const { session, initialEvent } = buildNewCharacterSession(
      character,
      activePersona ? activePersona.id : 'persona_default',
      resolvedProvider,
      title,
      userId
    );

    await this.sessionsRepo.save(session, null, { events: [initialEvent] });
    return session;
  }

  async executeTurn(input, { onReady, onToken, onThought, onDirector } = {}) {
    const {
      user = null,
      userId = user?.id ?? null,
      charId,
      storyId,
      sessionId,
      provider: requestedProvider,
      reasoningLevel: rawReasoningLevel,
      autoPlay = false
    } = input;

    const provider = requestedProvider === undefined ? undefined : normalizeProviderName(requestedProvider);
    const reasoningLevel = normalizeReasoningLevel(rawReasoningLevel);

    const sessionById = sessionId ? await this.sessionsRepo.findById(sessionId, userId) : null;
    if (sessionId && !sessionById) {
      throw new NotFoundError('Chat session not found');
    }

    const isStoryMode = Boolean(
      (sessionById && (sessionById.mode === 'story' || (!sessionById.characterId && sessionById.storyId))) ||
      (!charId && storyId)
    );

    if (isStoryMode) {
      return await executeStoryTurn(
        this,
        {
          ...input,
          user,
          userId,
          storyId: storyId || sessionById?.storyId || null,
          sessionId,
          provider,
          reasoningLevel,
          autoPlay: Boolean(autoPlay)
        },
        sessionById,
        { onReady, onToken, onThought, onDirector }
      );
    }

    return await executeCharacterTurn(
      this,
      { ...input, user, userId },
      { sessionById, provider, reasoningLevel, onReady, onToken, onThought }
    );
  }

  async updateMessage({ userId = null, sessionId, messageId, content, selectedVariantIndex, isPinned, rating }) {
    const session = await this.sessionsRepo.findById(sessionId, userId);
    if (!session) {
      throw new NotFoundError('Chat session not found');
    }

    const msg = session.messages.find(m => m.id === messageId);
    if (!msg) {
      throw new NotFoundError('Message not found');
    }

    const updateFields = {};
    const hasContentEdit = typeof content === 'string' && content.trim().length > 0;
    const isStorySession = Boolean(session.mode === 'story' || (!session.characterId && session.storyId));
    const hasVariantSwipe = typeof selectedVariantIndex === 'number';
    const previousVariant = hasVariantSwipe ? (msg.variants[msg.selectedVariantIndex] || null) : null;
    let selectedVariant = null;

    if (hasVariantSwipe) {
      selectedVariant = msg.selectVariant(selectedVariantIndex);
      updateFields.selectedVariantIndex = msg.selectedVariantIndex;
      updateFields.content = msg.content;
    }
    if (hasContentEdit) {
      if (content.length > config.MAX_MESSAGE_LENGTH) {
        throw new ValidationError(`Message content too long (max ${config.MAX_MESSAGE_LENGTH} characters)`, 'content');
      }
      msg.updateContent(content);
      updateFields.content = msg.content;
    }
    if (typeof isPinned === 'boolean') {
      msg.isPinned = isPinned;
      updateFields.isPinned = isPinned;
    }
    if (typeof rating === 'number' && rating >= 0 && rating <= 4) {
      msg.rating = rating;
      updateFields.rating = rating;
    }

    session.touch();
    let stateOptions = { syncVariantText: hasContentEdit };
    if (hasContentEdit) {
      const position = session.messages.indexOf(msg);
      const restored = await this.sessionsRepo.restoreStateAt(session, msg.role === 'user' ? position - 1 : position);
      stateOptions = { ...restored, syncVariantText: true };
    } else if (isStorySession && hasVariantSwipe && selectedVariant?.hasStorySnapshot?.()) {
      updateFields.metadata = msg.metadata;

      const msgPosition = session.messages.indexOf(msg);
      const lastModelIdx = session.messages.map(m => m.role).lastIndexOf('model');
      const isLatestModelMsg = msgPosition === lastModelIdx;
      const selectedStoryState = structuredClone(selectedVariant.storyState);

      if (isLatestModelMsg) {
        session.narrativeState = {
          ...(session.narrativeState || {}),
          story: selectedStoryState,
          lastChange: selectedVariant.metadata?.directorBeat?.label || session.narrativeState?.lastChange || 'Switched story variant.'
        };
      }

      const eventAfterState = isLatestModelMsg
        ? snapshot(session)
        : {
            ...snapshot(session),
            narrativeState: {
              ...(session.narrativeState || {}),
              story: selectedStoryState
            }
          };

      const previousMemories = [];
      for (const variant of (Array.isArray(msg.variants) ? msg.variants : [])) {
        if (variant !== selectedVariant && Array.isArray(variant?.storyMemories) && variant.storyMemories.length > 0) {
          previousMemories.push(...variant.storyMemories);
        }
      }
      if (previousMemories.length === 0 && previousVariant && previousVariant !== selectedVariant && Array.isArray(previousVariant.storyMemories)) {
        previousMemories.push(...previousVariant.storyMemories);
      }

      stateOptions = {
        syncVariantText: false,
        updateStateEvent: {
          messageId: msg.id,
          position: msgPosition,
          kind: 'turn',
          before: snapshot(session),
          after: eventAfterState
        },
        replaceTurnStoryMemories: {
          storyId: session.storyId,
          previousMemories,
          nextMemories: Array.isArray(selectedVariant.storyMemories) ? selectedVariant.storyMemories : []
        }
      };
    }

    await this.sessionsRepo.updateMessageFields(sessionId, messageId, updateFields, session, stateOptions);

    return {
      message: msg.toJSON(),
      session: session.toJSON()
    };
  }

  async rewindSession({ userId = null, sessionId, messageId }) {
    const session = await this.sessionsRepo.findById(sessionId, userId);
    if (!session) {
      throw new NotFoundError('Chat session not found');
    }

    if (!session.rewindToMessage(messageId)) {
      throw new NotFoundError('Target message not found in session');
    }

    const stateOptions = await this.sessionsRepo.restoreStateAt(session, session.messages.length - 1);
    await this.sessionsRepo.save(session, null, stateOptions);
    return session.toJSON();
  }

  async updateRelationship({ userId = null, sessionId, affinity, trust, strain, relationshipStage, relationshipMood }) {
    const session = await this.sessionsRepo.findById(sessionId, userId);
    if (!session) {
      throw new NotFoundError('Chat session not found');
    }

    for (const value of [affinity, trust, strain]) {
      if (value !== undefined && !Number.isFinite(value)) {
        throw new ValidationError('Relationship scores must be finite numbers');
      }
    }
    if (relationshipStage !== undefined && typeof relationshipStage !== 'string') {
      throw new ValidationError('Relationship stage must be a string');
    }
    if (relationshipMood !== undefined && typeof relationshipMood !== 'string') {
      throw new ValidationError('Relationship mood must be a string');
    }
    if (relationshipMood && !RELATIONSHIP_MOODS.includes(relationshipMood)) {
      throw new ValidationError('Unknown relationship mood');
    }
    if (relationshipStage && normalizeRelationshipStage(relationshipStage) === 'Stranger / Neutral' && relationshipStage !== 'Stranger / Neutral') {
      throw new ValidationError('Unknown relationship stage');
    }

    const before = snapshot(session);
    const targetAffinity = typeof affinity === 'number' ? Math.max(-100, Math.min(100, affinity)) : session.affinity;
    const targetTrust = typeof trust === 'number' ? Math.max(-100, Math.min(100, trust)) : session.trust;
    const targetStrain = typeof strain === 'number' ? Math.max(0, Math.min(100, strain)) : session.strain;
    const targetMood = typeof relationshipMood === 'string' && relationshipMood.trim() ? relationshipMood.trim() : session.relationshipMood;

    let targetStage = typeof relationshipStage === 'string' && relationshipStage.trim() ? normalizeRelationshipStage(relationshipStage.trim()) : null;
    if (!targetStage) {
      const character = session.characterId ? await this.charsRepo.findById(session.characterId) : null;
      targetStage = this.relationshipService.resolveStage({
        affinity: targetAffinity,
        trust: targetTrust,
        strain: targetStrain,
        mood: targetMood,
        character: character || {},
        currentStage: session.relationshipStage
      });
    }

    const updatedState = {
      affinity: targetAffinity,
      trust: targetTrust,
      strain: targetStrain,
      relationshipStage: targetStage,
      relationshipMood: targetMood
    };

    Object.assign(session, updatedState);
    session.narrativeState = {
      ...session.narrativeState,
      lastChange: 'Relationship adjusted by Director.',
      emotion: { mood: targetMood, intensity: 0.5, cause: 'Director override' }
    };

    const event = {
      kind: 'director',
      position: Math.max(0, session.messages.length - 1),
      messageId: session.messages.at(-1)?.id || null,
      before
    };
    await this.sessionsRepo.updateRelationshipState(sessionId, updatedState, session, { events: [event] });

    return {
      success: true,
      relationship: updatedState,
      session: session.toJSON()
    };
  }

  listSessionStateMemories(session) {
    if (!session) return [];
    return activeMemories(session.narrativeState).map(item => ({
      ...item,
      id: `state:${session.id}:${memoryKey(item)}`,
      characterId: session.characterId,
      sessionId: session.id,
      source: item.kind,
      visibility: 'session'
    }));
  }

  async forgetStateMemory({ userId = null, sessionId, memoryKey: key }) {
    const session = await this.sessionsRepo.findById(sessionId, userId);
    if (!session || !activeMemories(session.narrativeState).some(m => memoryKey(m) === key)) {
      throw new NotFoundError('Memory not found');
    }
    const before = snapshot(session);
    session.narrativeState.forgottenMemoryKeys = [...new Set([...(session.narrativeState.forgottenMemoryKeys || []), key])];
    session.narrativeState.memories = activeMemories(session.narrativeState);
    const event = {
      kind: 'forget',
      position: session.messages.length - 1,
      messageId: session.messages.at(-1)?.id || null,
      before
    };
    await this.sessionsRepo.updateRelationshipState(sessionId, {}, session, {
      invalidateSummary: true,
      events: [event]
    });
    return { success: true, deletedId: `state:${sessionId}:${key}` };
  }
}

export const chatTurnPipeline = new ChatTurnPipeline();
