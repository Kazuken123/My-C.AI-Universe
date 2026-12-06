import {
  ChatSession,
  ChatMessage,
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
import { relationshipService, createStreamSanitizer } from './relationship.service.js';
import { responsePreferencesService } from './response-preferences.service.js';
import { storyDirectorService } from './story-director.service.js';
import { generateDefaultGreeting } from '../ai/prompt/characterPrompt.js';
import { ValidationError, NotFoundError } from '../ai/errors.js';
import { config } from '../config/index.js';
import { normalizeProviderName, resolveStoredProviderName, resolveProviderForCharacter } from '../ai/providerSelection.js';
import { RELATIONSHIP_MOODS, normalizeRelationshipStage } from '../../frontend/js/relationship-contract.js';

export { RELATIONSHIP_KEYS, snapshot, textFingerprint, memoryKey, activeMemories };

export function prepareNarrativeState(session, appraisal, message) {
  const state = structuredClone(session.narrativeState || {});
  const evidence = {
    messageId: message.id,
    variantId: message.variants[message.selectedVariantIndex || 0].id,
    fingerprint: textFingerprint(message.content)
  };
  state.recentActions = [...(state.recentActions || []), evidence.fingerprint].slice(-12);
  if (!appraisal) {
    state.lastChange = 'No verified relationship change.';
    return state;
  }
  state.emotion = { mood: appraisal.mood, intensity: appraisal.intensity, cause: appraisal.reason, ...evidence };
  state.lastChange = appraisal.reason;
  const replaced = new Set((appraisal.memories || []).map(m => m.replaces).filter(Boolean));
  const memories = activeMemories(state).filter(m => !replaced.has(memoryKey(m)));
  for (const item of appraisal.memories || []) {
    if (!(state.forgottenMemoryKeys || []).includes(memoryKey(item)) && !memories.some(m => m.kind === item.kind && m.content === item.content)) {
      memories.push({ ...item, ...evidence, createdAt: message.createdAt });
    }
  }
  state.memories = memories.slice(-100);
  if (appraisal.scene) {
    state.scene = { ...appraisal.scene, ...evidence };
  }
  return state;
}

export function narrativeContext(session, query = '') {
  const state = session.narrativeState || {};
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const score = m => (m.kind === 'promise' ? 3 : 0) + [...terms].filter(t => m.content.toLowerCase().includes(t)).length;
  return {
    scene: state.scene || null,
    emotion: state.emotion || null,
    memories: [...activeMemories(state)]
      .sort((a, b) => score(b) - score(a) || String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 8)
      .map(m => ({ ...m, key: memoryKey(m) }))
  };
}

// Shared by normal chat and the lab. Callers control persistence; this only prepares a turn.
export async function prepareResponseContext({
  character,
  session,
  message,
  query = message,
  history,
  persona,
  pinnedMessages,
  memories,
  storySummary,
  provider,
  reasoningLevel = 'off',
  evaluate = true,
  userId = null,
  appraiser = appraisalService,
  relationships = relationshipService,
  preferences = responsePreferencesService
}) {
  const context = narrativeContext(session, query);
  const appraisal = evaluate
    ? await appraiser.appraise({
        character,
        session,
        userText: message.trim(),
        history,
        memories: context.memories,
        persona,
        pinnedMessages,
        storySummary,
        retrievedMemories: memories
      })
    : null;
  const evaluatedState = relationships.evaluateAppraisal({ userText: message || '', session, character, appraisal });
  // Review examples steer writing only; they never enter appraisal or story state.
  const writingPreferences = userId
    ? await preferences.forContext({
        userId,
        characterId: character.id,
        personaId: persona?.id || null,
        stage: evaluatedState.relationshipStage,
        mood: evaluatedState.relationshipMood,
        message,
        setup: storySummary || ''
      })
    : null;
  return {
    context,
    appraisal,
    evaluatedState,
    aiOptions: {
      requireComplete: true,
      appraisalManaged: true,
      narrativeContext: { ...context, scene: appraisal?.scene || context.scene },
      appraisal,
      provider,
      reasoningLevel: normalizeReasoningLevel(reasoningLevel),
      persona,
      pinnedMessages,
      memories,
      storySummary,
      writingPreferences,
      relationship: {
        affinity: evaluatedState.affinity,
        trust: evaluatedState.trust,
        strain: evaluatedState.strain,
        stage: evaluatedState.relationshipStage,
        mood: evaluatedState.relationshipMood,
        dynamic: character.relationshipDynamic
      }
    }
  };
}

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

  #buildNewSessionEntity(character, personaId = null, provider = 'gemini', title = '', userId = null) {
    const greetingText = generateDefaultGreeting(character);
    const session = new ChatSession({
      userId: userId || null,
      characterId: character.id,
      personaId: personaId || 'persona_default',
      title: title || `Chat with ${character.name}`,
      provider: provider || config.AI_PROVIDER || 'gemini',
      affinity: character.initialAffinity ?? 0,
      trust: character.initialAffinity ?? 0,
      strain: 0,
      relationshipStage: character.initialRelationshipStage || 'Stranger / Neutral',
      relationshipMood: 'Calm'
    });

    const greeting = session.addMessage(new ChatMessage({
      sessionId: session.id,
      role: 'model',
      content: greetingText,
      position: 0
    }));

    const initialEvent = {
      kind: 'initial',
      position: 0,
      messageId: greeting.id,
      before: snapshot(session),
      after: snapshot(session)
    };

    return { session, initialEvent };
  }

  #schedulePostTurnTasks({ userText, aiText, character, session }) {
    character.incrementInteractions();
    this.charsRepo.incrementInteractions(character.id, character.updatedAt).catch(err => {
      console.warn('[CHAT PIPELINE] Failed to increment interactions:', err.message);
    });

    this.scheduleBackground(() => {
      if (aiText && !session.narrativeState?.version) {
        this.memoryService.detectAndStoreFromTurn(userText, aiText, character.id, session.id).catch(err => {
          console.warn('[CHAT PIPELINE] Background memory extraction warning:', err.message);
        });
      }

      if (session.messages.length >= 24) {
        this.memoryService.updateRollingStorySummary(session, character).catch(err => {
          console.warn('[CHAT PIPELINE] Background rolling summary warning:', err.message);
        });
      }
    });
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
    const { session, initialEvent } = this.#buildNewSessionEntity(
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
      messageId,
      personaId,
      provider: requestedProvider,
      reasoningLevel: rawReasoningLevel,
      message,
      memory: clientMemory,
      regenerate = false,
      previousResponse,
      continue: isContinue = false,
      autoPlay = false,
      lastMessage,
      excludeVariants,
      isContinuation,
      stream = false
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
      return await this.#executeStoryTurn(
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

    if (!charId || typeof charId !== 'string') {
      throw new ValidationError('Character ID is required', 'charId');
    }

    if (isContinue) {
      if (!lastMessage && (!clientMemory || clientMemory.length === 0) && !sessionId) {
        throw new ValidationError('Last assistant message or active session is required for continuation', 'lastMessage');
      }
    } else if (regenerate) {
      if (!message && !sessionId) {
        throw new ValidationError('Message or sessionId is required for regeneration', 'message');
      }
    } else if (typeof message !== 'string' || !message.trim()) {
      throw new ValidationError('Message is required', 'message');
    }

    if (message && message.length > config.MAX_MESSAGE_LENGTH) {
      throw new ValidationError(`Message too long (max ${config.MAX_MESSAGE_LENGTH} characters)`, 'message');
    }

    const [character, sessionLookup, preloadedPersona] = await Promise.all([
      this.charsRepo.findById(charId),
      sessionId
        ? Promise.resolve(sessionById)
        : (userId ? this.sessionsRepo.findAll(charId, userId).then(arr => arr[0] || null) : Promise.resolve(null)),
      personaId ? this.personasRepo.findById(personaId, userId) : Promise.resolve(null)
    ]);

    if (!character) {
      throw new ValidationError('Character not found', 'charId');
    }

    if (message && message.trim().startsWith('/update ')) {
      if (!character.canModify(user)) {
        const err = new Error('Only the character creator or an admin can modify this character via /update');
        err.statusCode = 403;
        throw err;
      }

      const updateCmd = message.trim().substring(8).trim();
      const colonIdx = updateCmd.indexOf(':');
      if (!updateCmd || colonIdx === -1) {
        throw new ValidationError('Invalid update command. Use format: /update field: value');
      }
      const field = updateCmd.substring(0, colonIdx).trim();
      const value = updateCmd.substring(colonIdx + 1).trim();
      const feedback = character.applyFieldUpdate(field, value);
      await this.charsRepo.save(character);
      return { response: feedback, characterUpdated: character.toJSON() };
    }

    if (sessionId && !sessionLookup) throw new NotFoundError('Chat session not found');
    if (sessionLookup && sessionLookup.characterId !== charId) {
      throw new ValidationError('Session belongs to a different character', 'charId');
    }

    let session = sessionLookup;
    let activePersona = preloadedPersona;
    if (!activePersona && session?.personaId) {
      activePersona = await this.personasRepo.findById(session.personaId, userId);
    }
    if (!activePersona) {
      activePersona = await this.personasRepo.findDefault(userId);
    }

    let isNewSession = false;
    let initialEvent = null;
    if (!session) {
      const created = this.#buildNewSessionEntity(
        character,
        activePersona ? activePersona.id : 'persona_default',
        enforceProviderAccess(resolveProviderForCharacter(character, provider || config.AI_PROVIDER), user),
        '',
        userId
      );
      session = created.session;
      initialEvent = created.initialEvent;
      isNewSession = true;
    }

    if (personaId && activePersona) session.personaId = activePersona.id;
    const effectiveProvider = enforceProviderAccess(
      resolveProviderForCharacter(character, provider ?? resolveStoredProviderName(session.provider)),
      user
    );
    session.provider = effectiveProvider;

    if (stream && !regenerate && !isContinue && typeof onReady === 'function') {
      await onReady();
    }

    const pinnedMessages = session.getPinnedMessages().map(m => m.toJSON());
    const effectiveHistory = isNewSession && Array.isArray(clientMemory) && clientMemory.length > 0
      ? clientMemory.slice(-config.MAX_MEMORY_MESSAGES)
      : session.messages
          .slice(-config.MAX_MEMORY_MESSAGES)
          .map(m => ({
            role: m.role,
            content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
          }));

    const lastHistoryText = effectiveHistory.length > 0
      ? effectiveHistory[effectiveHistory.length - 1].content || ''
      : '';
    const rawQueryText = (message || lastMessage || '').trim();
    const queryForMemory = (rawQueryText.length > 0 && rawQueryText.length < 30 && lastHistoryText)
      ? `${lastHistoryText.slice(-200)} ${rawQueryText}`
      : (rawQueryText || lastHistoryText.slice(-200) || character.name);

    const [relevantMemories, storySummary] = await Promise.all([
      this.memoryService.retrieveRelevantMemories(queryForMemory, charId, 4, session.id),
      this.memoryService.getSessionStorySummary(session.id)
    ]);

    const beforeState = snapshot(session);
    const personaContext = activePersona ? activePersona.toJSON() : null;
    const { context, appraisal, evaluatedState, aiOptions } = await this.prepareTurnContext({
      userId,
      character,
      session,
      message: message || '',
      query: queryForMemory,
      history: effectiveHistory,
      persona: personaContext,
      pinnedMessages,
      memories: relevantMemories,
      storySummary,
      provider: effectiveProvider,
      reasoningLevel,
      evaluate: !regenerate && !isContinue
    });

    // Case 1: Regenerate Swipe Variant
    if (regenerate) {
      return await this.#executeRegenerate({
        character,
        session,
        messageId,
        message,
        lastMessage,
        previousResponse,
        excludeVariants,
        isContinuation,
        effectiveHistory,
        aiOptions
      });
    }

    const prevModelMsg = Array.isArray(session.messages)
      ? session.messages.slice().reverse().find(m => m.role === 'model')
      : null;
    const autoAgreeMessageId = (prevModelMsg && Array.isArray(prevModelMsg.variants) && prevModelMsg.variants.length > 1 && !prevModelMsg.rating)
      ? prevModelMsg.id
      : null;

    // Case 2: Scene Continuation
    if (isContinue) {
      const lastSessionMsg = session.messages.length > 0 ? session.messages[session.messages.length - 1] : null;
      const anchorMsg = lastMessage ||
        (lastSessionMsg
          ? ((lastSessionMsg.variants && lastSessionMsg.variants[lastSessionMsg.selectedVariantIndex]?.text) || lastSessionMsg.content)
          : '');

      const continuationPrompt = `Continue the scene naturally from your perspective as ${character.name}.
Advance the moment forward from your previous message below: describe your character's next physical movement, expression, quiet thoughts, or ongoing dialogue.
Maintain natural continuity with what you just said or did in your previous message:
"""
${anchorMsg}
"""

Rules:
- Write in light-novel style with *italicized narration/actions* and dialogue formatted as ${character.name}: "Dialogue".
- Do not repeat your previous words. Only speak and act as ${character.name}.`;

      const rawReply = await this.ai.chat(character.toJSON(), continuationPrompt, effectiveHistory, aiOptions);
      const { cleanText, thought } = this.relationshipService.extractAndStripStateTag(rawReply);

      if (!cleanText.trim()) throw new Error('Empty character response');

      const newAiMsg = session.addMessage({
        role: 'model',
        content: cleanText,
        metadata: { internalThought: thought || null }
      });
      if (autoAgreeMessageId && prevModelMsg) prevModelMsg.rating = 4;
      session.touch();

      const contEvent = {
        kind: 'continuation',
        position: session.messages.length - 1,
        messageId: newAiMsg.id,
        before: beforeState
      };
      const events = isNewSession && initialEvent ? [initialEvent, contEvent] : [contEvent];
      await this.sessionsRepo.appendMessages(session, isNewSession ? session.messages : [newAiMsg], {
        events,
        autoAgreeMessageId
      });

      this.#schedulePostTurnTasks({ userText: '', aiText: cleanText, character, session });

      return {
        response: cleanText || 'AI did not respond',
        continuation: true,
        sessionId: session.id,
        message: newAiMsg.toJSON(),
        relationship: {
          affinity: session.affinity,
          trust: session.trust,
          strain: session.strain,
          relationshipStage: session.relationshipStage,
          relationshipMood: session.relationshipMood
        }
      };
    }

    // Case 3: Standard User Chat Turn (keep session immutable until cleanText succeeds)
    const trimmedMessage = message.trim();
    let fullReply = '';
    let streamedThought = '';

    if (stream) {
      const sanitizer = createStreamSanitizer(
        (safeChunk) => { onToken?.(safeChunk); },
        (thought) => {
          streamedThought = thought;
          onThought?.(thought);
        }
      );

      try {
        for await (const chunk of this.ai.chatStream(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions)) {
          fullReply += chunk;
          sanitizer.push(chunk);
        }
        sanitizer.flush();
      } catch (streamErr) {
        console.warn('[CHAT PIPELINE] Streaming fallback:', streamErr.message);
        if (fullReply) throw streamErr;
        fullReply = await this.ai.chat(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions);
        const { cleanText: fallbackClean } = this.relationshipService.extractAndStripStateTag(fullReply);
        onToken?.(fallbackClean);
      }
    } else {
      fullReply = await this.ai.chat(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions);
    }

    const { cleanText, thought } = this.relationshipService.extractAndStripStateTag(fullReply);
    if (!cleanText.trim()) throw new Error('Empty character response');

    const userMsgObj = session.addMessage({ role: 'user', content: trimmedMessage });
    const aiMsgObj = session.addMessage({
      role: 'model',
      content: cleanText,
      metadata: { internalThought: thought || streamedThought || null }
    });
    if (autoAgreeMessageId && prevModelMsg) prevModelMsg.rating = 4;
    session.touch();

    Object.assign(session, evaluatedState);
    session.narrativeState = prepareNarrativeState(session, appraisal, userMsgObj);
    session.narrativeState.version = 1;
    session.narrativeState.appraisalStatus = appraisal ? 'verified' : 'unavailable';
    if (appraisal) {
      const signed = n => n > 0 ? `+${n}` : String(n);
      session.narrativeState.lastChange += ` Bond ${signed(session.affinity - beforeState.affinity)}; trust ${signed(session.trust - beforeState.trust)}; strain ${signed(session.strain - beforeState.strain)}.`;
    }

    const newRelState = {
      ...evaluatedState,
      changeReason: session.narrativeState.lastChange,
      emotionIntensity: session.narrativeState.emotion?.intensity
    };

    const turnEvent = {
      kind: 'turn',
      position: session.messages.length - 1,
      messageId: aiMsgObj.id,
      before: beforeState
    };
    const events = isNewSession && initialEvent ? [initialEvent, turnEvent] : [turnEvent];
    const newlyAdded = isNewSession ? session.messages : [userMsgObj, aiMsgObj];
    await this.sessionsRepo.appendMessages(session, newlyAdded, { events, autoAgreeMessageId });

    this.#schedulePostTurnTasks({ userText: message, aiText: cleanText, character, session });

    return {
      response: cleanText || 'AI did not respond',
      sessionId: session.id,
      userMessage: userMsgObj.toJSON(),
      aiMessage: aiMsgObj.toJSON(),
      memoriesUsed: relevantMemories.length + context.memories.length,
      relationship: newRelState
    };
  }

  async #executeRegenerate({
    character,
    session,
    messageId,
    message,
    lastMessage,
    previousResponse,
    excludeVariants,
    isContinuation,
    effectiveHistory,
    aiOptions
  }) {
    const sessionMsgs = session.messages;
    const targetModelIdx = messageId
      ? sessionMsgs.findIndex(m => m.id === messageId)
      : sessionMsgs.map(m => m.role).lastIndexOf('model');
    const targetModelMsg = targetModelIdx !== -1 ? sessionMsgs[targetModelIdx] : null;
    if (!targetModelMsg || targetModelMsg.role !== 'model') {
      throw new ValidationError('No character message found to regenerate', 'regenerate');
    }
    if (targetModelIdx !== sessionMsgs.length - 1) {
      throw new ValidationError('Rewind to this message before regenerating it', 'messageId');
    }

    const isContinuationTurn = Boolean(isContinuation) ||
      (targetModelIdx > 0 && sessionMsgs[targetModelIdx - 1].role === 'model');

    const rawVariants = Array.isArray(excludeVariants) && excludeVariants.length > 0
      ? excludeVariants
      : (targetModelMsg ? targetModelMsg.variants.map(v => v.text) : (previousResponse ? [previousResponse] : []));

    const existingVariants = rawVariants
      .filter(t =>
        t &&
        typeof t === 'string' &&
        !t.includes('Directive') &&
        !t.includes('pauses thoughtfully') &&
        !t.includes('gather my thoughts') &&
        !t.includes('Generate a fresh, distinct alternative reply')
      )
      .slice(-3);

    const regenOptions = {
      ...aiOptions,
      isRegenerate: true,
      isContinuation: isContinuationTurn,
      excludeVariants: existingVariants
    };

    let reply;
    if (isContinuationTurn) {
      const anchorMsg = targetModelIdx > 0
        ? ((sessionMsgs[targetModelIdx - 1].variants &&
            sessionMsgs[targetModelIdx - 1].variants[sessionMsgs[targetModelIdx - 1].selectedVariantIndex]?.text) ||
           sessionMsgs[targetModelIdx - 1].content)
        : (lastMessage || '');

      const historyBeforeContinuation = sessionMsgs
        .slice(0, targetModelIdx)
        .slice(-config.MAX_MEMORY_MESSAGES)
        .map(m => ({
          role: m.role,
          content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
        }));

      const regeneratePrompt = `Continue the scene naturally from your perspective as ${character.name}.
Advance the moment forward from your previous message below with a fresh, distinct action, movement, quiet reflection, or spoken line:
"""
${anchorMsg}
"""

Rules:
- Write in light-novel style (*italic narration/actions*, ${character.name}: "Dialogue").
${existingVariants.length > 0 ? `- Do NOT repeat previous takes:\n${existingVariants.map(v => `  * "${v.slice(0, 100)}"`).join('\n')}` : ''}
- Only speak and act as ${character.name}.`;

      reply = await this.ai.chat(character.toJSON(), regeneratePrompt, historyBeforeContinuation, regenOptions);
    } else {
      const precedingUserMsg = targetModelIdx > 0 && sessionMsgs[targetModelIdx - 1].role === 'user'
        ? ((sessionMsgs[targetModelIdx - 1].variants &&
            sessionMsgs[targetModelIdx - 1].variants[sessionMsgs[targetModelIdx - 1].selectedVariantIndex]?.text) ||
           sessionMsgs[targetModelIdx - 1].content)
        : (message || 'Continue roleplay');

      const historyBeforeLastModel = targetModelIdx > 0
        ? sessionMsgs.slice(0, targetModelIdx - 1).slice(-config.MAX_MEMORY_MESSAGES).map(m => ({
            role: m.role,
            content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
          }))
        : effectiveHistory.slice(0, -1);

      reply = await this.ai.chat(character.toJSON(), precedingUserMsg, historyBeforeLastModel, regenOptions);
    }

    const { cleanText } = this.relationshipService.extractAndStripStateTag(reply);
    if (!cleanText.trim()) throw new Error('Empty character response');

    const newVar = targetModelMsg.addVariant(cleanText);
    session.touch();
    await this.sessionsRepo.appendVariant(session, targetModelMsg, newVar);

    return {
      response: cleanText || 'AI did not respond',
      regenerated: true,
      sessionId: session.id,
      message: targetModelMsg.toJSON(),
      relationship: {
        affinity: session.affinity,
        trust: session.trust,
        strain: session.strain,
        relationshipStage: session.relationshipStage,
        relationshipMood: session.relationshipMood
      }
    };
  }

  async #executeStoryTurn(input, existingSession = null, { onReady, onToken, onThought, onDirector } = {}) {
    const {
      user = null,
      userId = null,
      storyId,
      sessionId,
      messageId,
      personaId,
      provider: requestedProvider,
      reasoningLevel: rawReasoningLevel,
      message = '',
      regenerate = false,
      previousResponse,
      continue: isContinue = false,
      autoPlay = false,
      lastMessage,
      excludeVariants,
      stream = false
    } = input;

    const reasoningLevel = normalizeReasoningLevel(rawReasoningLevel);

    const isAutoAdvance = Boolean(autoPlay || isContinue);
    const trimmedMessage = typeof message === 'string' ? message.trim() : '';

    if (!isAutoAdvance && !regenerate && !trimmedMessage) {
      throw new ValidationError('Message is required', 'message');
    }
    if (message && String(message).length > config.MAX_MESSAGE_LENGTH) {
      throw new ValidationError(`Message too long (max ${config.MAX_MESSAGE_LENGTH} characters)`, 'message');
    }

    const targetStoryId = existingSession?.storyId || storyId;
    if (!targetStoryId) {
      throw new ValidationError('Story ID is required', 'storyId');
    }

    const [storyEntity, sessionLookup, preloadedPersona] = await Promise.all([
      this.storiesRepo.findById(targetStoryId),
      existingSession
        ? Promise.resolve(existingSession)
        : (userId ? this.sessionsRepo.findAllByStory(targetStoryId, userId).then(arr => arr[0] || null) : Promise.resolve(null)),
      personaId ? this.personasRepo.findById(personaId, userId) : Promise.resolve(null)
    ]);

    if (!storyEntity) {
      throw new NotFoundError('Story not found');
    }
    if (sessionLookup && storyId && sessionLookup.storyId !== storyId) {
      throw new ValidationError('Session belongs to a different story', 'storyId');
    }

    const story = storyEntity.toJSON();
    let session = sessionLookup;
    let activePersona = preloadedPersona;
    if (!activePersona && session?.personaId) {
      activePersona = await this.personasRepo.findById(session.personaId, userId);
    }
    if (!activePersona) {
      activePersona = await this.personasRepo.findDefault(userId);
    }

    let isNewSession = false;
    let initialEvent = null;
    if (!session) {
      const storyConfig = {
        startingArcId: story.arcs?.[0]?.id || null,
        playerRoleType: 'oc',
        canonCastId: null,
        canonStrictness: 'butterfly',
        openingHookIndex: 0,
        sessionOverrides: []
      };
      const initialStoryState = this.storyDirector.initStoryState(story, storyConfig);
      const openingText = String(
        story.startingHooks?.[0]?.openingScene ||
        story.arcs?.[0]?.startingScene ||
        story.worldPremise ||
        `Welcome to ${story.title}. The story begins.`
      ).trim();

      session = new ChatSession({
        userId: userId || null,
        characterId: null,
        mode: 'story',
        storyId: story.id,
        storyConfig,
        personaId: activePersona ? activePersona.id : 'persona_default',
        title: story.title,
        provider: enforceProviderAccess(requestedProvider ? normalizeProviderName(requestedProvider) : (config.AI_PROVIDER || 'gemini'), user),
        narrativeState: { story: initialStoryState }
      });

      const openingMsg = session.addMessage(new ChatMessage({
        sessionId: session.id,
        role: 'model',
        content: openingText,
        position: 0,
        metadata: { speakers: [], directorBeat: null }
      }));

      initialEvent = {
        kind: 'initial',
        position: 0,
        messageId: openingMsg.id,
        before: snapshot(session),
        after: snapshot(session)
      };
      isNewSession = true;
    }

    if (personaId && activePersona) session.personaId = activePersona.id;
    const rawResolvedProvider = requestedProvider
      ? normalizeProviderName(requestedProvider)
      : resolveStoredProviderName(session.provider || config.AI_PROVIDER || 'gemini');
    const resolvedProvider = enforceProviderAccess(rawResolvedProvider, user);
    session.provider = resolvedProvider;

    const pinnedMessages = session.getPinnedMessages().map(m => m.toJSON());
    const personaContext = activePersona ? activePersona.toJSON() : null;
    const storyMemories = isNewSession ? [] : await this.storiesRepo.findMemoriesBySession(session.id, 10);
    const storySubject = { ...story, name: story.title, mode: 'story' };

    // Case 1: Regenerate Swipe Variant in Story Mode
    if (regenerate) {
      const sessionMsgs = session.messages;
      const targetModelIdx = messageId
        ? sessionMsgs.findIndex(m => m.id === messageId)
        : sessionMsgs.map(m => m.role).lastIndexOf('model');
      const targetModelMsg = targetModelIdx !== -1 ? sessionMsgs[targetModelIdx] : null;
      if (!targetModelMsg || targetModelMsg.role !== 'model') {
        throw new ValidationError('No story message found to regenerate', 'regenerate');
      }
      if (targetModelIdx !== sessionMsgs.length - 1) {
        throw new ValidationError('Rewind to this message before regenerating it', 'messageId');
      }

      const precedingMsg = targetModelIdx > 0 ? sessionMsgs[targetModelIdx - 1] : null;
      const isAutoOrigin = !precedingMsg || precedingMsg.role !== 'user';
      const promptInput = !isAutoOrigin
        ? ((precedingMsg.variants && precedingMsg.variants[precedingMsg.selectedVariantIndex]?.text) || precedingMsg.content)
        : (trimmedMessage || '');

      const historyBeforeTarget = sessionMsgs
        .slice(0, isAutoOrigin ? targetModelIdx : targetModelIdx - 1)
        .slice(-config.MAX_MEMORY_MESSAGES)
        .map(m => ({
          role: m.role,
          content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
        }));

      const rawVariants = Array.isArray(excludeVariants) && excludeVariants.length > 0
        ? excludeVariants
        : (targetModelMsg.variants ? targetModelMsg.variants.map(v => v.text) : (previousResponse ? [previousResponse] : []));
      const existingVariants = rawVariants.filter(t => t && typeof t === 'string').slice(-3);

      const currentStoryState = session.narrativeState?.story || this.storyDirector.initStoryState(story, session.storyConfig);
      const regenAiOptions = {
        mode: 'story',
        storyMode: true,
        story,
        session,
        storyState: currentStoryState,
        storyConfig: session.storyConfig,
        persona: personaContext,
        pinnedMessages,
        storyMemories,
        memories: storyMemories,
        provider: resolvedProvider,
        reasoningLevel,
        fallbackContinuationPrompt: isAutoOrigin,
        isRegenerate: true,
        excludeVariants: existingVariants,
        failOnProviderError: true
      };

      const rawReply = await this.ai.chat(storySubject, promptInput, historyBeforeTarget, regenAiOptions);
      const { cleanText } = this.relationshipService.extractAndStripStateTag(rawReply);
      if (!cleanText.trim()) throw new Error('Empty story response');

      const newVar = targetModelMsg.addVariant(cleanText);
      session.touch();
      await this.sessionsRepo.appendVariant(session, targetModelMsg, newVar);

      return {
        response: cleanText,
        regenerated: true,
        sessionId: session.id,
        message: targetModelMsg.toJSON(),
        storyState: currentStoryState
      };
    }

    // Stream start after validation + session/story lookup succeeded
    if (stream && typeof onReady === 'function') {
      await onReady();
    }

    const effectiveHistory = session.messages
      .slice(-config.MAX_MEMORY_MESSAGES)
      .map(m => ({
        role: m.role,
        content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
      }));

    const beforeState = snapshot(session);
    const preTurnStory = session.narrativeState?.story
      ? structuredClone(session.narrativeState.story)
      : this.storyDirector.initStoryState(story, session.storyConfig);

    const slashCommand = !isAutoAdvance ? this.storyDirector.parseStoryCommand(trimmedMessage) : null;
    const isEmptyRecap = Boolean(slashCommand?.command === 'recap' && !slashCommand.args);

    const { storyState: postBeatState, directorBeat, deterministicRecap } = await this.storyDirector.evaluateStoryBeat({
      story,
      session,
      storyState: preTurnStory,
      userText: isAutoAdvance ? '' : trimmedMessage,
      recentHistory: effectiveHistory,
      slashCommand,
      autoPlay: isAutoAdvance,
      provider: resolvedProvider,
      storySummary: ''
    });

    if (directorBeat && directorBeat.beatType && directorBeat.beatType !== 'none' && typeof onDirector === 'function') {
      await onDirector({
        beatType: directorBeat.beatType,
        label: directorBeat.label || directorBeat.beatType,
        eventHook: directorBeat.eventHook || null,
        activatedCastIds: directorBeat.activatedCastIds || []
      });
    }

    const slashWithDirective = slashCommand
      ? { ...slashCommand, directive: directorBeat?.directorDirective || slashCommand.args || slashCommand.command }
      : null;

    let triggeredLoreIds = [];
    const aiOptions = {
      mode: 'story',
      storyMode: true,
      story,
      session,
      storyState: postBeatState,
      storyConfig: session.storyConfig,
      directorBeat,
      slashCommand: slashWithDirective,
      autoPlay: isAutoAdvance,
      storyAutoPlay: isAutoAdvance,
      fallbackContinuationPrompt: isAutoAdvance,
      persona: personaContext,
      pinnedMessages,
      storyMemories,
      memories: storyMemories,
      userMsg: isAutoAdvance ? '' : trimmedMessage,
      provider: resolvedProvider,
      reasoningLevel,
      failOnProviderError: true,
      onLorebookResolved: (res) => {
        triggeredLoreIds = Array.isArray(res?.triggeredLoreIds) ? res.triggeredLoreIds : [];
      }
    };

    const userInputForAi = isAutoAdvance ? '' : trimmedMessage;
    let fullReply = '';
    let streamedThought = '';

    if (stream) {
      const sanitizer = createStreamSanitizer(
        (safeChunk) => { onToken?.(safeChunk); },
        (thought) => {
          streamedThought = thought;
          onThought?.(thought);
        }
      );

      try {
        for await (const chunk of this.ai.chatStream(storySubject, userInputForAi, effectiveHistory, aiOptions)) {
          fullReply += chunk;
          sanitizer.push(chunk);
        }
        sanitizer.flush();
      } catch (streamErr) {
        console.warn('[CHAT PIPELINE] Story streaming fallback:', streamErr.message);
        if (fullReply) throw streamErr;
        if ([400, 401, 403, 429].includes(streamErr?.status)) throw streamErr;
        fullReply = await this.ai.chat(storySubject, userInputForAi, effectiveHistory, aiOptions);
        const { cleanText: fallbackClean } = this.relationshipService.extractAndStripStateTag(fullReply);
        onToken?.(fallbackClean);
      }
    } else {
      fullReply = await this.ai.chat(storySubject, userInputForAi, effectiveHistory, aiOptions);
    }

    const prevModelMsg = Array.isArray(session.messages)
      ? session.messages.slice().reverse().find(m => m.role === 'model')
      : null;
    const autoAgreeMessageId = (prevModelMsg && Array.isArray(prevModelMsg.variants) && prevModelMsg.variants.length > 1 && !prevModelMsg.rating)
      ? prevModelMsg.id
      : null;

    const reduced = await this.storyDirector.applyStoryTurnState({
      story,
      session,
      storyState: postBeatState,
      rawReply: fullReply,
      directorBeat,
      slashCommand,
      triggeredLoreIds,
      storyRepo: this.storiesRepo
    });

    if (isEmptyRecap) {
      reduced.nextState.turnIndex = preTurnStory.turnIndex;
      reduced.nextState.turnsSinceLastBeat = preTurnStory.turnsSinceLastBeat;
      reduced.nextState.activeEvents = structuredClone(preTurnStory.activeEvents || []);
      reduced.nextState.canonDivergence = preTurnStory.canonDivergence;
      reduced.nextState.tensionLevel = preTurnStory.tensionLevel;
    }

    if (!reduced.cleanText.trim()) {
      if (deterministicRecap) {
        reduced.cleanText = deterministicRecap;
      } else {
        throw new Error('Empty story response');
      }
    }

    if (streamedThought && !reduced.messageMetadata.internalThought) {
      reduced.messageMetadata.internalThought = streamedThought;
    }

    const userMsgObj = !isAutoAdvance ? session.addMessage({ role: 'user', content: trimmedMessage }) : null;
    const aiMsgObj = session.addMessage({
      role: 'model',
      content: reduced.cleanText,
      metadata: reduced.messageMetadata
    });
    if (autoAgreeMessageId && prevModelMsg) prevModelMsg.rating = 4;
    session.touch();

    session.narrativeState = {
      ...(session.narrativeState || {}),
      story: reduced.nextState,
      lastChange: reduced.messageMetadata?.directorBeat?.label || 'Story turn completed.'
    };

    const turnEvent = {
      kind: isAutoAdvance ? 'autoplay' : 'turn',
      position: session.messages.length - 1,
      messageId: aiMsgObj.id,
      before: beforeState,
      after: snapshot(session)
    };
    const events = isNewSession && initialEvent ? [initialEvent, turnEvent] : [turnEvent];
    const newlyAdded = isNewSession
      ? session.messages
      : (userMsgObj ? [userMsgObj, aiMsgObj] : [aiMsgObj]);

    await this.sessionsRepo.appendMessages(session, newlyAdded, { events, autoAgreeMessageId });
    this.storiesRepo.incrementInteractions(story.id).catch(err => {
      console.warn('[CHAT PIPELINE] Failed to increment story interactions:', err?.message || err);
    });

    return {
      response: reduced.cleanText,
      sessionId: session.id,
      ...(userMsgObj ? { userMessage: userMsgObj.toJSON() } : {}),
      aiMessage: aiMsgObj.toJSON(),
      ...(isContinue && !autoPlay ? { continuation: true, message: aiMsgObj.toJSON() } : {}),
      autoPlay: Boolean(autoPlay),
      storyState: reduced.nextState,
      messageMetadata: reduced.messageMetadata
    };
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

    if (typeof selectedVariantIndex === 'number') {
      msg.selectVariant(selectedVariantIndex);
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
