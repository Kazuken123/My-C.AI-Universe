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
import {
  LIVE_TURN_DEADLINE_MS,
  MIN_FALLBACK_BUDGET_MS,
  createTurnDeadline
} from './turn-deadline.js';

function scheduleStoryPostTurnLookahead(pipeline, {
  story,
  session,
  nextState,
  recentHistory,
  provider,
  expectedRevision,
  expectedMessageCount,
  expectedLastMessageId
}) {
  if (typeof pipeline.storyDirector?.computeLookaheadBeat !== 'function') return;

  const taskPromise = new Promise((resolve) => {
    pipeline.scheduleBackground(() => {
      return Promise.resolve()
        .then(async () => {
          const lookahead = await pipeline.storyDirector.computeLookaheadBeat({
            story,
            session: {
              id: session.id,
              storyConfig: session.storyConfig,
              revision: expectedRevision,
              messages: session.messages.slice()
            },
            storyState: structuredClone(nextState),
            recentHistory,
            provider
          });
          if (!lookahead) return null;

          if (typeof pipeline.sessionsRepo?.commitLookaheadState === 'function') {
            await pipeline.sessionsRepo.commitLookaheadState(session.id, {
              expectedRevision,
              expectedMessageCount,
              expectedLastMessageId,
              updateFn: (current) => ({
                narrativeState: {
                  ...(current.narrativeState || {}),
                  lookaheadDirectorBeat: lookahead
                }
              })
            });
          } else if (
            session.revision === expectedRevision &&
            session.messages.length === expectedMessageCount &&
            session.messages.at(-1)?.id === expectedLastMessageId
          ) {
            session.narrativeState = {
              ...(session.narrativeState || {}),
              lookaheadDirectorBeat: lookahead
            };
          }
          return lookahead;
        })
        .catch(err => {
          console.warn('[CHAT PIPELINE] Background story director lookahead warning:', err?.message || err);
        })
        .finally(resolve);
    });
  });

  backgroundTaskRegistry.track(taskPromise, 'storyDirector.postTurnLookahead');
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

    const currentStoryState = session.narrativeState?.story || pipeline.storyDirector.initStoryState(story, session.storyConfig);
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

    const rawReply = await pipeline.ai.chat(storySubject, promptInput, historyBeforeTarget, regenAiOptions);
    const { cleanText } = pipeline.relationshipService.extractAndStripStateTag(rawReply);
    if (!cleanText.trim()) throw new Error('Empty story response');

    const newVar = targetModelMsg.addVariant(cleanText);
    session.touch();
    await pipeline.sessionsRepo.appendVariant(session, targetModelMsg, newVar);

    turnSpan.setAttributes({
      'turn.latency_ms': Date.now() - turnStartedAt,
      'turn.output_chars': cleanText.length,
      'turn.regenerated': true
    });

    return {
      response: cleanText,
      regenerated: true,
      sessionId: session.id,
      message: targetModelMsg.toJSON(),
      storyState: currentStoryState
    };
  }

  if (stream && typeof onReady === 'function') {
    await onReady();
  }

  const turnDeadline = createTurnDeadline(input.turnDeadlineMs ?? LIVE_TURN_DEADLINE_MS, input.signal || null);
  try {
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

    const beatParams = {
      story,
      session,
      storyState: preTurnStory,
      userText: isAutoAdvance ? '' : trimmedMessage,
      recentHistory: effectiveHistory,
      slashCommand,
      autoPlay: isAutoAdvance,
      provider: resolvedProvider,
      storySummary: ''
    };
    const { storyState: postBeatState, directorBeat, deterministicRecap } =
      typeof pipeline.storyDirector.resolveTurnBeat === 'function'
        ? pipeline.storyDirector.resolveTurnBeat(beatParams)
        : await pipeline.storyDirector.evaluateStoryBeat(beatParams);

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
    const baseAiOptions = {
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
    const buildDeadlineAiOptions = () => {
      const rem = turnDeadline.remainingMs();
      return {
        ...baseAiOptions,
        signal: turnDeadline.signal,
        deadlineMs: rem,
        deadlineAt: turnDeadline.deadlineAt,
        timeout: rem
      };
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
        for await (const chunk of pipeline.ai.chatStream(storySubject, userInputForAi, effectiveHistory, buildDeadlineAiOptions())) {
          fullReply += chunk;
          sanitizer.push(chunk);
        }
        sanitizer.flush();
      } catch (streamErr) {
        console.warn('[CHAT PIPELINE] Story streaming fallback:', streamErr.message);
        if (fullReply) throw streamErr;
        if ([400, 401, 403, 429, 504].includes(streamErr?.status)) throw streamErr;
        if (
          turnDeadline.isExpired() ||
          streamErr?.code === 'TURN_DEADLINE_EXCEEDED' ||
          !turnDeadline.hasBudget(MIN_FALLBACK_BUDGET_MS)
        ) {
          throw streamErr;
        }
        fullReply = await pipeline.ai.chat(storySubject, userInputForAi, effectiveHistory, buildDeadlineAiOptions());
        const { cleanText: fallbackClean } = pipeline.relationshipService.extractAndStripStateTag(fullReply);
        onToken?.(fallbackClean);
      }
    } else {
      fullReply = await pipeline.ai.chat(storySubject, userInputForAi, effectiveHistory, buildDeadlineAiOptions());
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
      storyRepo: pipeline.storiesRepo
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

    const nextNarrative = {
      ...(session.narrativeState || {}),
      story: reduced.nextState,
      lastChange: reduced.messageMetadata?.directorBeat?.label || 'Story turn completed.'
    };
    delete nextNarrative.lookaheadDirectorBeat;
    session.narrativeState = nextNarrative;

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

    await pipeline.sessionsRepo.appendMessages(session, newlyAdded, { events, autoAgreeMessageId });
    backgroundTaskRegistry.track(
      pipeline.storiesRepo.incrementInteractions(story.id).catch(err => {
        console.warn('[CHAT PIPELINE] Failed to increment story interactions:', err?.message || err);
      }),
      'story.incrementInteractions'
    );

    if (!isEmptyRecap) {
      const updatedHistory = session.messages
        .slice(-config.MAX_MEMORY_MESSAGES)
        .map(m => ({
          role: m.role,
          content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
        }));
      scheduleStoryPostTurnLookahead(pipeline, {
        story,
        session,
        nextState: reduced.nextState,
        recentHistory: updatedHistory,
        provider: resolvedProvider,
        expectedRevision: session.revision,
        expectedMessageCount: session.messages.length,
        expectedLastMessageId: aiMsgObj.id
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
      ...(userMsgObj ? { userMessage: userMsgObj.toJSON() } : {}),
      aiMessage: aiMsgObj.toJSON(),
      ...(isContinue && !autoPlay ? { continuation: true, message: aiMsgObj.toJSON() } : {}),
      autoPlay: Boolean(autoPlay),
      storyState: reduced.nextState,
      messageMetadata: reduced.messageMetadata
    };
  } finally {
    turnDeadline.dispose();
  }
    }
  );
}
