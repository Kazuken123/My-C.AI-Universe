import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { enforceProviderAccess } from '../../ai/index.js';
import { normalizeReasoningLevel } from '../../ai/providers/colabGlm.js';
import { normalizeProviderName, resolveStoredProviderName } from '../../ai/providerSelection.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../../core/errors.js';
import { backgroundTaskRegistry } from '../../core/background-tasks.js';
import { withSpan, OpenInferenceSpanKind, SemanticConventions } from '../../core/tracing.js';
import { createStreamSanitizer } from '../relationship.service.js';
import { ChatSession, ChatMessage, snapshot } from '../../models/ChatSession.js';
import { resolveActivePersona } from './turn-context.js';

const VALID_STORY_MEMORY_KINDS = new Set(['event', 'fact', 'npc_update', 'divergence']);

function normalizeTurnStoryMemories(memories = [], { storyId, sessionId, createdAt } = {}) {
  if (!Array.isArray(memories) || memories.length === 0) return [];
  const stamp = createdAt || new Date().toISOString();
  const normalized = [];
  for (const mem of memories) {
    if (!mem || typeof mem !== 'object') continue;
    const content = String(mem.content || '').trim();
    if (!content) continue;
    const kind = VALID_STORY_MEMORY_KINDS.has(mem.kind) ? mem.kind : 'event';
    normalized.push({
      id: mem.id || `smem_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      storyId: mem.storyId || storyId || null,
      sessionId: mem.sessionId || sessionId || null,
      kind,
      content,
      createdAt: mem.createdAt || stamp
    });
  }
  return normalized;
}

function filterOutTurnMemories(storyMemories = [], turnVariants = []) {
  if (!Array.isArray(storyMemories) || storyMemories.length === 0) return [];
  const excludedIds = new Set();
  const excludedPairs = new Set();
  for (const variant of (Array.isArray(turnVariants) ? turnVariants : [])) {
    for (const mem of (Array.isArray(variant?.storyMemories) ? variant.storyMemories : [])) {
      if (mem?.id) excludedIds.add(String(mem.id));
      if (mem?.content) excludedPairs.add(`${mem.kind || 'event'}::${String(mem.content).trim()}`);
    }
  }
  if (excludedIds.size === 0 && excludedPairs.size === 0) return storyMemories;
  return storyMemories.filter(m => {
    if (!m) return false;
    if (m.id && excludedIds.has(String(m.id))) return false;
    const pair = `${m.kind || 'event'}::${String(m.content || '').trim()}`;
    return !excludedPairs.has(pair);
  });
}

/**
 * Execute an interactive multi-cast Story Mode turn (including regenerate, slash commands, and auto-play).
 */
export async function executeStoryTurn(pipeline, input, existingSession = null, { onReady, onToken, onThought, onDirector } = {}) {
  const {
    user = null,
    userId = null,
    storyId,
    sessionId: _sessionId,
    messageId,
    personaId,
    provider: requestedProvider,
    reasoningLevel: rawReasoningLevel,
    message = '',
    regenerate = false,
    previousResponse,
    continue: isContinue = false,
    autoPlay = false,
    lastMessage: _lastMessage,
    excludeVariants,
    stream = false
  } = input;

  const turnKind = regenerate ? 'regenerate' : (autoPlay ? 'autoplay' : (isContinue ? 'continue' : 'standard'));
  const turnStartedAt = Date.now();

  return await withSpan(
    'turn.story',
    {
      kind: OpenInferenceSpanKind.CHAIN,
      attributes: {
        'turn.mode': 'story',
        'turn.kind': turnKind,
        'turn.streaming': Boolean(stream),
        'story.id': existingSession?.storyId || storyId || undefined,
        [SemanticConventions.SESSION_ID]: existingSession?.id || _sessionId || undefined,
        [SemanticConventions.USER_ID]: userId || undefined
      }
    },
    async (turnSpan) => {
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
    pipeline.storiesRepo.findById(targetStoryId),
    existingSession
      ? Promise.resolve(existingSession)
      : (userId ? pipeline.sessionsRepo.findLatestForStory(targetStoryId, userId) : Promise.resolve(null)),
    personaId ? pipeline.personasRepo.findById(personaId, userId) : Promise.resolve(null)
  ]);

  if (!storyEntity) {
    throw new NotFoundError('Story not found');
  }
  if (storyEntity.visibility === 'draft' && !storyEntity.canModify(user)) {
    throw new ForbiddenError('You do not have permission to play this draft story');
  }
  if (sessionLookup && storyId && sessionLookup.storyId !== storyId) {
    throw new ValidationError('Session belongs to a different story', 'storyId');
  }

  const story = storyEntity.toJSON();
  let session = sessionLookup;
  const activePersona = await resolveActivePersona({
    personasRepo: pipeline.personasRepo,
    preloadedPersona,
    sessionPersonaId: session?.personaId,
    userId
  });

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
    const initialStoryState = pipeline.storyDirector.initStoryState(story, storyConfig);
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

    const openingMetadata = { speakers: [], directorBeat: null };
    const openingMsg = session.addMessage(new ChatMessage({
      sessionId: session.id,
      role: 'model',
      content: openingText,
      position: 0,
      metadata: openingMetadata,
      variants: [{
        text: openingText,
        metadata: openingMetadata,
        storyState: structuredClone(initialStoryState),
        storyMemories: []
      }]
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

  turnSpan.setAttributes({
    [SemanticConventions.SESSION_ID]: session.id,
    'story.id': story.id,
    'story.origin_type': story.originType || 'original',
    'turn.provider': resolvedProvider,
    'turn.is_new_session': isNewSession
  });

  const pinnedMessages = session.getPinnedMessages().map(m => m.toJSON());
  const personaContext = activePersona ? activePersona.toJSON() : null;
  const storyMemories = await withSpan(
    'turn.memory_retrieval',
    {
      kind: OpenInferenceSpanKind.RETRIEVER,
      attributes: {
        'retrieval.mode': 'story',
        'story.id': story.id,
        [SemanticConventions.SESSION_ID]: session.id
      }
    },
    async (memSpan) => {
      const retrieved = isNewSession ? [] : await pipeline.storiesRepo.findMemoriesBySession(session.id, 10);
      memSpan.setAttributes({
        'retrieval.documents_count': Array.isArray(retrieved) ? retrieved.length : 0,
        'retrieval.skipped_new_session': isNewSession
      });
      return retrieved;
    }
  );
  const storySubject = { ...story, name: story.title, mode: 'story' };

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

    const preTurnLookup = typeof pipeline.sessionsRepo.findStateAtPosition === 'function'
      ? await pipeline.sessionsRepo.findStateAtPosition(session.id, targetModelIdx - 1)
      : null;
    const hasPreTurnSnapshot = Boolean(
      preTurnLookup?.state?.narrativeState?.story &&
      typeof preTurnLookup.state.narrativeState.story === 'object'
    );
    const preTurnStory = hasPreTurnSnapshot
      ? structuredClone(preTurnLookup.state.narrativeState.story)
      : (session.narrativeState?.story
          ? structuredClone(session.narrativeState.story)
          : pipeline.storyDirector.initStoryState(story, session.storyConfig));
    const beforeState = hasPreTurnSnapshot ? structuredClone(preTurnLookup.state) : snapshot(session);

    const slashCommand = (!isAutoOrigin && typeof pipeline.storyDirector.parseStoryCommand === 'function')
      ? pipeline.storyDirector.parseStoryCommand(promptInput)
      : null;
    const isEmptyRecap = Boolean(slashCommand?.command === 'recap' && !slashCommand.args);

    let postBeatState = preTurnStory;
    let directorBeat = null;
    let deterministicRecap = null;
    if (typeof pipeline.storyDirector.evaluateStoryBeat === 'function') {
      const beatRes = await pipeline.storyDirector.evaluateStoryBeat({
        story,
        session,
        storyState: preTurnStory,
        userText: isAutoOrigin ? '' : promptInput,
        recentHistory: historyBeforeTarget,
        slashCommand,
        autoPlay: isAutoOrigin,
        provider: resolvedProvider,
        storySummary: ''
      });
      postBeatState = beatRes.storyState;
      directorBeat = beatRes.directorBeat;
      deterministicRecap = beatRes.deterministicRecap;
    }

    const slashWithDirective = slashCommand
      ? { ...slashCommand, directive: directorBeat?.directorDirective || slashCommand.args || slashCommand.command }
      : null;

    const preTurnStoryMemories = filterOutTurnMemories(storyMemories, targetModelMsg.variants);
    let triggeredLoreIds = [];
    const regenAiOptions = {
      mode: 'story',
      storyMode: true,
      story,
      session,
      storyState: postBeatState,
      storyConfig: session.storyConfig,
      directorBeat,
      slashCommand: slashWithDirective,
      persona: personaContext,
      pinnedMessages,
      storyMemories: preTurnStoryMemories,
      memories: preTurnStoryMemories,
      userMsg: isAutoOrigin ? '' : promptInput,
      provider: resolvedProvider,
      reasoningLevel,
      fallbackContinuationPrompt: isAutoOrigin,
      isRegenerate: true,
      excludeVariants: existingVariants,
      failOnProviderError: true,
      onLorebookResolved: (res) => {
        triggeredLoreIds = Array.isArray(res?.triggeredLoreIds) ? res.triggeredLoreIds : [];
      }
    };

    const rawReply = await pipeline.ai.chat(storySubject, promptInput, historyBeforeTarget, regenAiOptions);

    let reduced;
    if (typeof pipeline.storyDirector.applyStoryTurnState === 'function') {
      reduced = await pipeline.storyDirector.applyStoryTurnState({
        story,
        session,
        storyState: postBeatState,
        rawReply,
        directorBeat,
        slashCommand,
        triggeredLoreIds,
        storyRepo: null,
        persistMemories: false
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
    } else {
      const { cleanText } = pipeline.relationshipService.extractAndStripStateTag(rawReply);
      if (!cleanText.trim()) throw new Error('Empty story response');
      reduced = {
        nextState: postBeatState,
        cleanText,
        messageMetadata: {},
        memoriesToRecord: []
      };
    }

    const previousTurnMemories = [];
    for (const variant of (Array.isArray(targetModelMsg.variants) ? targetModelMsg.variants : [])) {
      if (Array.isArray(variant?.storyMemories) && variant.storyMemories.length > 0) {
        previousTurnMemories.push(...variant.storyMemories);
      }
    }

    const variantCreatedAt = new Date().toISOString();
    const nextTurnMemories = normalizeTurnStoryMemories(reduced.memoriesToRecord, {
      storyId: story.id,
      sessionId: session.id,
      createdAt: variantCreatedAt
    });

    const newVar = targetModelMsg.addVariant(reduced.cleanText, {
      metadata: reduced.messageMetadata,
      storyState: reduced.nextState,
      storyMemories: nextTurnMemories,
      createdAt: variantCreatedAt
    });

    session.narrativeState = {
      ...(session.narrativeState || {}),
      story: reduced.nextState,
      lastChange: reduced.messageMetadata?.directorBeat?.label || 'Story turn regenerated.'
    };
    session.touch();

    const regenStateOptions = {
      updateStateEvent: {
        messageId: targetModelMsg.id,
        position: targetModelIdx,
        kind: isAutoOrigin ? 'autoplay' : 'turn',
        before: beforeState,
        after: snapshot(session)
      },
      replaceTurnStoryMemories: {
        storyId: story.id,
        previousMemories: previousTurnMemories,
        nextMemories: nextTurnMemories
      }
    };

    await pipeline.sessionsRepo.appendVariant(session, targetModelMsg, newVar, regenStateOptions);

    turnSpan.setAttributes({
      'turn.latency_ms': Date.now() - turnStartedAt,
      'turn.output_chars': reduced.cleanText.length,
      'turn.regenerated': true,
      'story.director_beat_type': directorBeat?.beatType || 'none'
    });

    return {
      response: reduced.cleanText,
      regenerated: true,
      sessionId: session.id,
      message: targetModelMsg.toJSON(),
      storyState: reduced.nextState,
      messageMetadata: reduced.messageMetadata
    };
  }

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
    : pipeline.storyDirector.initStoryState(story, session.storyConfig);

  const slashCommand = !isAutoAdvance ? pipeline.storyDirector.parseStoryCommand(trimmedMessage) : null;
  const isEmptyRecap = Boolean(slashCommand?.command === 'recap' && !slashCommand.args);

  const { storyState: postBeatState, directorBeat, deterministicRecap } = await pipeline.storyDirector.evaluateStoryBeat({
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

  turnSpan.setAttributes({
    'story.director_beat_type': directorBeat?.beatType || 'none',
    'story.slash_command': slashCommand?.command || undefined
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
      for await (const chunk of pipeline.ai.chatStream(storySubject, userInputForAi, effectiveHistory, aiOptions)) {
        fullReply += chunk;
        sanitizer.push(chunk);
      }
      sanitizer.flush();
    } catch (streamErr) {
      console.warn('[CHAT PIPELINE] Story streaming fallback:', streamErr.message);
      if (fullReply) throw streamErr;
      if ([400, 401, 403, 429].includes(streamErr?.status)) throw streamErr;
      fullReply = await pipeline.ai.chat(storySubject, userInputForAi, effectiveHistory, aiOptions);
      const { cleanText: fallbackClean } = pipeline.relationshipService.extractAndStripStateTag(fullReply);
      onToken?.(fallbackClean);
    }
  } else {
    fullReply = await pipeline.ai.chat(storySubject, userInputForAi, effectiveHistory, aiOptions);
  }

  const prevModelMsg = Array.isArray(session.messages)
    ? session.messages.slice().reverse().find(m => m.role === 'model')
    : null;
  const autoAgreeMessageId = (prevModelMsg && Array.isArray(prevModelMsg.variants) && prevModelMsg.variants.length > 1 && !prevModelMsg.rating)
    ? prevModelMsg.id
    : null;

  const reduced = await pipeline.storyDirector.applyStoryTurnState({
    story,
    session,
    storyState: postBeatState,
    rawReply: fullReply,
    directorBeat,
    slashCommand,
    triggeredLoreIds,
    storyRepo: null,
    persistMemories: false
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
  const aiMsgCreatedAt = new Date().toISOString();
  const variant0Memories = normalizeTurnStoryMemories(reduced.memoriesToRecord, {
    storyId: story.id,
    sessionId: session.id,
    createdAt: aiMsgCreatedAt
  });
  const aiMsgObj = session.addMessage({
    role: 'model',
    content: reduced.cleanText,
    metadata: reduced.messageMetadata,
    createdAt: aiMsgCreatedAt,
    variants: [{
      text: reduced.cleanText,
      metadata: reduced.messageMetadata,
      storyState: reduced.nextState,
      storyMemories: variant0Memories,
      createdAt: aiMsgCreatedAt
    }]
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

  await pipeline.sessionsRepo.appendMessages(session, newlyAdded, {
    events,
    autoAgreeMessageId,
    ...(variant0Memories.length > 0
      ? {
          replaceTurnStoryMemories: {
            storyId: story.id,
            previousMemories: [],
            nextMemories: variant0Memories
          }
        }
      : {})
  });
  backgroundTaskRegistry.track(
    pipeline.storiesRepo.incrementInteractions(story.id).catch(err => {
      console.warn('[CHAT PIPELINE] Failed to increment story interactions:', err?.message || err);
    }),
    'story.incrementInteractions'
  );

  turnSpan.setAttributes({
    'turn.latency_ms': Date.now() - turnStartedAt,
    'turn.output_chars': reduced.cleanText.length,
    'turn.memories_used': Array.isArray(storyMemories) ? storyMemories.length : 0,
    'story.triggered_lore_count': triggeredLoreIds.length,
    'story.turn_index': reduced.nextState?.turnIndex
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
  );
}
