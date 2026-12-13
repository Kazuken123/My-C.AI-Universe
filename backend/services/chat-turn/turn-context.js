import {
  ChatSession,
  ChatMessage,
  RELATIONSHIP_KEYS,
  snapshot,
  textFingerprint,
  memoryKey,
  activeMemories
} from '../../models/ChatSession.js';
import { appraisalService } from '../appraisal.service.js';
import { relationshipService } from '../relationship.service.js';
import { responsePreferencesService } from '../response-preferences.service.js';
import { normalizeReasoningLevel } from '../../ai/providers/colabGlm.js';
import { generateDefaultGreeting } from '../../core/character-defaults.js';
import { config } from '../../config/index.js';
import { withSpan, withSyncSpan, OpenInferenceSpanKind, SemanticConventions } from '../../core/tracing.js';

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
  if (appraisal.characterAgenda) {
    state.characterAgenda = appraisal.characterAgenda;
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
    characterAgenda: state.characterAgenda || null,
    memories: [...activeMemories(state)]
      .sort((a, b) => score(b) - score(a) || String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 8)
      .map(m => ({ ...m, key: memoryKey(m) }))
  };
}

export function getValidatedLookaheadAppraisal(session) {
  const lookahead = session?.narrativeState?.lookaheadAppraisal;
  if (!lookahead || !lookahead.appraisal || typeof lookahead.appraisal !== 'object') {
    return null;
  }
  const currentRevision = session?.revision;
  const currentMessageCount = Array.isArray(session?.messages) ? session.messages.length : 0;
  if (
    lookahead.sourceRevision !== undefined &&
    currentRevision !== undefined &&
    Number(lookahead.sourceRevision) !== Number(currentRevision)
  ) {
    return null;
  }
  if (
    lookahead.sourceMessageCount !== undefined &&
    Number(lookahead.sourceMessageCount) !== currentMessageCount
  ) {
    return null;
  }
  return lookahead;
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
  useLookahead = false,
  precomputedLookahead = undefined,
  writingPreferences: preloadedPreferences = undefined,
  userId = null,
  preloadedPreferenceRows = undefined,
  preloadedPreferencePersonaId = undefined,
  appraiser = appraisalService,
  relationships = relationshipService,
  preferences = responsePreferencesService
}) {
  const context = narrativeContext(session, query);
  const resolvedPersonaId = persona?.id || null;
  const canSplitPreferences = Boolean(
    userId &&
    preloadedPreferences === undefined &&
    typeof preferences?.loadRows === 'function' &&
    typeof preferences?.selectFromRows === 'function'
  );
  const canUsePreloadedPreferences = Boolean(
    canSplitPreferences &&
    preloadedPreferenceRows !== undefined &&
    (preloadedPreferencePersonaId ?? null) === resolvedPersonaId
  );

  // If a speculative preload promise was passed for a different personaId (or unused), prevent unhandled rejection.
  if (preloadedPreferenceRows && !canUsePreloadedPreferences && typeof preloadedPreferenceRows.catch === 'function') {
    preloadedPreferenceRows.catch(() => {});
  }

  const preferenceRowsPromise = canSplitPreferences
    ? (canUsePreloadedPreferences
        ? Promise.resolve(preloadedPreferenceRows)
        : preferences.loadRows({
            userId,
            characterId: character.id,
            personaId: resolvedPersonaId
          }))
    : Promise.resolve(null);

  let appraisal;
  let evaluatedState;
  let preferenceRows;

  if (useLookahead) {
    appraisal = withSyncSpan(
      'turn.appraisal',
      {
        kind: OpenInferenceSpanKind.EVALUATOR,
        attributes: {
          'character.id': character?.id,
          [SemanticConventions.SESSION_ID]: session?.id,
          'appraisal.provider': session?.provider || provider,
          'appraisal.mode': 'lookahead'
        }
      },
      (appraisalSpan) => {
        const lookahead = precomputedLookahead !== undefined
          ? precomputedLookahead
          : getValidatedLookaheadAppraisal(session);
        const result = lookahead?.appraisal || null;
        appraisalSpan.setAttributes({
          'appraisal.status': result ? 'verified' : 'pending',
          'appraisal.intent': result?.intent,
          'appraisal.mood': result?.mood,
          'appraisal.memories_extracted': Array.isArray(result?.memories) ? result.memories.length : 0
        });
        return result;
      }
    );
    preferenceRows = await preferenceRowsPromise;
    // Lookahead appraisal deltas were already committed to session state post-turn;
    // evaluate deterministically with appraisal: null to preserve scores without double-counting.
    evaluatedState = relationships.evaluateAppraisal({ userText: message || '', session, character, appraisal: null });
  } else {
    const appraisalPromise = evaluate
      ? withSpan(
          'turn.appraisal',
          {
            kind: OpenInferenceSpanKind.EVALUATOR,
            attributes: {
              'character.id': character?.id,
              [SemanticConventions.SESSION_ID]: session?.id,
              'appraisal.provider': session?.provider || provider,
              'appraisal.mode': 'sync'
            }
          },
          async (appraisalSpan) => {
            const result = await appraiser.appraise({
              character,
              session,
              userText: message.trim(),
              history,
              memories: context.memories,
              persona,
              pinnedMessages,
              storySummary,
              retrievedMemories: memories
            });
            appraisalSpan.setAttributes({
              'appraisal.status': result ? 'verified' : 'unavailable',
              'appraisal.intent': result?.intent,
              'appraisal.mood': result?.mood,
              'appraisal.memories_extracted': Array.isArray(result?.memories) ? result.memories.length : 0
            });
            return result;
          }
        )
      : Promise.resolve(null);

    [appraisal, preferenceRows] = await Promise.all([
      appraisalPromise,
      preferenceRowsPromise
    ]);
    evaluatedState = relationships.evaluateAppraisal({ userText: message || '', session, character, appraisal });
  }

  // Review examples steer writing only; they never enter appraisal or story state.
  let writingPreferences = preloadedPreferences !== undefined ? preloadedPreferences : null;
  if (preloadedPreferences === undefined && userId) {
    if (canSplitPreferences) {
      writingPreferences = preferences.selectFromRows(preferenceRows, {
        stage: evaluatedState.relationshipStage,
        mood: evaluatedState.relationshipMood,
        message,
        setup: storySummary || ''
      });
    } else {
      writingPreferences = await preferences.forContext({
        userId,
        characterId: character.id,
        personaId: resolvedPersonaId,
        stage: evaluatedState.relationshipStage,
        mood: evaluatedState.relationshipMood,
        message,
        setup: storySummary || ''
      });
    }
  }
  return {
    context,
    appraisal,
    evaluatedState,
    aiOptions: {
      requireComplete: true,
      appraisalManaged: true,
      narrativeContext: {
        ...context,
        scene: appraisal?.scene || context.scene,
        characterAgenda: appraisal?.characterAgenda || context.characterAgenda || null
      },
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

export function buildNewCharacterSession(character, personaId = null, provider = 'gemini', title = '', userId = null) {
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

export async function resolveActivePersona({ personasRepo, preloadedPersona = null, sessionPersonaId = null, userId = null }) {
  let activePersona = preloadedPersona;
  if (!activePersona && sessionPersonaId && typeof personasRepo.findByIdOrDefault === 'function') {
    return await personasRepo.findByIdOrDefault(sessionPersonaId, userId);
  }
  if (!activePersona && sessionPersonaId) {
    activePersona = await personasRepo.findById(sessionPersonaId, userId);
  }
  if (!activePersona) {
    activePersona = await personasRepo.findDefault(userId);
  }
  return activePersona;
}
