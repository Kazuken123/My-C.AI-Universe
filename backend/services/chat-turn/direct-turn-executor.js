import { config } from '../../config/index.js';
import { enforceProviderAccess } from '../../ai/index.js';
import { resolveStoredProviderName, resolveProviderForCharacter } from '../../ai/providerSelection.js';
import { ValidationError, NotFoundError } from '../../core/errors.js';
import { backgroundTaskRegistry } from '../../core/background-tasks.js';
import { withSpan, OpenInferenceSpanKind, SemanticConventions } from '../../core/tracing.js';
import { createStreamSanitizer } from '../relationship.service.js';
import { snapshot } from '../../models/ChatSession.js';
import { resolveDirectorEffort } from '../story-director.service.js';
import { tryHandleCharacterSlashCommand } from './slash-commands.js';
import {
  buildNewCharacterSession,
  prepareNarrativeState,
  resolveActivePersona
} from './turn-context.js';

function scheduleCharacterPostTurn(pipeline, {
  userText,
  aiText,
  character,
  session,
  directorEffort = 'low',
  storySummary = '',
  provider = 'gemini'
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

  pipeline.scheduleBackground(() => {
    if (aiText && !session.narrativeState?.version) {
      backgroundTaskRegistry.track(
        pipeline.memoryService.detectAndStoreFromTurn(userText, aiText, character.id, session.id).catch(err => {
          console.warn('[CHAT PIPELINE] Background memory extraction warning:', err.message);
        }),
        'memory.detectAndStoreFromTurn'
      );
    }

    if (session.messages.length >= 24) {
      backgroundTaskRegistry.track(
        pipeline.memoryService.updateRollingStorySummary(session, character).catch(err => {
          console.warn('[CHAT PIPELINE] Background rolling summary warning:', err.message);
        }),
        'memory.updateRollingStorySummary'
      );
    }

    if (
      directorEffort === 'low' &&
      typeof pipeline.storyDirector?.planNextDirectBeat === 'function'
    ) {
      backgroundTaskRegistry.track(
        (async () => {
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
        })().catch(err => {
          console.warn('[CHAT PIPELINE] Direct low-tier lookahead warning:', err?.message || err);
        }),
        'chat.directorLookahead'
      );
    }
  });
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

    reply = await pipeline.ai.chat(character.toJSON(), regeneratePrompt, historyBeforeContinuation, regenOptions);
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

    reply = await pipeline.ai.chat(character.toJSON(), precedingUserMsg, historyBeforeLastModel, regenOptions);
  }

  const { cleanText } = pipeline.relationshipService.extractAndStripStateTag(reply);
  if (!cleanText.trim()) throw new Error('Empty character response');

  const newVar = targetModelMsg.addVariant(cleanText);
  session.touch();
  await pipeline.sessionsRepo.appendVariant(session, targetModelMsg, newVar);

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
  { sessionById = null, provider, reasoningLevel, directorEffort: optDirectorEffort, onReady, onToken, onThought, onDirector } = {}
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

  const [character, sessionLookup, preloadedPersona] = await Promise.all([
    pipeline.charsRepo.findById(charId),
    sessionId
      ? Promise.resolve(sessionById)
      : (userId ? pipeline.sessionsRepo.findLatestForCharacter(charId, userId) : Promise.resolve(null)),
    personaId ? pipeline.personasRepo.findById(personaId, userId) : Promise.resolve(null)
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
  const activePersona = await resolveActivePersona({
    personasRepo: pipeline.personasRepo,
    preloadedPersona,
    sessionPersonaId: session?.personaId,
    userId
  });

  let isNewSession = false;
  let initialEvent = null;
  if (!session) {
    const created = buildNewCharacterSession(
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
  const effectiveDirectorEffort = resolveDirectorEffort(
    directorEffortExplicit ? (inputDirectorEffort ?? optDirectorEffort) : undefined,
    session,
    { mode: 'character' }
  );
  if (directorEffortExplicit || !session.storyConfig?.directorEffort) {
    session.storyConfig = { ...(session.storyConfig || {}), directorEffort: effectiveDirectorEffort };
  }
  const effectiveProvider = enforceProviderAccess(
    resolveProviderForCharacter(character, provider ?? resolveStoredProviderName(session.provider)),
    user
  );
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

  const [relevantMemories, storySummary] = await withSpan(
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
        pipeline.memoryService.retrieveRelevantMemories(queryForMemory, charId, 4, session.id),
        pipeline.memoryService.getSessionStorySummary(session.id)
      ]);
      memSpan.setAttributes({
        'retrieval.documents_count': Array.isArray(memoriesResult) ? memoriesResult.length : 0,
        'retrieval.has_story_summary': Boolean(summaryResult && String(summaryResult).trim())
      });
      return [memoriesResult, summaryResult];
    }
  );

  const beforeState = snapshot(session);
  const personaContext = activePersona ? activePersona.toJSON() : null;
  const shouldRunDirector = !regenerate && typeof pipeline.storyDirector?.evaluateDirectBeat === 'function';
  const characterJson = typeof character.toJSON === 'function' ? character.toJSON() : character;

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
      evaluate: !regenerate && !isContinue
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

  const { context, appraisal, evaluatedState, aiOptions } = turnContext;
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
      aiOptions
    });
    turnSpan.setAttributes({
      'turn.latency_ms': Date.now() - turnStartedAt,
      'turn.output_chars': typeof regenResult?.response === 'string' ? regenResult.response.length : 0,
      'turn.regenerated': true
    });
    return regenResult;
  }

  const prevModelMsg = Array.isArray(session.messages)
    ? session.messages.slice().reverse().find(m => m.role === 'model')
    : null;
  const autoAgreeMessageId = (prevModelMsg && Array.isArray(prevModelMsg.variants) && prevModelMsg.variants.length > 1 && !prevModelMsg.rating)
    ? prevModelMsg.id
    : null;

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

    const rawReply = await pipeline.ai.chat(character.toJSON(), continuationPrompt, effectiveHistory, aiOptions);
    const { cleanText, thought } = pipeline.relationshipService.extractAndStripStateTag(rawReply);

    if (!cleanText.trim()) throw new Error('Empty character response');

    const newAiMsg = session.addMessage({
      role: 'model',
      content: cleanText,
      metadata: {
        internalThought: thought || null,
        ...(directorBeat ? { directorBeat } : {})
      }
    });
    if (autoAgreeMessageId && prevModelMsg) prevModelMsg.rating = 4;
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
      for await (const chunk of pipeline.ai.chatStream(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions)) {
        fullReply += chunk;
        sanitizer.push(chunk);
      }
      sanitizer.flush();
    } catch (streamErr) {
      console.warn('[CHAT PIPELINE] Streaming fallback:', streamErr.message);
      if (fullReply) throw streamErr;
      fullReply = await pipeline.ai.chat(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions);
      const { cleanText: fallbackClean } = pipeline.relationshipService.extractAndStripStateTag(fullReply);
      onToken?.(fallbackClean);
    }
  } else {
    fullReply = await pipeline.ai.chat(character.toJSON(), trimmedMessage, effectiveHistory, aiOptions);
  }

  const { cleanText, thought } = pipeline.relationshipService.extractAndStripStateTag(fullReply);
  if (!cleanText.trim()) throw new Error('Empty character response');

  const userMsgObj = session.addMessage({ role: 'user', content: trimmedMessage });
  const aiMsgObj = session.addMessage({
    role: 'model',
    content: cleanText,
    metadata: {
      internalThought: thought || streamedThought || null,
      ...(directorBeat ? { directorBeat } : {})
    }
  });
  if (autoAgreeMessageId && prevModelMsg) prevModelMsg.rating = 4;
  session.touch();

  Object.assign(session, evaluatedState);
  session.narrativeState = prepareNarrativeState(session, appraisal, userMsgObj);
  delete session.narrativeState.directorPreplan;
  if (directorState) {
    session.narrativeState.director = directorState;
  }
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
  await pipeline.sessionsRepo.appendMessages(session, newlyAdded, { events, autoAgreeMessageId });

  scheduleCharacterPostTurn(pipeline, {
    userText: message,
    aiText: cleanText,
    character,
    session,
    directorEffort: effectiveDirectorEffort,
    storySummary,
    provider: effectiveProvider
  });

  const memoriesUsed = relevantMemories.length + context.memories.length;
  turnSpan.setAttributes({
    'turn.latency_ms': Date.now() - turnStartedAt,
    'turn.output_chars': cleanText.length,
    'turn.memories_used': memoriesUsed,
    'turn.appraisal_status': appraisal ? 'verified' : 'unavailable'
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
    }
  );
}
