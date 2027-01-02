'use client';

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import type { Character } from '@/types/character';
import type { ChatSession, ChatMessage, RelationshipMetrics } from '@/types/chat';
import type { UserPersona } from '@/types/persona';
import { api } from '@/lib/api';
import { getErrorMessage, isAbortError } from '@/lib/client-resilience';
import { AccountScopeChangedError, ApiError } from '../../../shared/client/universe-client.js';
import { getAuthTokenVersion } from '../../../shared/client/auth-token.js';
import {
  resolveSupportedProvider,
  sanitizeTextForSpeech,
  setActiveSessionForCharacter,
  type GlmReasoningLevel,
} from '@/lib/chat-utils';
import type { GlmEndpointStatus } from '@/types/api';
import { createStreamingBufferStore, type StreamingBufferStore } from '@/lib/streaming-buffer-store';
import { ChatSessionModel } from '../../../shared/client/chat-session-model.js';
import { characterChatHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { playUiCue } from '@/lib/sound-effects';
import { ChatHeader } from './chat-header';
import { ChatMessages } from './chat-messages';
import { ChatInput } from './chat-input';
import { ChatSkeleton } from './chat-skeleton';
import { ChatDrawerMemories } from './chat-drawer-memories';
import { ChatDrawerHistory } from './chat-drawer-history';
import { RelationshipDirectorModal } from './relationship-director-modal';
import { VoicePickerModal } from '../characters/voice-picker-modal';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { StatusBanner } from '@/components/ui/status-banner';

export interface ChatViewProps {
  characterId: string;
  initialSessionId?: string | null;
}

export function ChatView({
  characterId,
  initialSessionId,
}: ChatViewProps) {
  const { user, loading: authLoading } = useAuth();
  const { accountPreferences } = useUserPreferences();
  const isAdmin = user?.role === 'admin';
  const userIdRef = useRef<string | undefined>(user?.id);
  userIdRef.current = user?.id;
  const accountPreferencesRef = useRef(accountPreferences);
  accountPreferencesRef.current = accountPreferences;

  // State
  const [character, setCharacter] = useState<Character | null>(null);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string>('persona_default');
  const [aiProvider, setAiProvider] = useState<string>('gemini');
  const [reasoningLevel, setReasoningLevel] = useState<GlmReasoningLevel>('off');
  const [glmStatus, setGlmStatus] = useState<GlmEndpointStatus | null>(null);
  const [autoTTS, setAutoTTS] = useState(accountPreferences.audio.autoTTS);
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Loading & Error states
  const [loading, setLoading] = useState(true);
  const [loadedAccountId, setLoadedAccountId] = useState<string | null>(null);
  const loadedAccountIdRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionRequest = useRef(0);
  const pendingSessionChange = useRef(false);
  const [switchingSession, setSwitchingSession] = useState(false);

  // Streaming state
  const [actionError, setActionError] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  // Modals & Drawers
  const [isMemoriesOpen, setIsMemoriesOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isRelationshipModalOpen, setIsRelationshipModalOpen] = useState(false);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const streamOpRef = useRef(0);
  const draftsByScopeRef = useRef<Map<string, string>>(new Map());
  const pendingRecoveryRef = useRef<Map<string, {
    opId: number;
    scopeKey: string;
    sessionId: string;
    accountId: string | null;
    text: string;
    kind?: 'message' | 'continue';
    previousIds: Set<string>;
    status: 'in_flight' | 'uncommitted' | 'ambiguous' | 'committed';
    userMessage?: ChatMessage;
    aiMessage?: ChatMessage;
    relationship?: RelationshipMetrics;
    refreshedSession?: ChatSession;
  }>>(new Map());
  const checkingRecoveryRef = useRef<string | null>(null);
  const [checkingRecovery, setCheckingRecovery] = useState<string | null>(null);
  type RecoveredDraft = { id: string; scopeKey: string; text: string };
  const [recoveredDrafts, setRecoveredDrafts] = useState<Map<string, RecoveredDraft>>(() => new Map());
  const offerRecoveredDraft = useCallback((draft: RecoveredDraft) => {
    setRecoveredDrafts(previous => {
      if (previous.has(draft.id)) return previous;
      return new Map(previous).set(draft.id, draft);
    });
  }, []);
  const handleConsumeRecoveredDraft = useCallback((id: string) => {
    setRecoveredDrafts(previous => {
      if (!previous.has(id)) return previous;
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, []);
  const streamingBufferStoreRef = useRef<StreamingBufferStore | null>(null);
  if (!streamingBufferStoreRef.current) {
    streamingBufferStoreRef.current = createStreamingBufferStore();
  }
  const variantMutationRef = useRef(new Map<string, (() => void) & { isCurrent: () => boolean }>());
  const sessionModelRef = useRef<ChatSessionModel<ChatSession, Character> | null>(null);
  if (!sessionModelRef.current) {
    // Keep the shared model's debounce intact, but hold the generation/check gate
    // until its queued variant mutation actually settles, including network time.
    const trackedClient = new Proxy(api, {
      get(target, property, receiver) {
        if (property === 'updateChatMessage') {
          return async (...args: Parameters<typeof api.updateChatMessage>) => {
            const key = JSON.stringify([args[0], args[1]]);
            const finish = variantMutationRef.current.get(key);
            variantMutationRef.current.delete(key);
            try {
              if (!finish?.isCurrent()) throw new Error('Variant selection scope changed');
              return await api.updateChatMessage(...args);
            } finally { finish?.(); }
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    sessionModelRef.current = new ChatSessionModel<ChatSession, Character>({ client: trackedClient });
  }

  // Stable refs for row action callbacks so memoized ChatMessageRow props stay referentially stable
  const sessionRef = useRef<ChatSession | null>(session);
  sessionRef.current = session;
  const characterRef = useRef<Character | null>(character);
  characterRef.current = character;
  const aiProviderRef = useRef<string>(aiProvider);
  aiProviderRef.current = aiProvider;
  const reasoningLevelRef = useRef<GlmReasoningLevel>(reasoningLevel);
  reasoningLevelRef.current = reasoningLevel;
  const activePersonaIdRef = useRef<string>(activePersonaId);
  activePersonaIdRef.current = activePersonaId;
  const autoTTSRef = useRef<boolean>(autoTTS);
  autoTTSRef.current = autoTTS;
  const isStreamingRef = useRef<boolean>(isStreaming);
  isStreamingRef.current = isStreaming;
  const sessionRevisionRef = useRef<number>(0);
  const generationRef = useRef<symbol | null>(null);
  const activeMutationsRef = useRef(new Set<symbol>());
  const [mutationCount, setMutationCount] = useState(0);
  const blockedByRecovery = useCallback(() => {
    const scope = `${userIdRef.current || 'guest'}:${sessionRef.current?.id || 'none'}`;
    const status = pendingRecoveryRef.current.get(scope)?.status;
    return status === 'ambiguous' || status === 'in_flight';
  }, []);
  const beginGeneration = useCallback(() => {
    if (generationRef.current || isStreamingRef.current || activeMutationsRef.current.size
      || pendingSessionChange.current || blockedByRecovery()) return null;
    const token = Symbol('generation');
    generationRef.current = token;
    // Reserve the session revision before any await or early command branch.
    // Older manual-refresh GETs must not overwrite a newer generation result.
    sessionRevisionRef.current += 1;
    return token;
  }, [blockedByRecovery]);
  const finishGeneration = useCallback((token: symbol) => {
    if (generationRef.current === token) generationRef.current = null;
  }, []);
  const mutationAllowed = useCallback(() => !generationRef.current && !isStreamingRef.current
    && !activeMutationsRef.current.size && !pendingSessionChange.current && !blockedByRecovery(), [blockedByRecovery]);
  const beginMutation = useCallback(() => {
    if (!mutationAllowed()) return null;
    const token = Symbol('mutation');
    const account = userIdRef.current;
    const scope = sessionRef.current?.id;
    const request = sessionRequest.current;
    const authVersion = getAuthTokenVersion();
    activeMutationsRef.current.add(token);
    setMutationCount(activeMutationsRef.current.size);
    sessionRevisionRef.current += 1;
    return Object.assign(() => {
      if (!activeMutationsRef.current.delete(token)) return;
      sessionRevisionRef.current += 1;
      setMutationCount(activeMutationsRef.current.size);
    }, { isCurrent: () => activeMutationsRef.current.has(token) && userIdRef.current === account
      && sessionRef.current?.id === scope && sessionRequest.current === request && getAuthTokenVersion() === authVersion });
  }, [mutationAllowed]);

  useEffect(() => {
    setAutoTTS(accountPreferences.audio.autoTTS);
  }, [accountPreferences.audio.autoTTS]);

  const safeRefreshSession = useCallback(async (targetSessionId: string): Promise<ChatSession | null> => {
    const rev = ++sessionRevisionRef.current;
    const account = userIdRef.current;
    const request = sessionRequest.current;
    const authVersion = getAuthTokenVersion();
    const refreshed = await api.getChatSession(targetSessionId);
    if (sessionRevisionRef.current !== rev || sessionRef.current?.id !== targetSessionId || blockedByRecovery()
      || account !== userIdRef.current || request !== sessionRequest.current || authVersion !== getAuthTokenVersion()) {
      return null;
    }
    setSession((current) => (current?.id === targetSessionId ? refreshed : current));
    return refreshed;
  }, [blockedByRecovery]);

  useEffect(() => {
    const model = sessionModelRef.current;
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      model?.destroy();
    };
  }, []);

  // Relationship metrics
  const relationship: RelationshipMetrics = session?.relationship || {
    changeReason: session?.narrativeState?.lastChange,
    emotionIntensity: session?.narrativeState?.emotion?.intensity,
    affinity: session?.affinity ?? character?.initialAffinity ?? character?.initial_affinity ?? 0,
    trust: session?.trust ?? session?.affinity ?? character?.initialAffinity ?? character?.initial_affinity ?? 0,
    strain: session?.strain ?? 0,
    relationshipStage: session?.relationshipStage || character?.initialRelationshipStage || character?.initial_relationship_stage || 'Stranger / Neutral',
    relationshipMood: session?.relationshipMood || 'Calm',
  };

  // Character Voice & Web Speech API synthesis
  const speakText = useCallback(async (rawText: string, messageId?: string, variantIndex?: number, sessionIdOverride?: string) => {
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const currentSession = sessionRef.current;
    const currentCharacter = characterRef.current;
    const currentVoiceId = currentSession?.voiceIdOverride || currentSession?.voice_id_override || currentCharacter?.voiceId || currentCharacter?.voice_id;
    const targetSessionId = sessionIdOverride || currentSession?.id;
    const accountId = userIdRef.current;
    const authVersion = getAuthTokenVersion();
    const isCurrent = () => userIdRef.current === accountId && getAuthTokenVersion() === authVersion
      && sessionRef.current?.id === targetSessionId;
    const isPersistedTurn = Boolean(
      targetSessionId &&
      !targetSessionId.startsWith('session_local_') &&
      messageId &&
      !messageId.startsWith('msg_greet_') &&
      !messageId.startsWith('msg_model_')
    );

    if (currentVoiceId && isPersistedTurn && targetSessionId && messageId) {
      try {
        setIsSpeaking(true);
        const audioBlob = await api.synthesizeMessageVoice({
          sessionId: targetSessionId,
          messageId,
          variantIndex: variantIndex ?? 0
        });

        if (!isCurrent()) return;
        const blobUrl = URL.createObjectURL(audioBlob);
        activeBlobUrlRef.current = blobUrl;
        const audio = new Audio(blobUrl);
        audio.volume = accountPreferencesRef.current.audio.voiceVolume;
        currentAudioRef.current = audio;

        const onFinished = () => {
          if (currentAudioRef.current !== audio) return;
          setIsSpeaking(false);
          currentAudioRef.current = null;
          if (activeBlobUrlRef.current) {
            URL.revokeObjectURL(activeBlobUrlRef.current);
            activeBlobUrlRef.current = null;
          }
        };

        audio.onended = onFinished;
        audio.onerror = onFinished;
        await audio.play();
        return;
      } catch (voiceErr: any) {
        if (!isCurrent()) return;
        console.warn('[ChatView] Fish Audio playback notice, falling back to browser speech:', voiceErr.message);
      }
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setIsSpeaking(false);
      return;
    }

    const clean = sanitizeTextForSpeech(rawText);

    if (!clean) {
      setIsSpeaking(false);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.volume = accountPreferencesRef.current.audio.voiceVolume;
    utterance.rate = accountPreferencesRef.current.audio.speechRate;
    setIsSpeaking(true);

    const onEnd = () => { if (isCurrent()) setIsSpeaking(false); };
    utterance.onend = onEnd;
    utterance.onerror = onEnd;

    window.speechSynthesis.speak(utterance);
  }, []);

  const handleSelectSessionVoice = async (voiceId: string, voiceName: string) => {
    if (session?.id) {
      const finish = beginMutation();
      if (!finish) return;
      try {
        const res = await api.updateSessionVoice(session.id, {
          voiceIdOverride: voiceId,
          voiceNameOverride: voiceName
        });
        if (!finish.isCurrent()) return;
        setSession((current) => {
          if (current?.id !== session.id) return current;
          return {
            ...current,
            voiceIdOverride: res.voiceIdOverride,
            voice_id_override: res.voiceIdOverride,
            voiceNameOverride: res.voiceNameOverride,
            voice_name_override: res.voiceNameOverride,
            ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
          };
        });
      } catch (err: any) {
        console.warn('Failed to update session voice override:', err.message);
      } finally { finish(); }
    }
  };

  const activateSession = useCallback((next: ChatSession, defaultPersonaId: string) => {
    if (next.characterId !== characterId) throw new Error('This chat belongs to another character.');
    streamOpRef.current += 1;
    generationRef.current = null;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setIsStreaming(false);
    streamingBufferStoreRef.current?.reset();
    const scopeKey = `${userIdRef.current || 'guest'}:${next.id}`;
    const pending = pendingRecoveryRef.current.get(scopeKey);
    let resolvedNext = next;
    if (pending && pending.accountId === (userIdRef.current ?? null)) {
      const committedInNext = next.messages.some(
        (m) => (pending.kind === 'continue' ? m.role === 'model' : m.role === 'user' && m.content === pending.text) && !pending.previousIds.has(m.id)
      );
      if (pending.status === 'committed') {
        pendingRecoveryRef.current.delete(scopeKey);
        if (!committedInNext && pending.refreshedSession) {
          resolvedNext = pending.refreshedSession;
        } else if (!committedInNext && pending.userMessage) {
          const updatedMessages = [...next.messages];
          if (!updatedMessages.some((m) => m.id === pending.userMessage!.id)) {
            updatedMessages.push(pending.userMessage);
          }
          if (pending.aiMessage && !updatedMessages.some((m) => m.id === pending.aiMessage!.id)) {
            updatedMessages.push(pending.aiMessage);
          }
          resolvedNext = {
            ...next,
            messages: updatedMessages,
            ...(pending.relationship ? {
              affinity: pending.relationship.affinity ?? next.affinity,
              trust: pending.relationship.trust ?? next.trust,
              strain: pending.relationship.strain ?? next.strain,
              relationshipStage: pending.relationship.relationshipStage ?? next.relationshipStage,
              relationshipMood: pending.relationship.relationshipMood ?? next.relationshipMood,
              relationship: pending.relationship,
            } : {}),
          };
        }
      } else if (committedInNext) {
        pendingRecoveryRef.current.delete(scopeKey);
      } else if (pending.status === 'uncommitted') {
        pendingRecoveryRef.current.delete(scopeKey);
        offerRecoveredDraft({ id: `${scopeKey}:${pending.opId}`, scopeKey, text: pending.text });
      } else if (pending.status === 'ambiguous') {
        // Retain this exact turn until the writer chooses to check it.
        setActionError(pending.kind === 'continue' ? 'Could not confirm whether the continuation was saved.' : 'Could not confirm whether your message was saved.');
      }
    }

    setActiveSessionForCharacter(characterId, resolvedNext.id);
    sessionModelRef.current?.setSession(resolvedNext, { defaultPersonaId });
    setAiProvider(resolveSupportedProvider(resolvedNext.provider, isAdmin));
    setActivePersonaId(resolvedNext.personaId || defaultPersonaId);
    setSession(resolvedNext);
  }, [characterId, isAdmin, offerRecoveredDraft]);

  useEffect(() => {
    if (!isAdmin) {
      setGlmStatus(null);
      return;
    }
    let cancelled = false;
    api.getColabGlmStatus({ silent: true })
      .then((status) => {
        if (!cancelled) setGlmStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const initWorkspace = useCallback(async () => {
    const request = ++sessionRequest.current;
    const expectedUserId = userIdRef.current ?? null;
    setLoading(true);
    setError(null);
    try {
      const [nextCharacter, nextPersonas, latestSessions] = await Promise.all([
        api.getCharacter(characterId),
        api.getPersonas().catch(() => [] as UserPersona[]),
        initialSessionId ? Promise.resolve([]) : api.getChatSessions(characterId),
      ]);
      if (request !== sessionRequest.current || (userIdRef.current ?? null) !== expectedUserId) return;

      const defaultPersona = nextPersonas.find(p => p.isDefault) || nextPersonas[0];
      const defaultPersonaId = defaultPersona?.id || 'persona_default';
      const targetId = initialSessionId || latestSessions[0]?.id;
      const next = targetId
        ? await api.getChatSession(targetId)
        : await api.createChatSession({
            characterId,
            provider: resolveSupportedProvider(accountPreferencesRef.current.storyDefaults.defaultProvider, isAdmin),
            personaId: defaultPersonaId,
          });

      if (request !== sessionRequest.current || (userIdRef.current ?? null) !== expectedUserId) return;
      activateSession(next, defaultPersonaId);
      setCharacter(nextCharacter);
      setPersonas(nextPersonas);
      loadedAccountIdRef.current = expectedUserId;
      setLoadedAccountId(expectedUserId);
    } catch (err: unknown) {
      if (request !== sessionRequest.current || (userIdRef.current ?? null) !== expectedUserId) return;
      loadedAccountIdRef.current = expectedUserId;
      setLoadedAccountId(expectedUserId);
      setError(err instanceof Error ? err.message : 'Failed to initialize chat workspace');
    } finally {
      if (request === sessionRequest.current) setLoading(false);
    }
  }, [characterId, initialSessionId, activateSession, isAdmin]);

  const invalidateSessionRequest = useCallback(() => {
    // Late responses from the previous route must not commit state.
    sessionRequest.current += 1;
    streamOpRef.current += 1;
    generationRef.current = null;
    pendingSessionChange.current = false;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setIsStreaming(false);
    streamingBufferStoreRef.current?.reset();
  }, []);

  const userId = user?.id;
  useLayoutEffect(() => {
    invalidateSessionRequest();
    currentAudioRef.current?.pause();
    currentAudioRef.current = null;
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    window.speechSynthesis?.cancel();
    setIsSpeaking(false);
    draftsByScopeRef.current.clear();
    pendingRecoveryRef.current.clear();
    sessionModelRef.current?.destroy();
    activeMutationsRef.current.clear();
    variantMutationRef.current.clear();
    setMutationCount(0);
    checkingRecoveryRef.current = null;
    setCheckingRecovery(null);
    setRecoveredDrafts(new Map());
    setSession(null);
    setCharacter(null);
    setPersonas([]);
    setActionError('');
    setError(null);
    loadedAccountIdRef.current = null;
    setLoadedAccountId(null);
    setLoading(Boolean(userId));
  }, [userId, invalidateSessionRequest]);

  useLayoutEffect(() => {
    if (authLoading || !userId) return;
    const timer = window.setTimeout(initWorkspace, 0);
    return () => {
      window.clearTimeout(timer);
      invalidateSessionRequest();
    };
  }, [authLoading, userId, initWorkspace, invalidateSessionRequest]);

  const changeSession = async (targetId?: string) => {
    if (isStreaming || generationRef.current || activeMutationsRef.current.size) {
      setActionError('Wait for the current action before switching chats.');
      return;
    }
    if (pendingSessionChange.current) return;
    if (targetId && targetId === session?.id) {
      setIsHistoryOpen(false);
      return;
    }

    const request = ++sessionRequest.current;
    pendingSessionChange.current = true;
    setSwitchingSession(true);
    setActionError('');
    try {
      const next = targetId
        ? await api.getChatSession(targetId)
        : await api.createChatSession({
            characterId,
            provider: resolveSupportedProvider(
              accountPreferencesRef.current.storyDefaults.defaultProvider,
              isAdmin
            ),
            personaId: activePersonaId,
          });
      if (request !== sessionRequest.current) return;

      const defaultPersona = personas.find(p => p.isDefault) || personas[0];
      activateSession(next, defaultPersona?.id || 'persona_default');
      setIsHistoryOpen(false);
    } catch {
      if (request !== sessionRequest.current) return;
      setActionError(targetId
        ? 'Could not open the selected chat. Try again from history.'
        : 'Could not start a new storyline. Try again.');
    } finally {
      if (request === sessionRequest.current) {
        pendingSessionChange.current = false;
        setSwitchingSession(false);
      }
    }
  };

  useLayoutEffect(() => {
    if (!session || session.characterId !== characterId || loading || error) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('session') === session.id) return;
    url.searchParams.set('session', session.id);
    window.history.replaceState(window.history.state, '', url);
  }, [session, characterId, loading, error]);

  // Send standard user message with real-time SSE streaming
  const handleSendMessage = async (text: string) => {
    if (!character || !session || isStreaming || pendingSessionChange.current) throw new Error('Conversation is busy');
    const generation = beginGeneration();
    if (!generation) throw new Error('Conversation is busy');

    // Handle in-chat /update command
    if (text.startsWith('/update ')) {
      const commandAccount = userIdRef.current;
      const commandAuthVersion = getAuthTokenVersion();
      const commandRequest = sessionRequest.current;
      const commandCurrent = () => generationRef.current === generation
        && userIdRef.current === commandAccount && getAuthTokenVersion() === commandAuthVersion
        && sessionRequest.current === commandRequest && sessionRef.current?.id === session.id;
      setIsStreaming(true);
      try {
        const res = await api.sendChatMessage({
          charId: character.id,
          sessionId: session.id,
          message: text,
        });
        if (!commandCurrent()) return;
        if (res.characterUpdated) {
          setCharacter(res.characterUpdated);
        }
        const updatedSession = await api.getChatSession(session.id);
        if (!commandCurrent()) return;
        setSession(current => current?.id === session.id ? updatedSession : current);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Update command failed';
        if (commandCurrent()) setActionError(msg);
        throw err;
      } finally {
        if (generationRef.current === generation) {
          setIsStreaming(false);
          finishGeneration(generation);
        }
      }
      return;
    }

    // 1. Optimistically append user message
    const tempUserMsgId = `temp_user_${Date.now()}`;
    const userMsg: ChatMessage = {
      id: tempUserMsgId,
      role: 'user',
      content: text,
      selectedVariantIndex: 0,
      variants: [{ id: `v_${Date.now()}`, text, createdAt: new Date().toISOString() }],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
    };

    setSession((prev) => {
      if (prev?.id !== session.id) return prev;
      return {
        ...prev,
        messages: [...prev.messages, userMsg],
      };
    });

    const targetSessionId = session.id;
    const capturedAccountId = userIdRef.current ?? null;
    const scopeKey = `${capturedAccountId || 'guest'}:${targetSessionId}`;
    const opId = ++streamOpRef.current;
    const previousIds = new Set(session.messages.map((m) => m.id));
    pendingRecoveryRef.current.set(scopeKey, {
      opId,
      scopeKey,
      sessionId: targetSessionId,
      accountId: capturedAccountId,
      text,
      previousIds,
      status: 'in_flight',
    });
    sessionRevisionRef.current += 1;
    setActionError('');
    streamingBufferStoreRef.current?.reset();
    setIsStreaming(true);
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('send', accountPreferencesRef.current.audio.voiceVolume);
    }

    const memoryPayload = session.messages.slice(-40).map((m) => ({
      role: m.role,
      content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content,
    }));

    let accumulatedTokens = '';
    streamAbortRef.current?.abort();
    const abortController = new AbortController();
    streamAbortRef.current = abortController;

    try {
      await api.sendChatMessageStream(
        {
          charId: character.id,
          sessionId: targetSessionId,
          personaId: activePersonaId,
          provider: aiProvider,
          ...(aiProvider === 'colab_glm' ? { reasoningLevel } : {}),
          message: text,
          memory: memoryPayload,
        },
        // onToken: typewriter append (isolated to streaming store to avoid transcript re-renders)
        (token) => {
          if (streamOpRef.current !== opId || sessionRef.current?.id !== targetSessionId) return;
          accumulatedTokens += token;
          streamingBufferStoreRef.current?.append(token);
        },
        // onDone: finalized by backend
        async (doneChunk) => {
          if ((userIdRef.current ?? null) !== capturedAccountId) return;
          const entry = pendingRecoveryRef.current.get(scopeKey);
          if (!entry || entry.opId !== opId) return;
          const finalResponse = doneChunk.response || accumulatedTokens;
          const finalAiMsg: ChatMessage = doneChunk.aiMessage || {
            id: `msg_model_${Date.now()}`,
            role: 'model',
            content: finalResponse,
            selectedVariantIndex: 0,
            variants: [
              {
                id: `v_${Date.now()}`,
                text: finalResponse,
                createdAt: new Date().toISOString(),
              },
            ],
            isPinned: false,
            rating: 0,
            createdAt: new Date().toISOString(),
          };

          const finalUserMsg: ChatMessage = doneChunk.userMessage
            ? doneChunk.userMessage
            : userMsg;

          const activeScopeKey = `${userIdRef.current || 'guest'}:${sessionRef.current?.id || 'none'}`;
          if (activeScopeKey !== scopeKey) {
            pendingRecoveryRef.current.set(scopeKey, {
              ...entry,
              status: 'committed',
              userMessage: finalUserMsg,
              aiMessage: finalAiMsg,
              relationship: doneChunk.relationship,
            });
            return;
          }
          pendingRecoveryRef.current.delete(scopeKey);

          // Synchronously update session so messages transition cleanly without flicker
          setSession((prev) => {
            if (prev?.id !== targetSessionId) return prev;
            const hasTemp = prev.messages.some((m) => m.id === tempUserMsgId);
            const updatedMessages = hasTemp
              ? prev.messages.map((m) => (m.id === tempUserMsgId ? finalUserMsg : m))
              : prev.messages.some((m) => m.id === finalUserMsg.id)
                ? [...prev.messages]
                : [...prev.messages, finalUserMsg];
            if (!updatedMessages.some((m) => m.id === finalAiMsg.id)) {
              updatedMessages.push(finalAiMsg);
            }
            return {
              ...prev,
              id: doneChunk.sessionId || prev.id,
              messages: updatedMessages,
              affinity: doneChunk.relationship?.affinity ?? prev.affinity,
              trust: doneChunk.relationship?.trust ?? prev.trust,
              strain: doneChunk.relationship?.strain ?? prev.strain,
              relationshipStage: doneChunk.relationship?.relationshipStage ?? prev.relationshipStage,
              relationshipMood: doneChunk.relationship?.relationshipMood ?? prev.relationshipMood,
              relationship: doneChunk.relationship || prev.relationship,
            };
          });

          if (accountPreferencesRef.current.audio.soundEffects && finalResponse) {
            playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
          }
          if (autoTTSRef.current && finalResponse) {
            speakText(finalResponse, finalAiMsg.id, finalAiMsg.selectedVariantIndex ?? 0, doneChunk.sessionId || targetSessionId);
          }
        },
        { abortController }
      );
    } catch (streamErr: unknown) {
      if ((userIdRef.current ?? null) !== capturedAccountId) {
        return;
      }
      if (streamErr instanceof AccountScopeChangedError) {
        if (pendingRecoveryRef.current.get(scopeKey)?.opId === opId) {
          pendingRecoveryRef.current.delete(scopeKey);
          setSession(current => current?.id === targetSessionId
            ? { ...current, messages: current.messages.filter(message => message.id !== tempUserMsgId) }
            : current);
        }
        return;
      }
      const rejectedByAppRateLimit = streamErr instanceof ApiError && streamErr.rejectedByAppRateLimit;
      let refreshed: ChatSession | null = null;
      let readFailed = false;
      // The app limiter rejects before the turn starts. Other failures can occur after a commit.
      if (!rejectedByAppRateLimit) {
        try {
          refreshed = await api.getChatSession(targetSessionId);
        } catch (recoveryError) {
          if (recoveryError instanceof AccountScopeChangedError) return;
          readFailed = true;
        }
      }
      if ((userIdRef.current ?? null) !== capturedAccountId) {
        return;
      }

      const pendingEntry = pendingRecoveryRef.current.get(scopeKey);
      if (!pendingEntry || pendingEntry.opId !== opId) {
        // A newer operation on this scope superseded this in-flight request.
        return;
      }

      const activeScopeKey = `${userIdRef.current || 'guest'}:${sessionRef.current?.id || 'none'}`;
      const isActiveScope = activeScopeKey === scopeKey;

      if (readFailed) {
        if (isActiveScope) {
          pendingRecoveryRef.current.set(scopeKey, { ...pendingEntry, status: 'ambiguous' });
          setSession(prev => prev?.id === targetSessionId ? {...prev,messages:prev.messages.filter(m=>m.id!==tempUserMsgId)} : prev);
          setActionError('Could not confirm whether your message was saved.');
          return;
        }
        pendingRecoveryRef.current.set(scopeKey, { ...pendingEntry, status: 'ambiguous' });
        return;
      }

      const committed = Boolean(
        refreshed?.messages?.some((m) => m.role === 'user' && m.content === text && !previousIds.has(m.id))
      );
      if (committed) {
        if (isActiveScope && refreshed) {
          pendingRecoveryRef.current.delete(scopeKey);
          sessionModelRef.current?.setSession(refreshed, { defaultPersonaId: activePersonaIdRef.current });
          setSession((current) => (current?.id === targetSessionId ? refreshed : current));
          setActionError('Connection interrupted after your message was saved.');
        } else if (refreshed) {
          pendingRecoveryRef.current.set(scopeKey, {
            ...pendingEntry,
            status: 'committed',
            refreshedSession: refreshed,
          });
        } else {
          pendingRecoveryRef.current.delete(scopeKey);
        }
        return;
      }

      // Truly uncommitted on server
      if (isActiveScope && (refreshed || rejectedByAppRateLimit)) {
        pendingRecoveryRef.current.delete(scopeKey);
        if (refreshed) sessionModelRef.current?.setSession(refreshed, { defaultPersonaId: activePersonaIdRef.current });
        setSession((current) => current?.id === targetSessionId
          ? refreshed ?? { ...current, messages: current.messages.filter(message => message.id !== tempUserMsgId) }
          : current);
        offerRecoveredDraft({ id: `${scopeKey}:${opId}`, scopeKey, text });
        if (!isAbortError(streamErr)) {
          setActionError(getErrorMessage(streamErr, 'Connection interrupted. Review the conversation before sending again.'));
        }
        return;
      }

      pendingRecoveryRef.current.set(scopeKey, { ...pendingEntry, status: 'uncommitted' });
      return;
    } finally {
      finishGeneration(generation);
      if (streamAbortRef.current === abortController) {
        streamAbortRef.current = null;
      }
      if (streamOpRef.current === opId) {
        setIsStreaming(false);
        streamingBufferStoreRef.current?.reset();
      }
    }
  };

  // Checking an ambiguous turn never sends a message. Until the check succeeds,
  // keep both Send and Continue locked so a second action cannot unknowingly duplicate it.
  const checkAmbiguousTurn = async () => {
    const current = sessionRef.current;
    if (!current || pendingSessionChange.current || generationRef.current || activeMutationsRef.current.size) return;
    const account = userIdRef.current ?? null;
    const scope = `${account || 'guest'}:${current.id}`;
    const pending = pendingRecoveryRef.current.get(scope);
    if (!pending || pending.status !== 'ambiguous' || checkingRecoveryRef.current !== null) return;
    const authVersion = getAuthTokenVersion();
    const request = sessionRequest.current;
    const revision = sessionRevisionRef.current;
    const operation = streamOpRef.current;
    const key = `${scope}:${pending.opId}`;
    const isCurrent = () => (userIdRef.current ?? null) === account
      && getAuthTokenVersion() === authVersion && sessionRequest.current === request
      && sessionRef.current?.id === current.id
      && pendingRecoveryRef.current.get(scope) === pending;
    const unchanged = () => isCurrent() && sessionRevisionRef.current === revision && streamOpRef.current === operation
      && !generationRef.current && !activeMutationsRef.current.size;
    checkingRecoveryRef.current = key;
    setCheckingRecovery(key);
    try {
      const refreshed = await api.getChatSession(current.id);
      if (!unchanged()) {
        if (isCurrent()) setActionError('The conversation changed during the check. Check again before resending.');
        return;
      }
      if (refreshed.id !== current.id || refreshed.characterId !== current.characterId) {
        throw new Error('Unexpected conversation returned');
      }
      const committed = refreshed.messages.some(message =>
        (pending.kind === 'continue' ? message.role === 'model' : message.role === 'user' && message.content === pending.text) && !pending.previousIds.has(message.id));
      pendingRecoveryRef.current.delete(scope);
      sessionRevisionRef.current += 1;
      sessionModelRef.current?.setSession(refreshed, { defaultPersonaId: activePersonaIdRef.current });
      setSession(previous => previous?.id === current.id ? refreshed : previous);
      if (pending.kind === 'continue') {
        setActionError(committed ? 'A new reply is in the conversation. No continuation was resent.' : 'No new reply was in the latest conversation. One may still be saved later; verify before continuing again.');
      } else if (committed) {
        setActionError('Your message is already in the conversation. No message was resent.');
      } else {
        offerRecoveredDraft({ id: key, scopeKey: scope, text: pending.text });
        setActionError('Your message was not in the latest conversation, but may still be saved later. Review the recovered text and verify before sending again.');
      }
    } catch {
      if (isCurrent()) setActionError('Could not check the conversation. Your draft is kept; try checking again.');
    } finally {
      if (checkingRecoveryRef.current === key) {
        checkingRecoveryRef.current = null;
        setCheckingRecovery(null);
      }
    }
  };

  // Handle scene continuation (empty message turn)
  const handleContinueScene = async () => {
    if (!character || !session || isStreaming || pendingSessionChange.current) return;
    const generation = beginGeneration();
    if (!generation) return;
    const targetSessionId = session.id;
    const opId = ++streamOpRef.current;
    const account = userIdRef.current ?? null;
    const authVersion = getAuthTokenVersion();
    const stillCurrent = () => streamOpRef.current === opId && sessionRef.current?.id === targetSessionId
      && (userIdRef.current ?? null) === account && getAuthTokenVersion() === authVersion;
    const scope = `${account || 'guest'}:${targetSessionId}`;
    const previousIds = new Set(session.messages.map(message => message.id));
    sessionRevisionRef.current += 1;
    setActionError('');
    streamingBufferStoreRef.current?.reset();
    setIsStreaming(true);
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('send', accountPreferencesRef.current.audio.voiceVolume);
    }

    try {
      const res = await api.sendChatMessage({
        charId: character.id,
        sessionId: targetSessionId,
        personaId: activePersonaId,
        provider: aiProvider,
        ...(aiProvider === 'colab_glm' ? { reasoningLevel } : {}),
        message: '',
        continue: true,
      });

      if (!stillCurrent()) {
        return;
      }

      const finalAiMsg: ChatMessage = res.message || {
        id: `msg_model_${Date.now()}`,
        role: 'model',
        content: res.response || '',
        selectedVariantIndex: 0,
        variants: [{ id: `v_${Date.now()}`, text: res.response || '', createdAt: new Date().toISOString() }],
        isPinned: false,
        rating: 0,
        createdAt: new Date().toISOString(),
      };

      setSession((prev) => {
        if (prev?.id !== targetSessionId) return prev;
        return {
          ...prev,
          id: res.sessionId || prev.id,
          messages: [...prev.messages, finalAiMsg],
          affinity: res.relationship?.affinity ?? prev.affinity,
          trust: res.relationship?.trust ?? prev.trust,
          strain: res.relationship?.strain ?? prev.strain,
          relationshipStage: res.relationship?.relationshipStage ?? prev.relationshipStage,
          relationshipMood: res.relationship?.relationshipMood ?? prev.relationshipMood,
          relationship: res.relationship || prev.relationship,
        };
      });

      if (accountPreferencesRef.current.audio.soundEffects && res.response) {
        playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
      }
      if (autoTTS && res.response) {
        speakText(res.response, finalAiMsg.id, finalAiMsg.selectedVariantIndex ?? 0, res.sessionId || targetSessionId);
      }
    } catch (err: unknown) {
      if (!stillCurrent()) return;
      let refreshed: ChatSession | null = null;
      try { refreshed = await safeRefreshSession(targetSessionId); } catch { /* explicit check below */ }
      if (!stillCurrent()) return;
      const newReply = refreshed?.messages.some(message => message.role === 'model' && !previousIds.has(message.id));
      if (newReply) {
        setActionError('A new reply is in the conversation. No continuation was resent.');
      } else {
        pendingRecoveryRef.current.set(scope, { opId, scopeKey: scope, sessionId: targetSessionId, accountId: account, text: '', kind: 'continue', previousIds, status: 'ambiguous' });
        setActionError(refreshed
          ? 'No new reply was in the latest conversation, but it may still be saved later. Check the conversation before continuing again.'
          : 'Could not confirm whether the continuation was saved.');
      }
    } finally {
      finishGeneration(generation);
      if (streamOpRef.current === opId) {
        setIsStreaming(false);
        streamingBufferStoreRef.current?.reset();
      }
    }
  };

  // Variant Swiping (0ms optimistic update + 250ms debounced sync via ChatSessionModel)
  const handleSelectVariant = useCallback((messageId: string, index: number) => {
    const currentSession = sessionRef.current;
    if (!currentSession || generationRef.current || isStreamingRef.current || pendingSessionChange.current || blockedByRecovery()) return;
    const key = JSON.stringify([currentSession.id, messageId]);
    const existingFinish = variantMutationRef.current.get(key);
    if (!mutationAllowed() && (!existingFinish?.isCurrent() || activeMutationsRef.current.size !== 1)) return;
    sessionRevisionRef.current += 1;
    const model = sessionModelRef.current;
    if (!model) return;
    // The observable model does not receive every React turn update. Always
    // seed from current React state, never replace the entire newer transcript.
    model.setSession(currentSession);
    let finish = existingFinish;
    if (!finish) {
      finish = beginMutation() ?? undefined;
      if (!finish) return;
      variantMutationRef.current.set(key, finish);
    }
    const updatedMsg = model.swipeVariant(messageId, index, { isIndex: true });
    if (!updatedMsg) {
      if (!existingFinish) {
        variantMutationRef.current.delete(key);
        finish();
      }
      return;
    }
    setSession(previous => previous?.id !== currentSession.id ? previous : {
      ...previous,
      messages: previous.messages.map(message => message.id !== updatedMsg.id ? message : {
        ...message,
        selectedVariantIndex: updatedMsg.selectedVariantIndex,
        content: updatedMsg.content,
      }),
    });
  }, [blockedByRecovery, mutationAllowed, beginMutation]);

  // Regenerate new alternative take
  const handleRegenerate = useCallback(async (messageId: string) => {
    const currentCharacter = characterRef.current;
    const currentSession = sessionRef.current;
    if (!currentCharacter || !currentSession) return;
    const generation = beginGeneration();
    if (!generation) return;
    const operation = ++streamOpRef.current;
    const account = userIdRef.current;
    const current = () => streamOpRef.current === operation && sessionRef.current?.id === currentSession.id && userIdRef.current === account;
    sessionRevisionRef.current += 1;
    streamingBufferStoreRef.current?.reset();
    setIsStreaming(true);

    try {
      const currentProvider = aiProviderRef.current;
      const res = await api.sendChatMessage({
        charId: currentCharacter.id,
        sessionId: currentSession.id,
        personaId: activePersonaIdRef.current,
        provider: currentProvider,
        ...(currentProvider === 'colab_glm' ? { reasoningLevel: reasoningLevelRef.current } : {}),
        message: '',
        regenerate: true,
        messageId,
      });

      if (!current()) return;
      if (res.message) {
        setSession((prev) => {
          if (prev?.id !== currentSession.id) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) => (m.id === messageId ? res.message! : m)),
            relationshipMood: res.relationship?.relationshipMood ?? prev.relationshipMood,
            relationship: res.relationship || prev.relationship,
          };
        });
      } else {
        const updated = await api.getChatSession(res.sessionId || currentSession.id);
        if (!current()) return;
        setSession(current => current?.id === currentSession.id ? updated : current);
      }

      if (accountPreferencesRef.current.audio.soundEffects && res.response) {
        playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
      }
      if (autoTTSRef.current && res.response) {
        speakText(res.response, res.message?.id || messageId, res.message?.selectedVariantIndex ?? 0, res.sessionId || currentSession.id);
      }
    } catch (err: unknown) {
      if (!current()) return;
      try {
        await safeRefreshSession(currentSession.id);
      } catch {
        // Keep current client view if reload fails
      }
      if (current()) {
        setActionError(getErrorMessage(err, 'Could not generate a new take right now. Please try again.'));
      }
    } finally {
      if (generationRef.current === generation) {
        finishGeneration(generation);
        setIsStreaming(false);
        streamingBufferStoreRef.current?.reset();
      }
    }
  }, [safeRefreshSession, speakText, beginGeneration, finishGeneration]);

  // Pin message to character memory
  const handlePinMessage = useCallback(async (messageId: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession) return;
    const msg = currentSession.messages.find((m) => m.id === messageId);
    if (!msg) return;
    const finish = beginMutation();
    if (!finish) return;

    try {
      sessionRevisionRef.current += 1;
      const res = await api.updateChatMessage(currentSession.id, messageId, {
        isPinned: !msg.isPinned,
      });
      if (!finish.isCurrent()) return;
      sessionRevisionRef.current += 1;
      setSession((current) => {
        if (current?.id !== currentSession.id) return current;
        return {
          ...current,
          messages: current.messages.map((m) => (m.id === messageId ? res.message : m)),
          ...(res.revision !== undefined ? { revision: res.revision } : {}),
          ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
        };
      });
    } catch {
      // ignore
    } finally { finish(); }
  }, [beginMutation]);

  // Edit message
  const handleEditMessage = useCallback(async (messageId: string, newContent: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession) return false;
    const finish = beginMutation();
    if (!finish) return false;
    try {
      sessionRevisionRef.current += 1;
      const res = await api.updateChatMessage(currentSession.id, messageId, {
        content: newContent,
      });
      if (!finish.isCurrent()) return false;
      sessionRevisionRef.current += 1;
      setSession((current) => {
        if (current?.id !== currentSession.id) return current;
        const rel = res.relationship;
        return {
          ...current,
          messages: current.messages.map((m) => (m.id === messageId ? res.message : m)),
          ...(res.revision !== undefined ? { revision: res.revision } : {}),
          ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
          ...(res.narrativeState !== undefined ? { narrativeState: res.narrativeState } : {}),
          ...(rel
            ? {
                affinity: rel.affinity ?? current.affinity,
                trust: rel.trust ?? current.trust,
                strain: rel.strain ?? current.strain,
                relationshipStage: rel.relationshipStage ?? current.relationshipStage,
                relationshipMood: rel.relationshipMood ?? current.relationshipMood,
                relationship: rel,
              }
            : {}),
        };
      });
      return true;
    } catch (err: unknown) {
      if (finish.isCurrent()) setActionError(getErrorMessage(err, 'Failed to update message. Please try again.'));
      return false;
    } finally { finish(); }
  }, [beginMutation]);

  // Rewind storyline
  const handleRewindMessage = useCallback(async (messageId: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession || !mutationAllowed()) return;
    if (!confirm('Rewind conversation to this turn? Later messages will be discarded.')) return;
    const finish = beginMutation();
    if (!finish) return;

    try {
      sessionRevisionRef.current += 1;
      const updated = await api.rewindChatSession(currentSession.id, messageId);
      if (!finish.isCurrent()) return;
      sessionRevisionRef.current += 1;
      setSession(current => current?.id === currentSession.id ? updated : current);
    } catch (err: unknown) {
      if (finish.isCurrent()) {
        setActionError(getErrorMessage(err, 'Failed to rewind storyline. Please try again.'));
      }
    } finally { finish(); }
  }, [beginMutation, mutationAllowed]);

  // Save relationship override
  const handleSaveRelationshipOverride = async (overrides: {
    affinity: number;
    trust: number;
    strain: number;
    relationshipStage: string;
    relationshipMood: string;
  }) => {
    if (!session) return;
    const finish = beginMutation();
    if (!finish) return;
    try {
      sessionRevisionRef.current += 1;
      const res = await api.updateSessionRelationship(session.id, overrides);
      if (!finish.isCurrent()) return;
      sessionRevisionRef.current += 1;
      setSession((prev) => {
        if (prev?.id !== session.id) return prev;
        return {
          ...prev,
          ...res.relationship,
          relationship: res.relationship,
          ...(res.narrativeState !== undefined ? { narrativeState: res.narrativeState } : {}),
          ...(res.revision !== undefined ? { revision: res.revision } : {}),
          ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
        };
      });
    } catch (err: unknown) {
      if (finish.isCurrent()) {
        setActionError(getErrorMessage(err, 'Failed to update relationship state. Please try again.'));
      }
    } finally { finish(); }
  };

  if (authLoading) return <ChatSkeleton />;

  if (!user) {
    const returnTo = typeof window === 'undefined'
      ? characterChatHref(characterId, initialSessionId)
      : window.location.pathname + window.location.search;
    return (
      <div className="atlas-chat-state">
        <h1>Sign in to open this chat</h1>
        <Link href={`/auth?return=${encodeURIComponent(returnTo)}`} className="btn-secondary">Sign in</Link>
      </div>
    );
  }

  if (loading || loadedAccountId !== (user.id ?? null)) return <ChatSkeleton />;

  if (error || !character) {
    return (
      <StatusBanner variant="error" unstyled className="flex min-h-[400px] items-center justify-center p-4">
        <DoubleBezel coreClassName="p-8 text-center space-y-4 max-w-md">
          <AlertCircle className="h-8 w-8 text-danger mx-auto" aria-hidden="true" />
          <h1 className="font-display text-lg font-bold text-text-primary">
            Unable to Load Scene
          </h1>
          <p className="text-xs text-text-muted">
            {error || 'Character archetype not found.'}
          </p>
          <div className="atlas-chat-actions">
            <button type="button" className="btn-secondary" onClick={initWorkspace}>Try again</button>
            <Link
              href="/"
              className="btn-island py-2 px-4 text-xs"
            >
              <span>Back to Directory</span>
            </Link>
          </div>
        </DoubleBezel>
      </StatusBanner>
    );
  }

  const activePersona = personas.find((p) => p.id === activePersonaId);
  const personaDisplayName = activePersona?.name || user.displayName || 'Traveler';
  const activeRecoveryScope = `${userId || 'guest'}:${session?.id || 'none'}`;
  const recoveredDraft = [...recoveredDrafts.values()].find(draft => draft.scopeKey === activeRecoveryScope) ?? null;
  const ambiguousTurn = pendingRecoveryRef.current.get(activeRecoveryScope);
  const needsTurnCheck = ambiguousTurn?.status === 'ambiguous';
  const mutationsPaused = needsTurnCheck || ambiguousTurn?.status === 'in_flight' || isStreaming || switchingSession;
  const checkingTurn = needsTurnCheck && checkingRecovery === `${activeRecoveryScope}:${ambiguousTurn.opId}`;

  return (
    <div className="atlas-chat-reader relative flex h-full min-h-0 flex-col bg-transparent overflow-hidden">
      {/* Interactive Chat Header */}
      <ChatHeader
        character={character}
        relationship={relationship}
        personas={personas}
        activePersonaId={activePersonaId}
        onSelectPersona={setActivePersonaId}
        aiProvider={aiProvider}
        onSelectProvider={(nextProv) => setAiProvider(resolveSupportedProvider(nextProv, isAdmin))}
        isAdmin={isAdmin}
        glmStatus={glmStatus}
        reasoningLevel={reasoningLevel}
        onSelectReasoningLevel={setReasoningLevel}
        autoTTS={autoTTS}
        onToggleTTS={() => setAutoTTS((prev) => !prev)}
        onOpenRelationshipModal={() => { if (mutationAllowed()) setIsRelationshipModalOpen(true); }}
        onOpenMemoriesDrawer={() => setIsMemoriesOpen(true)}
        onOpenHistoryDrawer={() => setIsHistoryOpen(true)}
        isSpeaking={isSpeaking}
        activeVoiceName={session?.voiceNameOverride || session?.voice_name_override || character?.voiceName || character?.voice_name || ''}
        onOpenVoiceModal={() => { if (mutationAllowed()) setIsVoiceModalOpen(true); }}
      />

      {/* Messages Stream Viewport */}
      <ChatMessages
        key={`messages-${session?.id || 'none'}`}
        character={character}
        relationshipMood={relationship.relationshipMood}
        messages={session?.messages || []}
        userPersonaName={personaDisplayName}
        isStreaming={isStreaming}
        mutationsPaused={mutationsPaused}
        streamingStore={streamingBufferStoreRef.current}
        onSelectVariant={handleSelectVariant}
        onRegenerate={handleRegenerate}
        onPinMessage={handlePinMessage}
        onEditMessage={handleEditMessage}
        onRewindMessage={handleRewindMessage}
        onSpeakText={speakText}
      />

      {(actionError || needsTurnCheck) && !isHistoryOpen && (
        <div className="atlas-chat-action-error" role="alert">
          <div className="atlas-chat-action-error-copy">
            <AlertCircle className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <span>{needsTurnCheck && checkingTurn ? 'Checking conversation…' : actionError || 'Could not confirm whether your message was saved.'}
              {needsTurnCheck && !checkingTurn && ' Send and Continue are paused until you check the conversation.'}
            </span>
          </div>
          <div className="atlas-chat-action-error-actions">
            {needsTurnCheck ? (
              <button type="button" className="btn-secondary btn-sm" onClick={checkAmbiguousTurn}
                aria-disabled={checkingRecovery !== null || switchingSession || mutationCount > 0}>
                Check conversation
              </button>
            ) : session?.id && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={async () => {
                  if (!mutationAllowed()) return;
                  const targetId = session.id;
                  setActionError('');
                  try {
                    await safeRefreshSession(targetId);
                  } catch {
                    if (sessionRef.current?.id === targetId) {
                      setActionError('Could not refresh conversation. Please check your connection.');
                    }
                  }
                }}
              >
                Refresh
              </button>
            )}
            {!needsTurnCheck && <button type="button" className="btn-ghost btn-sm" onClick={() => setActionError('')}>Dismiss</button>}
          </div>
        </div>
      )}

      {/* Chat Input Bar */}
      <ChatInput
        onSendMessage={handleSendMessage}
        onContinueScene={handleContinueScene}
        sessionId={session?.id ?? null}
        accountId={userId ?? null}
        draftsRef={draftsByScopeRef}
        recoveredDraft={recoveredDraft}
        onConsumeRecoveredDraft={handleConsumeRecoveredDraft}
        disabled={mutationsPaused || mutationCount > 0}
        isStreaming={isStreaming}
      />

      {/* Slide-over Drawers & Modals */}
      <ChatDrawerMemories
        key={JSON.stringify([userId ?? null, character.id, session?.id ?? null])}
        isOpen={isMemoriesOpen}
        onClose={() => setIsMemoriesOpen(false)}
        character={character}
        session={session}
        mutationsPaused={mutationsPaused}
        beginMutation={() => userIdRef.current === userId && sessionRef.current?.id === session?.id ? beginMutation() : null}
        onRefreshSession={async (lease) => {
          if (!session || userIdRef.current !== userId || sessionRef.current?.id !== session.id) return;
          if (lease ? !lease.isCurrent() || blockedByRecovery() : !mutationAllowed()) return;
          await safeRefreshSession(session.id);
        }}
      />

      <ChatDrawerHistory
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        characterId={character.id}
        activeSessionId={session?.id}
        actionError={actionError}
        onSelectSession={changeSession}
        onNewSession={() => changeSession()}
        pending={switchingSession}
      />

      <RelationshipDirectorModal
        isOpen={isRelationshipModalOpen && !mutationsPaused}
        onClose={() => setIsRelationshipModalOpen(false)}
        relationship={relationship}
        characterName={character.name}
        relationshipDynamic={character.relationshipDynamic || character.relationship_dynamic}
        onSaveOverride={handleSaveRelationshipOverride}
      />

      <VoicePickerModal
        isOpen={isVoiceModalOpen && !mutationsPaused}
        onClose={() => setIsVoiceModalOpen(false)}
        selectedVoiceId={session?.voiceIdOverride || session?.voice_id_override || ''}
        selectedVoiceName={session?.voiceNameOverride || session?.voice_name_override || ''}
        authorDefaultVoiceId={character?.voiceId || character?.voice_id || ''}
        authorDefaultVoiceName={character?.voiceName || character?.voice_name || ''}
        characterName={character?.name || 'Character'}
        onSelectVoice={handleSelectSessionVoice}
        title={`Choose Voice for ${character?.name || 'Character'}`}
      />
    </div>
  );
}
