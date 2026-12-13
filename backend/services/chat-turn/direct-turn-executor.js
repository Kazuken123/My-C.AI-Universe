import { config } from '../../config/index.js';
import { resolveStoredProviderName, resolveStageRoute } from '../../ai/providerSelection.js';
import { ValidationError, NotFoundError } from '../../core/errors.js';
import { backgroundTaskRegistry } from '../../core/background-tasks.js';
import { extractAndStripStateTag } from '../../core/llm-state-tags.js';
import { withSpan, OpenInferenceSpanKind, SemanticConventions } from '../../core/tracing.js';
import { snapshot } from '../../models/ChatSession.js';
import { resolveDirectorEffort } from '../story-director.service.js';
import { tryHandleCharacterSlashCommand } from './slash-commands.js';
import {
  buildNewCharacterSession,
  getValidatedLookaheadAppraisal,
  prepareNarrativeState,
  resolveActivePersona
} from './turn-context.js';
import {
  LIVE_TURN_DEADLINE_MS,
  MIN_FALLBACK_BUDGET_MS,
  createTurnDeadline
} from './turn-deadline.js';
import {
  applyAutoAgreeRating,
  buildHistoryWindow,
  collectExcludedVariants,
  persistRegeneratedVariant,
  resolveAutoAgreeTarget,
  resolveRegenerationTarget,
  streamOrChatReply
} from './turn-helpers.js';

function scheduleTrackedBackground(pipeline, label, fn) {
  const promise = new Promise((resolve) => {
    pipeline.scheduleBackground(() => {
      return Promise.resolve()
        .then(fn)
        .catch(() => {})
        .finally(resolve);
    });
  });
  backgroundTaskRegistry.track(promise, label);
  return promise;
}

function scheduleCharacterPostTurn(pipeline, {
  userText,
  aiText,
  character,
  session,
  appraisalJob = null,
  directorEffort = 'low',
  storySummary = '',
  provider = 'gemini',
  appraisal = null
}) {
  character.incrementInteractions();
  backgroundTaskRegistry.track(
    pipeline.charsRepo.incrementInteractions(character.id, character.updatedAt).catch(err => {
      console.warn('[CHAT PIPELINE] Failed to increment interactions:', err.message);
    }),
    'character.incrementInteractions'
  );

  const postTurnRevision = session.revision;
  const postTurnHistory = Array.isArray(session.messages)
    ? session.messages.slice(-config.MAX_MEMORY_MESSAGES).map(m => ({
        role: m.role,
        content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
      }))
    : [];
  const baseExistingMemories = [
    ...(Array.isArray(appraisal?.memories) ? appraisal.memories : []),
    ...(Array.isArray(session?.narrativeState?.memories) ? session.narrativeState.memories : [])
  ];

  const hasAppraisalJob = Boolean(appraisalJob && pipeline.appraiser && typeof pipeline.appraiser.appraise === 'function');
  const hasMemoryCapture = Boolean(aiText && typeof pipeline.memoryService?.detectAndStoreFromTurn === 'function');

  if (hasAppraisalJob || hasMemoryCapture) {
    scheduleTrackedBackground(
      pipeline,
      hasAppraisalJob ? 'appraisal.postTurnLookahead' : 'memory.detectAndStoreFromTurn',
      async () => {
        let resolvedAppraisal = appraisal;
        if (hasAppraisalJob) {
          try {
            resolvedAppraisal = await runPostTurnAppraisal(pipeline, appraisalJob);
          } catch (err) {
            console.warn('[CHAT PIPELINE] Background appraisal warning:', err?.message || err);
          }
        }
        if (hasMemoryCapture) {
          const existingMemories = [
            ...baseExistingMemories,
            ...(Array.isArray(resolvedAppraisal?.memories) ? resolvedAppraisal.memories : [])
          ];
          try {
            await pipeline.memoryService.detectAndStoreFromTurn(userText, aiText, character.id, session.id, { existingMemories });
          } catch (err) {
            console.warn('[CHAT PIPELINE] Background memory extraction warning:', err.message);
          }
        }
      }
    );
  }

  if (session.messages.length >= 24 && typeof pipeline.memoryService?.updateRollingStorySummary === 'function') {
    scheduleTrackedBackground(pipeline, 'memory.updateRollingStorySummary', () =>
      pipeline.memoryService.updateRollingStorySummary(session, character).catch(err => {
        console.warn('[CHAT PIPELINE] Background rolling summary warning:', err.message);
      })
    );
  }

  if (
    directorEffort === 'low' &&
    typeof pipeline.storyDirector?.planNextDirectBeat === 'function'
  ) {
    scheduleTrackedBackground(pipeline, 'chat.directorLookahead', async () => {
      try {
        const preplan = await pipeline.storyDirector.planNextDirectBeat({
          character: typeof character.toJSON === 'function' ? character.toJSON() : character,
          session,
          recentHistory: postTurnHistory,
          storySummary,
          provider
        });
        if (!preplan) return null;
        if (typeof pipeline.sessionsRepo?.saveDirectorPreplan === 'function') {
          const saved = await pipeline.sessionsRepo.saveDirectorPreplan(session.id, postTurnRevision, preplan);
          if (saved && session.revision === postTurnRevision && session.narrativeState) {
            session.narrativeState.directorPreplan = preplan;
          }
        } else if (session.narrativeState) {
          session.narrativeState.directorPreplan = preplan;
        }
        return preplan;
      } catch (err) {
        console.warn('[CHAT PIPELINE] Direct low-tier lookahead warning:', err?.message || err);
        return null;
      }
    });
  }
}

async function runPostTurnAppraisal(pipeline, {
  character,
  session,
  sessionSnapshot,
  beforeState,
  userMsgObj,
  aiMsgObj,
  userText,
  history,
  memories,
  persona,
  pinnedMessages,
  storySummary,
  retrievedMemories,
  expectedRevision,
  expectedMessageCount
}) {
  const appraisal = await withSpan(
    'turn.appraisal.lookahead',
    {
      kind: OpenInferenceSpanKind.EVALUATOR,
      attributes: {
        'character.id': character?.id,
        [SemanticConventions.SESSION_ID]: session?.id,
        'appraisal.provider': session?.provider,
        'appraisal.mode': 'post_turn_lookahead'
      }
    },
    async (appraisalSpan) => {
      const result = await pipeline.appraiser.appraise({
        character,
        session: sessionSnapshot,
        userText,
        history,
        memories,
        persona,
        pinnedMessages,
        storySummary,
        retrievedMemories
      });
      appraisalSpan.setAttributes({
        'appraisal.status': result ? 'verified' : 'unavailable',
        'appraisal.intent': result?.intent,
        'appraisal.mood': result?.mood,
        'appraisal.memories_extracted': Array.isArray(result?.memories) ? result.memories.length : 0
      });
      return result;
    }
  );
  if (!appraisal) return null;

  const buildUpdate = (current) => {
    const evaluated = pipeline.relationshipService.evaluateAppraisal({
      userText,
      session: current,
      character,
      appraisal
    });
    const nextNarrative = prepareNarrativeState(current, appraisal, userMsgObj);
    nextNarrative.version = 1;
    nextNarrative.appraisalStatus = 'verified';
    const signed = n => n > 0 ? `+${n}` : String(n);
    nextNarrative.lastChange += ` Bond ${signed(evaluated.affinity - beforeState.affinity)}; trust ${signed(evaluated.trust - beforeState.trust)}; strain ${signed(evaluated.strain - beforeState.strain)}.`;
    nextNarrative.lookaheadAppraisal = {
      appraisal,
      messageId: userMsgObj.id,
      position: userMsgObj.position,
      sourceRevision: expectedRevision,
      sourceMessageCount: expectedMessageCount,
      createdAt: new Date().toISOString()
    };
    return {
      ...evaluated,
      narrativeState: nextNarrative,
      updateTurnEvent: true
    };
  };

  if (typeof pipeline.sessionsRepo?.commitLookaheadState === 'function') {
    const committed = await pipeline.sessionsRepo.commitLookaheadState(session.id, {
      expectedRevision,
      expectedMessageCount,
      expectedLastMessageId: aiMsgObj.id,
      expectedUserMessageId: userMsgObj.id,
      updateFn: buildUpdate
    });
    return committed ? appraisal : null;
  }

  // Fallback for lightweight in-memory mock repositories in unit tests
  if (
    session.revision === expectedRevision &&
    session.messages.length === expectedMessageCount &&
    session.messages.at(-1)?.id === aiMsgObj.id
  ) {
    const next = buildUpdate(session);
    Object.assign(session, {
      affinity: next.affinity,
      trust: next.trust,
      strain: next.strain,
      relationshipStage: next.relationshipStage,
      relationshipMood: next.relationshipMood,
      narrativeState: next.narrativeState
    });
    return appraisal;
  }
  return null;
}

async function executeRegenerateTurn(pipeline, {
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
  const { sessionMsgs, targetModelIdx, targetModelMsg } = resolveRegenerationTarget(
    session,
    messageId,
    { notFoundMessage: 'No character message found to regenerate' }
  );

  const isContinuationTurn = Boolean(isContinuation) ||
    (targetModelIdx > 0 && sessionMsgs[targetModelIdx - 1].role === 'model');

  const existingVariants = collectExcludedVariants({
    targetModelMsg,
    excludeVariants,
    previousResponse
  });

  const regenOptions = {
    ...aiOptions,
    isRegenerate: true,
    isContinuation: isContinuationTurn,
    excludeVariants: existingVariants
  };

  let reply;
  if (isContinuationTurn) {
    const anchorMsg = targetModelIdx > 0
      ? sessionMsgs[targetModelIdx - 1].getSelectedText()
      : (lastMessage || '');

    const historyBeforeContinuation = buildHistoryWindow(
      sessionMsgs.slice(0, targetModelIdx),
      config.MAX_MEMORY_MESSAGES
    );

    const regeneratePrompt = `Continue the scene naturally from your perspective as ${character.name}.
Advance the moment forward from your previous message below with a fresh, distinct action, movement, quiet reflection, or spoken line:
"""
${anchorMsg}
"""

Rules:
- Write in light-novel style (*italic narration/actions*, ${character.name}: "Dialogue").
${existingVariants.length > 0 ? `- Do NOT repeat previous takes:\n${existingVariants.map(v => `  * "${v.slice(0, 100)}"`).join('\n')}` : ''}
- Only speak and act as ${character.name}.`;

    reply = await pipeline.ai.chat(character.toJSON(), regeneratePrompt, historyBeforeContinuation, regenOptions);
  } else {
    const precedingUserMsg = targetModelIdx > 0 && sessionMsgs[targetModelIdx - 1].role === 'user'
      ? sessionMsgs[targetModelIdx - 1].getSelectedText()
      : (message || 'Continue roleplay');

    const historyBeforeLastModel = targetModelIdx > 0
      ? buildHistoryWindow(sessionMsgs.slice(0, targetModelIdx - 1), config.MAX_MEMORY_MESSAGES)
      : effectiveHistory.slice(0, -1);

    reply = await pipeline.ai.chat(character.toJSON(), precedingUserMsg, historyBeforeLastModel, regenOptions);
  }

  const { cleanText } = await persistRegeneratedVariant({
    sessionsRepo: pipeline.sessionsRepo,
    session,
    targetModelMsg,
    rawReply: reply,
    emptyErrorMessage: 'Empty character response'
  });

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

/**
 * Execute a direct character conversation turn (standard chat, continuation, regenerate, or `/update`).
 */
export async function executeCharacterTurn(
  pipeline,
  input,
  { sessionById = null, provider, reasoningLevel, directorEffort: optDirectorEffort, onReady, onToken, onThought, onDirector, signal, preloaded = null } = {}
) {
  const {
    user = null,
    userId = user?.id ?? null,
    charId,
    sessionId,
    messageId,
    personaId,
    directorEffort: inputDirectorEffort,
    directorEffortExplicit = false,
    message,
    memory: clientMemory,
    regenerate = false,
    previousResponse,
    continue: isContinue = false,
    lastMessage,
    excludeVariants,
    isContinuation,
    stream = false
  } = input;

  const turnKind = regenerate ? 'regenerate' : (isContinue ? 'continue' : 'standard');
  const turnStartedAt = Date.now();

  return await withSpan(
    'turn.chat',
    {
      kind: OpenInferenceSpanKind.CHAIN,
      attributes: {
        'turn.mode': 'chat',
        'turn.kind': turnKind,
        'turn.streaming': Boolean(stream),
        'character.id': typeof charId === 'string' ? charId : undefined,
        [SemanticConventions.SESSION_ID]: sessionId || undefined,
        [SemanticConventions.USER_ID]: userId || undefined
      }
    },
    async (turnSpan) => {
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

  const hasPreloadedCharacter = Boolean(preloaded && preloaded.charId === charId && (preloaded.character !== undefined || preloaded.characterError));
  const hasPreloadedPersona = Boolean(preloaded && personaId && (preloaded.persona !== undefined || preloaded.personaError));

  const [character, sessionLookup, preloadedPersona] = await Promise.all([
    hasPreloadedCharacter
      ? (preloaded.characterError ? Promise.reject(preloaded.characterError) : Promise.resolve(preloaded.character))
      : pipeline.charsRepo.findById(charId),
    sessionId
      ? Promise.resolve(sessionById)
      : (userId ? pipeline.sessionsRepo.findLatestForCharacter(charId, userId) : Promise.resolve(null)),
    hasPreloadedPersona
      ? (preloaded.personaError ? Promise.reject(preloaded.personaError) : Promise.resolve(preloaded.persona))
      : (personaId ? pipeline.personasRepo.findById(personaId, userId) : Promise.resolve(null))
  ]);

  if (!character) {
    throw new ValidationError('Character not found', 'charId');
  }

  const slashResult = await tryHandleCharacterSlashCommand({
    character,
    user,
    message,
    charsRepo: pipeline.charsRepo
  });
  if (slashResult) {
    turnSpan.setAttributes({
      'turn.kind': 'slash_command',
      'character.name': character.name,
      'turn.latency_ms': Date.now() - turnStartedAt
    });
    return slashResult;
  }

  if (sessionId && !sessionLookup) throw new NotFoundError('Chat session not found');
  if (sessionLookup && sessionLookup.characterId !== charId) {
    throw new ValidationError('Session belongs to a different character', 'charId');
  }

  let session = sessionLookup;
  const expectedPreferencePersonaId = preloadedPersona
    ? preloadedPersona.id
    : (session?.personaId && session.personaId !== 'persona_default' ? session.personaId : null);
  const canPreloadPreferences = Boolean(
    userId &&
    typeof pipeline.preferencesService?.loadRows === 'function' &&
    typeof pipeline.preferencesService?.selectFromRows === 'function'
  );
  const preferenceRowsPromise = canPreloadPreferences
    ? pipeline.preferencesService.loadRows({
        userId,
        characterId: charId,
        personaId: expectedPreferencePersonaId
      })
    : undefined;
  if (preferenceRowsPromise) {
    preferenceRowsPromise.catch(() => {});
  }

  const activePersona = await resolveActivePersona({
    personasRepo: pipeline.personasRepo,
    preloadedPersona,
    sessionPersonaId: session?.personaId,
    userId
  });

  let isNewSession = false;
  let initialEvent = null;
  if (!session) {
    const initialRoute = resolveStageRoute('chat_prose', {
      requestedProvider: provider,
      sessionProvider: config.AI_PROVIDER,
      character,
      user
    });
    const created = buildNewCharacterSession(
      character,
      activePersona ? activePersona.id : 'persona_default',
      initialRoute.provider,
      '',
      userId
    );
    session = created.session;
    initialEvent = created.initialEvent;
    isNewSession = true;
  }

  if (personaId && activePersona) session.personaId = activePersona.id;
  const effectiveDirectorEffort = resolveDirectorEffort(
    directorEffortExplicit ? (inputDirectorEffort ?? optDirectorEffort) : undefined,
    session,
    { mode: 'character' }
  );
  if (directorEffortExplicit || !session.storyConfig?.directorEffort) {
    session.storyConfig = { ...(session.storyConfig || {}), directorEffort: effectiveDirectorEffort };
  }
  const chatRoute = resolveStageRoute('chat_prose', {
    requestedProvider: provider,
    sessionProvider: resolveStoredProviderName(session.provider),
    character,
    user
  });
  const effectiveProvider = chatRoute.provider;
  session.provider = effectiveProvider;

  turnSpan.setAttributes({
    [SemanticConventions.SESSION_ID]: session.id,
    'turn.provider': effectiveProvider,
    'turn.is_new_session': isNewSession,
    'character.name': character.name
  });

  if (stream && !regenerate && !isContinue && typeof onReady === 'function') {
    await onReady();
  }

  const pinnedMessages = session.getPinnedMessages().map(m => m.toJSON());
  const effectiveHistory = isNewSession && Array.isArray(clientMemory) && clientMemory.length > 0
    ? clientMemory.slice(-config.MAX_MEMORY_MESSAGES)
    : buildHistoryWindow(session.messages, config.MAX_MEMORY_MESSAGES);

  const lastHistoryText = effectiveHistory.length > 0
    ? effectiveHistory[effectiveHistory.length - 1].content || ''
    : '';
  const rawQueryText = (message || lastMessage || '').trim();
  const queryForMemory = (rawQueryText.length > 0 && rawQueryText.length < 30 && lastHistoryText)
    ? `${lastHistoryText.slice(-200)} ${rawQueryText}`
    : (rawQueryText || lastHistoryText.slice(-200) || character.name);

  const turnDeadline = createTurnDeadline(input.turnDeadlineMs ?? LIVE_TURN_DEADLINE_MS, signal || input.signal || null);
  try {
    const beforeState = snapshot(session);
    const personaContext = activePersona ? activePersona.toJSON() : null;
    const precomputedLookahead = !regenerate && !isContinue ? getValidatedLookaheadAppraisal(session) : null;
    const stageForPrefs = session.relationshipStage;
    const moodForPrefs = precomputedLookahead?.appraisal?.mood || session.relationshipMood;

    const canReusePreloadedMemories = Boolean(
      !isNewSession &&
      preloaded &&
      preloaded.charId === charId &&
      preloaded.sessionId === session.id
    );
    const preloadedContextMemories = (canReusePreloadedMemories && !preloaded.contextMemoriesError && Array.isArray(preloaded.contextMemories))
      ? preloaded.contextMemories
      : null;
    const hasPreloadedStorySummary = Boolean(
      canReusePreloadedMemories &&
      (preloaded.storySummary !== undefined || preloaded.storySummaryError)
    );
    const canSplitPreferences = Boolean(
      userId &&
      typeof pipeline.preferencesService?.loadRows === 'function' &&
      typeof pipeline.preferencesService?.selectFromRows === 'function'
    );

    const [[relevantMemories, storySummary], preloadedWritingPreferences] = await Promise.all([
      withSpan(
        'turn.memory_retrieval',
        {
          kind: OpenInferenceSpanKind.RETRIEVER,
          attributes: {
            'retrieval.mode': 'chat',
            'character.id': charId,
            [SemanticConventions.SESSION_ID]: session.id
          }
        },
        async (memSpan) => {
          const [memoriesResult, summaryResult] = await Promise.all([
            pipeline.memoryService.retrieveRelevantMemories(queryForMemory, charId, 4, session.id, {
              ...(preloadedContextMemories !== null ? { preloadedRows: preloadedContextMemories } : {}),
              ragTimeoutMs: Math.min(450, Math.max(50, turnDeadline.remainingMs())),
              signal: turnDeadline.signal
            }),
            hasPreloadedStorySummary
              ? (preloaded.storySummaryError ? Promise.reject(preloaded.storySummaryError) : Promise.resolve(preloaded.storySummary))
              : pipeline.memoryService.getSessionStorySummary(session.id)
          ]);
          memSpan.setAttributes({
            'retrieval.documents_count': Array.isArray(memoriesResult) ? memoriesResult.length : 0,
            'retrieval.has_story_summary': Boolean(summaryResult && String(summaryResult).trim())
          });
          return [memoriesResult, summaryResult];
        }
      ),
      !canSplitPreferences && userId && pipeline.preferencesService?.forContext
        ? pipeline.preferencesService.forContext({
            userId,
            characterId: character.id,
            personaId: personaContext?.id || null,
            stage: stageForPrefs,
            mood: moodForPrefs,
            message: message || '',
            setup: ''
          })
        : Promise.resolve(undefined)
    ]);

    const shouldRunDirector = !regenerate && typeof pipeline.storyDirector?.evaluateDirectBeat === 'function';
    const characterJson = typeof character.toJSON === 'function' ? character.toJSON() : character;
    const runSyncAppraisalWithDirector = Boolean(
      !regenerate &&
      !isContinue &&
      shouldRunDirector &&
      (effectiveDirectorEffort === 'medium' || effectiveDirectorEffort === 'high')
    );

    const [turnContext, directBeatResult] = await Promise.all([
      pipeline.prepareTurnContext({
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
        evaluate: runSyncAppraisalWithDirector,
        useLookahead: !regenerate && !isContinue && !runSyncAppraisalWithDirector,
        precomputedLookahead,
        writingPreferences: preloadedWritingPreferences,
        preloadedPreferenceRows: preferenceRowsPromise,
        preloadedPreferencePersonaId: expectedPreferencePersonaId
      }),
      shouldRunDirector
        ? pipeline.storyDirector.evaluateDirectBeat({
            character: characterJson,
            session,
            userText: isContinue ? '' : (message || ''),
            recentHistory: effectiveHistory,
            storySummary,
            provider: effectiveProvider,
            directorEffort: effectiveDirectorEffort,
            isContinue
          })
        : Promise.resolve({ directorBeat: null, directorState: session.narrativeState?.director || null, directorEffort: effectiveDirectorEffort })
    ]);

    const { context, appraisal, evaluatedState, aiOptions: baseAiOptions } = turnContext;
    const aiOptions = { ...baseAiOptions };
    if (chatRoute.modelOverride) {
      aiOptions.modelOverride = chatRoute.modelOverride;
    }
    const directorBeat = directBeatResult?.directorBeat || null;
    const directorState = directBeatResult?.directorState || null;

    if (directorBeat && directorBeat.beatType && directorBeat.beatType !== 'none') {
      aiOptions.directorBeat = directorBeat;
      if (typeof onDirector === 'function') {
        await onDirector({
          beatType: directorBeat.beatType,
          label: directorBeat.label || directorBeat.beatType,
          characterAgenda: directorBeat.characterAgenda || null,
          effort: effectiveDirectorEffort
        });
      }
    }

    const buildDeadlineAiOptions = () => {
      const rem = turnDeadline.remainingMs();
      return {
        ...aiOptions,
        signal: turnDeadline.signal,
        deadlineMs: rem,
        deadlineAt: turnDeadline.deadlineAt,
        timeout: rem
      };
    };

    if (regenerate) {
      const regenResult = await executeRegenerateTurn(pipeline, {
        character,
        session,
        messageId,
        message,
        lastMessage,
        previousResponse,
        excludeVariants,
        isContinuation,
        effectiveHistory,
        aiOptions: buildDeadlineAiOptions()
      });
      turnSpan.setAttributes({
        'turn.latency_ms': Date.now() - turnStartedAt,
        'turn.output_chars': typeof regenResult?.response === 'string' ? regenResult.response.length : 0,
        'turn.regenerated': true
      });
      return regenResult;
    }

    const autoAgreeTarget = resolveAutoAgreeTarget(session);
    const { autoAgreeMessageId } = autoAgreeTarget;

    if (isContinue) {
      const lastSessionMsg = session.messages.length > 0 ? session.messages[session.messages.length - 1] : null;
      const anchorMsg = lastMessage || (lastSessionMsg ? lastSessionMsg.getSelectedText() : '');

      const continuationPrompt = `Continue the scene naturally from your perspective as ${character.name}.
Advance the moment forward from your previous message below: describe your character's next physical movement, expression, quiet thoughts, or ongoing dialogue.
Maintain natural continuity with what you just said or did in your previous message:
"""
${anchorMsg}
"""

Rules:
- Write in light-novel style with *italicized narration/actions* and dialogue formatted as ${character.name}: "Dialogue".
- Do not repeat your previous words. Only speak and act as ${character.name}.`;

      const rawReply = await pipeline.ai.chat(character.toJSON(), continuationPrompt, effectiveHistory, buildDeadlineAiOptions());
      const { cleanText, thought } = extractAndStripStateTag(rawReply);

      if (!cleanText.trim()) throw new Error('Empty character response');

      const newAiMsg = session.addMessage({
        role: 'model',
        content: cleanText,
        metadata: {
          internalThought: thought || null,
          ...(directorBeat ? { directorBeat } : {})
        }
      });
      applyAutoAgreeRating(autoAgreeTarget);
      session.touch();
      if (session.narrativeState && typeof session.narrativeState === 'object') {
        delete session.narrativeState.directorPreplan;
        if (directorState) session.narrativeState.director = directorState;
      }

      const contEvent = {
        kind: 'continuation',
        position: session.messages.length - 1,
        messageId: newAiMsg.id,
        before: beforeState
      };
      const events = isNewSession && initialEvent ? [initialEvent, contEvent] : [contEvent];
      await pipeline.sessionsRepo.appendMessages(session, isNewSession ? session.messages : [newAiMsg], {
        events,
        autoAgreeMessageId
      });

      scheduleCharacterPostTurn(pipeline, {
        userText: '',
        aiText: cleanText,
        character,
        session,
        directorEffort: effectiveDirectorEffort,
        storySummary,
        provider: effectiveProvider
      });

      turnSpan.setAttributes({
        'turn.latency_ms': Date.now() - turnStartedAt,
        'turn.output_chars': cleanText.length,
        'turn.continuation': true
      });

      return {
        response: cleanText || 'AI did not respond',
        continuation: true,
        sessionId: session.id,
        directorEffort: effectiveDirectorEffort,
        ...(directorBeat ? { directorBeat } : {}),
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

    const trimmedMessage = message.trim();
    const { fullReply, streamedThought } = await streamOrChatReply({
      ai: pipeline.ai,
      subject: character.toJSON(),
      userInput: trimmedMessage,
      history: effectiveHistory,
      aiOptions,
      turnDeadline,
      minFallbackBudgetMs: MIN_FALLBACK_BUDGET_MS,
      stream,
      onToken,
      onThought,
      logLabel: '[CHAT PIPELINE] Streaming fallback:'
    });

    const { cleanText, thought } = extractAndStripStateTag(fullReply);
    if (!cleanText.trim()) throw new Error('Empty character response');

    const sessionSnapshotForAppraisal = {
      id: session.id,
      provider: session.provider,
      affinity: session.affinity,
      trust: session.trust,
      strain: session.strain,
      relationshipStage: session.relationshipStage,
      relationshipMood: session.relationshipMood,
      narrativeState: structuredClone(session.narrativeState || {})
    };

    const userMsgObj = session.addMessage({ role: 'user', content: trimmedMessage });
    const aiMsgObj = session.addMessage({
      role: 'model',
      content: cleanText,
      metadata: {
        internalThought: thought || streamedThought || null,
        ...(directorBeat ? { directorBeat } : {})
      }
    });
    applyAutoAgreeRating(autoAgreeTarget);
    session.touch();

    Object.assign(session, evaluatedState);
    const nextNarrative = prepareNarrativeState(session, runSyncAppraisalWithDirector ? appraisal : null, userMsgObj);
    delete nextNarrative.lookaheadAppraisal;
    delete nextNarrative.directorPreplan;
    if (directorState) {
      nextNarrative.director = directorState;
    }
    nextNarrative.version = 1;
    nextNarrative.appraisalStatus = appraisal ? 'verified' : (runSyncAppraisalWithDirector ? 'unavailable' : 'pending');
    if (runSyncAppraisalWithDirector && appraisal) {
      const signed = n => n > 0 ? `+${n}` : String(n);
      nextNarrative.lastChange += ` Bond ${signed(session.affinity - beforeState.affinity)}; trust ${signed(session.trust - beforeState.trust)}; strain ${signed(session.strain - beforeState.strain)}.`;
    }
    session.narrativeState = nextNarrative;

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
    await pipeline.sessionsRepo.appendMessages(session, newlyAdded, { events, autoAgreeMessageId });

    scheduleCharacterPostTurn(pipeline, {
      userText: message,
      aiText: cleanText,
      character,
      session,
      directorEffort: effectiveDirectorEffort,
      storySummary,
      provider: effectiveProvider,
      appraisal,
      appraisalJob: runSyncAppraisalWithDirector
        ? null
        : {
            character,
            session,
            sessionSnapshot: sessionSnapshotForAppraisal,
            beforeState,
            userMsgObj,
            aiMsgObj,
            userText: trimmedMessage,
            history: effectiveHistory,
            memories: context.memories,
            persona: personaContext,
            pinnedMessages,
            storySummary,
            retrievedMemories: relevantMemories,
            expectedRevision: session.revision,
            expectedMessageCount: session.messages.length
          }
    });

    const memoriesUsed = relevantMemories.length + context.memories.length;
    turnSpan.setAttributes({
      'turn.latency_ms': Date.now() - turnStartedAt,
      'turn.output_chars': cleanText.length,
      'turn.memories_used': memoriesUsed,
      'turn.appraisal_status': appraisal ? 'verified' : 'pending'
    });

    return {
      response: cleanText || 'AI did not respond',
      sessionId: session.id,
      directorEffort: effectiveDirectorEffort,
      ...(directorBeat ? { directorBeat } : {}),
      userMessage: userMsgObj.toJSON(),
      aiMessage: aiMsgObj.toJSON(),
      memoriesUsed,
      relationship: newRelState
    };
  } finally {
    turnDeadline.dispose();
  }
    }
  );
}
