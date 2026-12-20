import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { normalizeReasoningLevel } from '../../ai/providers/colabGlm.js';
import { resolveStoredProviderName, resolveStageRoute } from '../../ai/providerSelection.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../../core/errors.js';
import { extractAndStripStateTag } from '../../core/llm-state-tags.js';
import { backgroundTaskRegistry } from '../../core/background-tasks.js';
import { withSpan, OpenInferenceSpanKind, SemanticConventions } from '../../core/tracing.js';
import { responsePreferencesService } from '../response-preferences.service.js';
import { ChatSession, ChatMessage, snapshot } from '../../models/ChatSession.js';
import { resolveDirectorEffort } from '../story-director.service.js';
import { resolveStorySamplingOverrides } from '../../ai/sampling-profiles.js';
import {
  normalizeStoryWritingStyle,
  normalizeStoryOutputLength,
  normalizeStoryThinkingDepth,
  sanitizeRegenerationInstruction,
  sanitizeSuggestedActions
} from '../../../shared/domain/story-style.js';
import { resolveActivePersona } from './turn-context.js';
import {
  applyAutoAgreeRating,
  buildHistoryWindow,
  collectExcludedVariants,
  resolveAutoAgreeTarget,
  resolveRegenerationTarget,
  streamOrChatReply
} from './turn-helpers.js';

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
export async function executeStoryTurn(pipeline, input, existingSession = null, { onReady, onToken, onThought, onDirector, signal, preloaded = null } = {}) {
  const {
    user = null,
    userId = null,
    storyId,
    sessionId: _sessionId,
    messageId,
    personaId,
    provider: requestedProvider,
    reasoningLevel: rawReasoningLevel,
    directorEffort: requestedDirectorEffort,
    directorEffortExplicit = false,
    message = '',
    regenerate = false,
    regenerationInstruction: rawRegenerationInstruction = '',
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

  const hasPreloadedStory = Boolean(
    preloaded &&
    preloaded.storyId === targetStoryId &&
    (preloaded.story !== undefined || preloaded.storyError)
  );
  const hasPreloadedPersona = Boolean(
    preloaded &&
    personaId &&
    (preloaded.persona !== undefined || preloaded.personaError)
  );
  const hasPreloadedMemories = Boolean(
    existingSession &&
    preloaded &&
    preloaded.sessionId === existingSession.id &&
    (preloaded.storyMemories !== undefined || preloaded.storyMemoriesError)
  );

  const hasPreloadedChronicle = Boolean(
    existingSession &&
    preloaded &&
    preloaded.sessionId === existingSession.id &&
    preloaded.storyChronicle !== undefined
  );

  const [storyEntity, sessionLookup, preloadedPersona, fetchedStoryMemories, fetchedStoryChronicle] = await Promise.all([
    hasPreloadedStory
      ? (preloaded.storyError ? Promise.reject(preloaded.storyError) : Promise.resolve(preloaded.story))
      : pipeline.storiesRepo.findById(targetStoryId),
    existingSession
      ? Promise.resolve(existingSession)
      : (userId ? pipeline.sessionsRepo.findLatestForStory(targetStoryId, userId) : Promise.resolve(null)),
    hasPreloadedPersona
      ? (preloaded.personaError ? Promise.reject(preloaded.personaError) : Promise.resolve(preloaded.persona))
      : (personaId ? pipeline.personasRepo.findById(personaId, userId) : Promise.resolve(null)),
    hasPreloadedMemories
      ? (preloaded.storyMemoriesError ? Promise.reject(preloaded.storyMemoriesError) : Promise.resolve(preloaded.storyMemories))
      : (existingSession
          ? (typeof pipeline.storiesRepo?.getStoryMemories === 'function'
              ? pipeline.storiesRepo.getStoryMemories(existingSession.id, { excludeKinds: ['chronicle'], limit: 200 })
              : pipeline.storiesRepo.findMemoriesBySession(existingSession.id, 10))
          : Promise.resolve(undefined)),
    hasPreloadedChronicle
      ? Promise.resolve(preloaded.storyChronicle)
      : (existingSession && typeof pipeline.memoryService?.getStoryChronicle === 'function'
          ? pipeline.memoryService.getStoryChronicle(existingSession.id, pipeline.storiesRepo)
          : Promise.resolve(undefined))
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
    const initialDirectorEffort = resolveDirectorEffort(requestedDirectorEffort, null, { mode: 'story' });
    const storyConfig = {
      startingArcId: story.arcs?.[0]?.id || null,
      playerRoleType: 'oc',
      canonCastId: null,
      canonStrictness: 'butterfly',
      openingHookIndex: 0,
      sessionOverrides: [],
      directorEffort: initialDirectorEffort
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
      provider: resolveStageRoute('story_prose', { requestedProvider, sessionProvider: config.AI_PROVIDER || 'gemini', user }).provider,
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
  const effectiveDirectorEffort = resolveDirectorEffort(requestedDirectorEffort, session, { mode: 'story' });
  if (directorEffortExplicit || !session.storyConfig?.directorEffort) {
    session.storyConfig = { ...(session.storyConfig || {}), directorEffort: effectiveDirectorEffort };
  }
  const storyRoute = resolveStageRoute('story_prose', {
    requestedProvider,
    sessionProvider: resolveStoredProviderName(session.provider || config.AI_PROVIDER || 'gemini'),
    user
  });
  const resolvedProvider = storyRoute.provider;
  session.provider = resolvedProvider;

  const writingStyle = normalizeStoryWritingStyle(session.storyConfig?.writingStyle);
  const outputLength = normalizeStoryOutputLength(session.storyConfig?.outputLength);
  const thinkingDepth = normalizeStoryThinkingDepth(session.storyConfig?.thinkingDepth);
  const storySampling = resolveStorySamplingOverrides({ outputLength, thinkingDepth });
  const effectiveReasoningLevel =
    resolvedProvider === 'colab_glm' && rawReasoningLevel !== undefined && rawReasoningLevel !== null && rawReasoningLevel !== ''
      ? reasoningLevel
      : storySampling.reasoningLevel;
  const effectiveStoryConfig = {
    ...(session.storyConfig || {}),
    writingStyle,
    outputLength,
    thinkingDepth: storySampling.thinkingDepth
  };

  turnSpan.setAttributes({
    [SemanticConventions.SESSION_ID]: session.id,
    'story.id': story.id,
    'story.origin_type': story.originType || 'original',
    'turn.provider': resolvedProvider,
    'turn.is_new_session': isNewSession
  });

  const pinnedMessages = session.getPinnedMessages().map(m => m.toJSON());
  const personaContext = activePersona ? activePersona.toJSON() : null;
  const retrievalQuery = trimmedMessage || session.messages
    .slice(-2)
    .map(m => (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content)
    .filter(Boolean)
    .join(' ');
  const loadStoryMemories = () => withSpan(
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
      const retrieved = isNewSession
        ? []
        : (typeof pipeline.memoryService?.retrieveHybridStoryMemories === 'function'
            ? await pipeline.memoryService.retrieveHybridStoryMemories({
                query: retrievalQuery,
                storyId: story.id,
                sessionId: session.id,
                recentLimit: 4,
                semanticLimit: 6,
                storyRepo: pipeline.storiesRepo,
                preloadedMemories: fetchedStoryMemories
              })
            : (fetchedStoryMemories !== undefined
                ? fetchedStoryMemories
                : await pipeline.storiesRepo.findMemoriesBySession(session.id, 10)));
      memSpan.setAttributes({
        'retrieval.documents_count': Array.isArray(retrieved) ? retrieved.length : 0,
        'retrieval.skipped_new_session': isNewSession
      });
      return retrieved;
    }
  );
  const storySubject = { ...story, name: story.title, mode: 'story' };
  let storySummary = String(
    (fetchedStoryChronicle !== undefined ? fetchedStoryChronicle : '') ||
    session.narrativeState?.story?.rollingSummary ||
    session.narrativeState?.storySummary ||
    ''
  ).trim();
  if (!storySummary && !isNewSession && fetchedStoryChronicle === undefined) {
    if (typeof pipeline.memoryService?.getStoryChronicle === 'function') {
      storySummary = await pipeline.memoryService.getStoryChronicle(session.id, pipeline.storiesRepo);
    } else if (typeof pipeline.memoryService?.getSessionStorySummary === 'function') {
      storySummary = await pipeline.memoryService.getSessionStorySummary(session.id);
    }
  }
  const prefsService = pipeline.preferencesService || responsePreferencesService;
  const hasPreloadedStoryPrefs = Boolean(
    preloaded &&
    preloaded.storyPreferenceRows !== undefined &&
    !preloaded.storyPreferenceRowsError &&
    typeof prefsService?.selectUserFromRows === 'function'
  );
  const loadStoryPreferences = async (queryText) => {
    if (!userId || !prefsService) return null;
    if (hasPreloadedStoryPrefs) {
      return prefsService.selectUserFromRows(preloaded.storyPreferenceRows, {
        message: queryText || '',
        setup: story.worldPremise || ''
      });
    }
    if (typeof prefsService.forUser !== 'function') return null;
    return prefsService.forUser({
      userId,
      message: queryText || '',
      setup: story.worldPremise || ''
    });
  };

  if (regenerate) {
    const [storyMemories, writingPreferences] = await Promise.all([
      loadStoryMemories(),
      loadStoryPreferences(trimmedMessage)
    ]);
    const { sessionMsgs, targetModelIdx, targetModelMsg } = resolveRegenerationTarget(
      session,
      messageId,
      { notFoundMessage: 'No story message found to regenerate' }
    );

    const precedingMsg = targetModelIdx > 0 ? sessionMsgs[targetModelIdx - 1] : null;
    const isAutoOrigin = !precedingMsg || precedingMsg.role !== 'user';
    const promptInput = !isAutoOrigin
      ? precedingMsg.getSelectedText()
      : (trimmedMessage || '');

    const historyBeforeTarget = buildHistoryWindow(
      sessionMsgs.slice(0, isAutoOrigin ? targetModelIdx : targetModelIdx - 1),
      config.MAX_MEMORY_MESSAGES
    );

    const existingVariants = collectExcludedVariants({
      targetModelMsg,
      excludeVariants,
      previousResponse
    });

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

    const preservedDirectorBeat = targetModelMsg.metadata?.directorBeat || null;
    const regenerationInstruction = sanitizeRegenerationInstruction(rawRegenerationInstruction);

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
        storySummary,
        directorEffort: effectiveDirectorEffort
      });
      postBeatState = beatRes.storyState;
      directorBeat = beatRes.directorBeat;
      deterministicRecap = beatRes.deterministicRecap;
    }
    if ((!directorBeat || directorBeat.beatType === 'none') && preservedDirectorBeat) {
      directorBeat = preservedDirectorBeat;
    }

    const slashWithDirective = slashCommand
      ? { ...slashCommand, directive: directorBeat?.directorDirective || slashCommand.args || slashCommand.command }
      : null;

    const preTurnStoryMemories = filterOutTurnMemories(storyMemories, targetModelMsg.variants);
    const resolvedRegenPrefs = (isAutoOrigin && trimmedMessage) || (!isAutoOrigin && promptInput !== trimmedMessage)
      ? (hasPreloadedStoryPrefs ? await loadStoryPreferences(promptInput) : writingPreferences)
      : writingPreferences;
    let triggeredLoreIds = [];
    const regenAiOptions = {
      mode: 'story',
      storyMode: true,
      story,
      session,
      storyState: postBeatState,
      loreCooldowns: preTurnStory.loreCooldowns,
      storyConfig: effectiveStoryConfig,
      writingStyle,
      outputLength,
      thinkingDepth: storySampling.thinkingDepth,
      directorBeat,
      slashCommand: slashWithDirective,
      persona: personaContext,
      pinnedMessages,
      storySummary,
      storyMemories: preTurnStoryMemories,
      memories: preTurnStoryMemories,
      writingPreferences: resolvedRegenPrefs,
      userMsg: isAutoOrigin ? '' : promptInput,
      provider: resolvedProvider,
      ...(storyRoute.modelOverride ? { modelOverride: storyRoute.modelOverride } : {}),
      reasoningLevel: effectiveReasoningLevel,
      maxOutputTokens: storySampling.maxOutputTokens,
      thinkingLevel: storySampling.thinkingLevel,
      thinkingBudget: storySampling.thinkingBudget,
      fallbackContinuationPrompt: isAutoOrigin,
      isRegenerate: true,
      ...(regenerationInstruction ? { regenerationInstruction } : {}),
      excludeVariants: existingVariants,
      failOnProviderError: true,
      ...(signal ? { signal } : {}),
      onLorebookResolved: (res) => {
        triggeredLoreIds = Array.isArray(res?.lorebookIds)
          ? res.lorebookIds
          : (Array.isArray(res?.triggeredLoreIds) ? res.triggeredLoreIds : []);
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
      const extractFn = pipeline.relationshipService?.extractAndStripStateTag ?? extractAndStripStateTag;
      const { cleanText, storyState: regenParsedState } = extractFn(rawReply);
      if (!cleanText.trim()) throw new Error('Empty story response');
      const regenSuggestedActions = sanitizeSuggestedActions(regenParsedState?.suggestedActions);
      const nextFallbackState = regenSuggestedActions.length > 0
        ? { ...postBeatState, lastSuggestedActions: regenSuggestedActions }
        : postBeatState;
      reduced = {
        nextState: nextFallbackState,
        cleanText,
        messageMetadata: {
          ...(targetModelMsg.metadata && typeof targetModelMsg.metadata === 'object' ? targetModelMsg.metadata : {}),
          ...(regenSuggestedActions.length > 0 ? { suggestedActions: regenSuggestedActions } : {})
        },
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

    const nextRegenNarrativeState = {
      ...(session.narrativeState || {}),
      story: reduced.nextState,
      lastChange: reduced.messageMetadata?.directorBeat?.label || 'Story turn regenerated.'
    };
    delete nextRegenNarrativeState.directorPreplan;
    session.narrativeState = nextRegenNarrativeState;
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
    if (
      Array.isArray(reduced.messageMetadata?.suggestedActions) &&
      reduced.messageMetadata.suggestedActions.length > 0 &&
      typeof pipeline.sessionsRepo?.updateMessageMetadata === 'function'
    ) {
      await pipeline.sessionsRepo.updateMessageMetadata(session.id, targetModelMsg.id, targetModelMsg.metadata, session);
    }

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

  const effectiveHistory = buildHistoryWindow(session.messages, config.MAX_MEMORY_MESSAGES);

  const beforeState = snapshot(session);
  const preTurnStory = session.narrativeState?.story
    ? structuredClone(session.narrativeState.story)
    : pipeline.storyDirector.initStoryState(story, session.storyConfig);

  const slashCommand = !isAutoAdvance ? pipeline.storyDirector.parseStoryCommand(trimmedMessage) : null;
  const isEmptyRecap = Boolean(slashCommand?.command === 'recap' && !slashCommand.args);

  const [storyMemories, beatResult, writingPreferences] = await Promise.all([
    loadStoryMemories(),
    pipeline.storyDirector.evaluateStoryBeat({
      story,
      session,
      storyState: preTurnStory,
      userText: isAutoAdvance ? '' : trimmedMessage,
      recentHistory: effectiveHistory,
      slashCommand,
      autoPlay: isAutoAdvance,
      provider: resolvedProvider,
      storySummary,
      directorEffort: effectiveDirectorEffort
    }),
    loadStoryPreferences(isAutoAdvance ? '' : trimmedMessage)
  ]);
  const { storyState: postBeatState, directorBeat, deterministicRecap } = beatResult;

  turnSpan.setAttributes({
    'story.director_beat_type': directorBeat?.beatType || 'none',
    'story.slash_command': slashCommand?.command || undefined
  });

  if (directorBeat && directorBeat.beatType && directorBeat.beatType !== 'none' && typeof onDirector === 'function') {
    await onDirector({
      beatType: directorBeat.beatType,
      label: directorBeat.label || directorBeat.beatType,
      eventHook: directorBeat.eventHook || null,
      activatedCastIds: directorBeat.activatedCastIds || [],
      ...(Array.isArray(directorBeat.characterAgendas) && directorBeat.characterAgendas.length > 0
        ? { characterAgendas: directorBeat.characterAgendas }
        : {}),
      effort: effectiveDirectorEffort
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
    loreCooldowns: preTurnStory.loreCooldowns,
    storyConfig: effectiveStoryConfig,
    writingStyle,
    outputLength,
    thinkingDepth: storySampling.thinkingDepth,
    directorBeat,
    slashCommand: slashWithDirective,
    autoPlay: isAutoAdvance,
    storyAutoPlay: isAutoAdvance,
    fallbackContinuationPrompt: isAutoAdvance,
    persona: personaContext,
    pinnedMessages,
    storySummary,
    storyMemories,
    memories: storyMemories,
    writingPreferences,
    userMsg: isAutoAdvance ? '' : trimmedMessage,
    provider: resolvedProvider,
    ...(storyRoute.modelOverride ? { modelOverride: storyRoute.modelOverride } : {}),
    reasoningLevel: effectiveReasoningLevel,
    maxOutputTokens: storySampling.maxOutputTokens,
    thinkingLevel: storySampling.thinkingLevel,
    thinkingBudget: storySampling.thinkingBudget,
    failOnProviderError: true,
    ...(signal ? { signal } : {}),
    onLorebookResolved: (res) => {
      triggeredLoreIds = Array.isArray(res?.lorebookIds)
        ? res.lorebookIds
        : (Array.isArray(res?.triggeredLoreIds) ? res.triggeredLoreIds : []);
    }
  };

  const userInputForAi = isAutoAdvance ? '' : trimmedMessage;
  const { fullReply, streamedThought } = await streamOrChatReply({
    ai: pipeline.ai,
    subject: storySubject,
    userInput: userInputForAi,
    history: effectiveHistory,
    aiOptions,
    signal,
    stream,
    onToken,
    onThought,
    logLabel: '[CHAT PIPELINE] Story streaming fallback:'
  });

  const autoAgreeTarget = resolveAutoAgreeTarget(session);
  const { autoAgreeMessageId } = autoAgreeTarget;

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
  applyAutoAgreeRating(autoAgreeTarget);
  session.touch();

  const nextNarrativeState = {
    ...(session.narrativeState || {}),
    story: reduced.nextState,
    lastChange: reduced.messageMetadata?.directorBeat?.label || 'Story turn completed.'
  };
  delete nextNarrativeState.directorPreplan;
  session.narrativeState = nextNarrativeState;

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

  const postTurnRevision = session.revision;
  const postTurnHistory = session.messages
    .slice(-config.MAX_MEMORY_MESSAGES)
    .map(m => ({
      role: m.role,
      content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
    }));

  if (typeof pipeline.scheduleBackground === 'function') {
    pipeline.scheduleBackground(() => {
      if (session.messages.length >= 24 && typeof pipeline.memoryService?.updateRollingStoryChronicle === 'function') {
        backgroundTaskRegistry.track(
          pipeline.memoryService.updateRollingStoryChronicle(session, story, { storyRepo: pipeline.storiesRepo }).catch(err => {
            console.warn('[CHAT PIPELINE] Background story chronicle warning:', err?.message || err);
          }),
          'story.updateRollingChronicle'
        );
      }
      if (session.messages.length >= 12 && typeof pipeline.memoryService?.updateRollingStorySummary === 'function') {
        backgroundTaskRegistry.track(
          pipeline.memoryService.updateRollingStorySummary(session, storySubject).catch(err => {
            console.warn('[CHAT PIPELINE] Story rolling summary warning:', err?.message || err);
          }),
          'story.updateRollingStorySummary'
        );
      }

      if (
        effectiveDirectorEffort === 'low' &&
        !isEmptyRecap &&
        typeof pipeline.storyDirector?.planNextStoryBeat === 'function'
      ) {
        backgroundTaskRegistry.track(
          (async () => {
            const preplan = await pipeline.storyDirector.planNextStoryBeat({
              story,
              session,
              storyState: reduced.nextState,
              recentHistory: postTurnHistory,
              storySummary,
              provider: resolvedProvider
            });
            if (!preplan) return null;
            if (typeof pipeline.sessionsRepo?.saveDirectorPreplan === 'function') {
              const saved = await pipeline.sessionsRepo.saveDirectorPreplan(session.id, postTurnRevision, preplan);
              if (saved && session.revision === postTurnRevision && session.narrativeState) {
                session.narrativeState.directorPreplan = preplan;
                if (session.narrativeState.story) {
                  session.narrativeState.story.preplannedBeat = preplan;
                }
              }
            } else if (session.narrativeState) {
              session.narrativeState.directorPreplan = preplan;
              if (session.narrativeState.story) {
                session.narrativeState.story.preplannedBeat = preplan;
              }
            }
            return preplan;
          })().catch(err => {
            console.warn('[CHAT PIPELINE] Story low-tier lookahead warning:', err?.message || err);
          }),
          'story.directorLookahead'
        );
      }
    });
  }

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
    directorEffort: effectiveDirectorEffort,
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
