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
import {
  storyDirectorService,
  normalizeDirectorEffort,
  resolveDirectorEffort
} from './story-director.service.js';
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

  async createSession({ userId = null, user = null, characterId, personaId = null, provider: requestedProvider, title = '', directorEffort: rawDirectorEffort }) {
    const provider = requestedProvider === undefined ? undefined : normalizeProviderName(requestedProvider);
    const directorEffort = normalizeDirectorEffort(rawDirectorEffort, { defaultValue: 'low', strict: true });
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
    session.storyConfig = { ...(session.storyConfig || {}), directorEffort };

    await this.sessionsRepo.save(session, null, { events: [initialEvent] });
    return session;
  }

  async executeTurn(input, { onReady, onToken, onThought, onDirector, signal } = {}) {
    const {
      user = null,
      userId = user?.id ?? null,
      charId,
      storyId,
      sessionId,
      personaId,
      message,
      provider: requestedProvider,
      reasoningLevel: rawReasoningLevel,
      directorEffort: rawDirectorEffort,
      autoPlay = false
    } = input;

    const provider = requestedProvider === undefined ? undefined : normalizeProviderName(requestedProvider);
    const reasoningLevel = normalizeReasoningLevel(rawReasoningLevel);
    const hasExplicitDirectorEffort = rawDirectorEffort !== undefined && rawDirectorEffort !== null && rawDirectorEffort !== '';
    const validatedDirectorEffort = hasExplicitDirectorEffort
      ? normalizeDirectorEffort(rawDirectorEffort, { strict: true })
      : undefined;

    const isSlashCommand = typeof message === 'string' && message.trim().startsWith('/update ');
    const preloadCharacterMode = typeof charId === 'string' && charId.length > 0 && !isSlashCommand;
    const preloadStoryMode = Boolean(!charId && storyId);
    const canPreloadPersona = Boolean(personaId && !isSlashCommand);
    const canPreloadContextMemories = Boolean(
      preloadCharacterMode &&
      sessionId &&
      typeof this.memoryService?.preloadContextMemories === 'function'
    );

    const canPreloadStoryPrefs = Boolean(
      preloadStoryMode &&
      userId &&
      typeof this.preferencesService?.loadUserRows === 'function'
    );

    const [
      sessionRes,
      charRes,
      storySummaryRes,
      contextMemoriesRes,
      storyRes,
      storyMemoriesRes,
      storyChronicleRes,
      personaRes,
      storyPreferenceRowsRes
    ] = await Promise.allSettled([
      sessionId ? this.sessionsRepo.findById(sessionId, userId) : Promise.resolve(null),
      preloadCharacterMode ? this.charsRepo.findById(charId) : Promise.resolve(undefined),
      (preloadCharacterMode && sessionId) ? this.memoryService.getSessionStorySummary(sessionId) : Promise.resolve(undefined),
      canPreloadContextMemories ? this.memoryService.preloadContextMemories(charId, sessionId) : Promise.resolve(undefined),
      preloadStoryMode ? this.storiesRepo.findById(storyId) : Promise.resolve(undefined),
      (preloadStoryMode && sessionId)
        ? (typeof this.storiesRepo?.getStoryMemories === 'function'
            ? this.storiesRepo.getStoryMemories(sessionId, { excludeKinds: ['chronicle'], limit: 200 })
            : this.storiesRepo.findMemoriesBySession(sessionId, 10))
        : Promise.resolve(undefined),
      (preloadStoryMode && sessionId && typeof this.memoryService?.getStoryChronicle === 'function')
        ? this.memoryService.getStoryChronicle(sessionId, this.storiesRepo)
        : Promise.resolve(undefined),
      canPreloadPersona ? this.personasRepo.findById(personaId, userId) : Promise.resolve(undefined),
      canPreloadStoryPrefs ? this.preferencesService.loadUserRows({ userId }) : Promise.resolve(undefined)
    ]);

    if (sessionRes.status === 'rejected') {
      throw sessionRes.reason;
    }
    const sessionById = sessionRes.value;
    if (sessionId && !sessionById) {
      throw new NotFoundError('Chat session not found');
    }

    const isStoryMode = Boolean(
      (sessionById && (sessionById.mode === 'story' || (!sessionById.characterId && sessionById.storyId))) ||
      (!charId && storyId)
    );

    const effectiveDirectorEffort = resolveDirectorEffort(
      validatedDirectorEffort,
      sessionById,
      { mode: isStoryMode ? 'story' : 'character' }
    );

    if (isStoryMode) {
      const preloadedStory = {
        story: preloadStoryMode && storyRes.status === 'fulfilled' ? storyRes.value : undefined,
        storyError: preloadStoryMode && storyRes.status === 'rejected' ? storyRes.reason : null,
        storyId: preloadStoryMode ? storyId : null,
        storyMemories: preloadStoryMode && sessionId && storyMemoriesRes.status === 'fulfilled' ? storyMemoriesRes.value : undefined,
        storyMemoriesError: preloadStoryMode && sessionId && storyMemoriesRes.status === 'rejected' ? storyMemoriesRes.reason : null,
        storyChronicle: preloadStoryMode && sessionId && storyChronicleRes.status === 'fulfilled' ? storyChronicleRes.value : undefined,
        sessionId: sessionId || null,
        persona: canPreloadPersona && personaRes.status === 'fulfilled' ? personaRes.value : undefined,
        personaError: canPreloadPersona && personaRes.status === 'rejected' ? personaRes.reason : null,
        storyPreferenceRows: canPreloadStoryPrefs && storyPreferenceRowsRes.status === 'fulfilled' ? storyPreferenceRowsRes.value : undefined,
        storyPreferenceRowsError: canPreloadStoryPrefs && storyPreferenceRowsRes.status === 'rejected' ? storyPreferenceRowsRes.reason : null
      };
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
          directorEffort: effectiveDirectorEffort,
          directorEffortExplicit: hasExplicitDirectorEffort,
          autoPlay: Boolean(autoPlay)
        },
        sessionById,
        { onReady, onToken, onThought, onDirector, signal, preloaded: preloadedStory }
      );
    }

    const preloadedCharacter = {
      character: preloadCharacterMode && charRes.status === 'fulfilled' ? charRes.value : undefined,
      characterError: preloadCharacterMode && charRes.status === 'rejected' ? charRes.reason : null,
      charId: preloadCharacterMode ? charId : null,
      storySummary: preloadCharacterMode && sessionId && storySummaryRes.status === 'fulfilled' ? storySummaryRes.value : undefined,
      storySummaryError: preloadCharacterMode && sessionId && storySummaryRes.status === 'rejected' ? storySummaryRes.reason : null,
      contextMemories: canPreloadContextMemories && contextMemoriesRes.status === 'fulfilled' ? contextMemoriesRes.value : undefined,
      contextMemoriesError: canPreloadContextMemories && contextMemoriesRes.status === 'rejected' ? contextMemoriesRes.reason : null,
      sessionId: sessionId || null,
      persona: canPreloadPersona && personaRes.status === 'fulfilled' ? personaRes.value : undefined,
      personaError: canPreloadPersona && personaRes.status === 'rejected' ? personaRes.reason : null
    };

    return await executeCharacterTurn(
      this,
      {
        ...input,
        user,
        userId,
        directorEffort: effectiveDirectorEffort,
        directorEffortExplicit: hasExplicitDirectorEffort
      },
      { sessionById, provider, reasoningLevel, directorEffort: effectiveDirectorEffort, onReady, onToken, onThought, onDirector, signal, preloaded: preloadedCharacter }
    );
  }

  async updateMessage({ userId = null, sessionId, messageId, content, selectedVariantIndex, isPinned, rating }) {
    const session = typeof this.sessionsRepo.findMetaById === 'function'
      ? await this.sessionsRepo.findMetaById(sessionId, userId)
      : await this.sessionsRepo.findById(sessionId, userId);
    if (!session) {
      throw new NotFoundError('Chat session not found');
    }

    const usedTargetedLookup = typeof this.sessionsRepo.findMessageById === 'function';
    const msg = usedTargetedLookup
      ? await this.sessionsRepo.findMessageById(sessionId, messageId)
      : session.messages.find(m => m.id === messageId);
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
    let didReconcileStoryVariant = false;
    if (hasContentEdit) {
      const position = usedTargetedLookup ? msg.position : session.messages.indexOf(msg);
      const restored = await this.sessionsRepo.restoreStateAt(session, msg.role === 'user' ? position - 1 : position);
      if (session.narrativeState && typeof session.narrativeState === 'object') {
        delete session.narrativeState.directorPreplan;
        if (session.narrativeState.story && typeof session.narrativeState.story === 'object') {
          delete session.narrativeState.story.preplannedBeat;
        }
      }
      stateOptions = { ...restored, syncVariantText: true };
    } else if (isStorySession && hasVariantSwipe && selectedVariant?.hasStorySnapshot?.()) {
      didReconcileStoryVariant = true;
      updateFields.metadata = msg.metadata;

      const msgPosition = usedTargetedLookup ? Number(msg.position ?? 0) : session.messages.indexOf(msg);
      let isLatestModelMsg = false;
      if (usedTargetedLookup) {
        if (typeof this.sessionsRepo.findLastModelMessagePosition === 'function') {
          const lastModel = await this.sessionsRepo.findLastModelMessagePosition(sessionId);
          isLatestModelMsg = lastModel.messageId === msg.id || lastModel.position === msgPosition;
        } else if (typeof this.sessionsRepo.findLastMessagePosition === 'function') {
          const lastMsg = await this.sessionsRepo.findLastMessagePosition(sessionId);
          isLatestModelMsg = lastMsg.messageId === msg.id || lastMsg.position === msgPosition;
        }
      } else {
        const lastModelIdx = session.messages.map(m => m.role).lastIndexOf('model');
        isLatestModelMsg = msgPosition === lastModelIdx;
      }
      const selectedStoryState = structuredClone(selectedVariant.storyState);

      if (isLatestModelMsg) {
        const nextNarrativeState = {
          ...(session.narrativeState || {}),
          story: selectedStoryState,
          lastChange: selectedVariant.metadata?.directorBeat?.label || session.narrativeState?.lastChange || 'Switched story variant.'
        };
        delete nextNarrativeState.directorPreplan;
        session.narrativeState = nextNarrativeState;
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

    const response = {
      sessionId: session.id,
      message: msg.toJSON(),
      revision: session.revision,
      updatedAt: session.updatedAt
    };
    if (hasContentEdit) {
      response.relationship = {
        affinity: session.affinity,
        trust: session.trust,
        strain: session.strain,
        relationshipStage: session.relationshipStage,
        relationshipMood: session.relationshipMood
      };
      response.narrativeState = session.narrativeState;
    } else if (didReconcileStoryVariant || (isStorySession && hasVariantSwipe)) {
      response.narrativeState = session.narrativeState;
    }
    return response;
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
    if (session.narrativeState && typeof session.narrativeState === 'object') {
      delete session.narrativeState.directorPreplan;
      if (session.narrativeState.story && typeof session.narrativeState.story === 'object') {
        delete session.narrativeState.story.preplannedBeat;
      }
    }
    await this.sessionsRepo.save(session, null, stateOptions);
    return session.toJSON();
  }

  async updateRelationship({ userId = null, sessionId, affinity, trust, strain, relationshipStage, relationshipMood }) {
    const session = typeof this.sessionsRepo.findMetaById === 'function'
      ? await this.sessionsRepo.findMetaById(sessionId, userId)
      : await this.sessionsRepo.findById(sessionId, userId);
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

    session.touch();
    const lastMsg = typeof this.sessionsRepo.findLastMessagePosition === 'function'
      ? await this.sessionsRepo.findLastMessagePosition(sessionId)
      : {
          position: session.messages.length - 1,
          messageId: session.messages.at(-1)?.id || null
        };
    const event = {
      kind: 'director',
      position: Math.max(0, lastMsg.position),
      messageId: lastMsg.messageId || null,
      before
    };
    await this.sessionsRepo.updateRelationshipState(sessionId, updatedState, session, { events: [event] });

    return {
      success: true,
      sessionId: session.id,
      relationship: updatedState,
      narrativeState: session.narrativeState,
      revision: session.revision,
      updatedAt: session.updatedAt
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
    const session = typeof this.sessionsRepo.findMetaById === 'function'
      ? await this.sessionsRepo.findMetaById(sessionId, userId)
      : await this.sessionsRepo.findById(sessionId, userId);
    if (!session || !activeMemories(session.narrativeState).some(m => memoryKey(m) === key)) {
      throw new NotFoundError('Memory not found');
    }
    const before = snapshot(session);
    session.narrativeState.forgottenMemoryKeys = [...new Set([...(session.narrativeState.forgottenMemoryKeys || []), key])];
    session.narrativeState.memories = activeMemories(session.narrativeState);
    const lastMsg = typeof this.sessionsRepo.findLastMessagePosition === 'function'
      ? await this.sessionsRepo.findLastMessagePosition(sessionId)
      : {
          position: session.messages.length - 1,
          messageId: session.messages.at(-1)?.id || null
        };
    const event = {
      kind: 'forget',
      position: lastMsg.position,
      messageId: lastMsg.messageId || null,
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
