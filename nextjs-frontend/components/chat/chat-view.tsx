'use client';

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import type { Character } from '@/types/character';
import type { ChatSession, RelationshipMetrics } from '@/types/chat';
import type { UserPersona } from '@/types/persona';
import { api } from '@/lib/api';
import { getErrorMessage, isAbortError } from '@/lib/client-resilience';
import {
  normalizeReasoningLevel,
  resolveSupportedProvider,
  sanitizeTextForSpeech,
  setActiveSessionForCharacter,
} from '@/lib/chat-utils';
import { createStreamingBufferStore, type StreamingBufferStore } from '@/lib/streaming-buffer-store';
import { characterChatHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { useChatSessionModel } from '@/hooks/use-chat-session-model';
import { useGlmStatus } from '@/hooks/use-glm-status';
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
  const accountPreferencesRef = useRef(accountPreferences);
  accountPreferencesRef.current = accountPreferences;

  const { model, state: modelState } = useChatSessionModel<ChatSession, Character>({
    client: api,
  });
  const glmStatus = useGlmStatus(isAdmin);

  const character = modelState.character;
  const session = modelState.session;
  const activePersonaId = modelState.activePersonaId;
  const aiProvider = resolveSupportedProvider(modelState.provider, isAdmin);
  const reasoningLevel = normalizeReasoningLevel(modelState.reasoningLevel);

  // Direct-chat local UI state
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [autoTTS, setAutoTTS] = useState(accountPreferences.audio.autoTTS);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  // Loading & Error states
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const sessionRequest = useRef(0);
  const pendingSessionChange = useRef(false);
  const [switchingSession, setSwitchingSession] = useState(false);
  const [actionError, setActionError] = useState('');

  // Modals & Drawers
  const [isMemoriesOpen, setIsMemoriesOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isRelationshipModalOpen, setIsRelationshipModalOpen] = useState(false);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const streamingBufferStoreRef = useRef<StreamingBufferStore | null>(null);
  if (!streamingBufferStoreRef.current) {
    streamingBufferStoreRef.current = createStreamingBufferStore();
  }

  const isStreaming = modelState.isStreaming || isUpdating;

  // Stable refs for row action callbacks so memoized ChatMessageItem props stay referentially stable
  const sessionRef = useRef<ChatSession | null>(session);
  sessionRef.current = session;
  const characterRef = useRef<Character | null>(character);
  characterRef.current = character;
  const autoTTSRef = useRef<boolean>(autoTTS);
  autoTTSRef.current = autoTTS;
  const isStreamingRef = useRef<boolean>(isStreaming);
  isStreamingRef.current = isStreaming;
  const sessionRevisionRef = useRef<number>(0);

  useEffect(() => {
    setAutoTTS(accountPreferences.audio.autoTTS);
  }, [accountPreferences.audio.autoTTS]);

  const safeRefreshSession = useCallback(async (targetSessionId: string) => {
    const rev = ++sessionRevisionRef.current;
    const refreshed = await api.getChatSession(targetSessionId);
    if (sessionRevisionRef.current !== rev || sessionRef.current?.id !== targetSessionId) {
      return false;
    }
    if (model.getState().session?.id !== targetSessionId) {
      return false;
    }
    model.setSession(refreshed);
    return true;
  }, [model]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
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
          variantIndex: variantIndex ?? 0,
        });

        const blobUrl = URL.createObjectURL(audioBlob);
        activeBlobUrlRef.current = blobUrl;
        const audio = new Audio(blobUrl);
        audio.volume = accountPreferencesRef.current.audio.voiceVolume;
        currentAudioRef.current = audio;

        const onFinished = () => {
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

    const onEnd = () => setIsSpeaking(false);
    utterance.onend = onEnd;
    utterance.onerror = onEnd;

    window.speechSynthesis.speak(utterance);
  }, []);

  const handleSelectSessionVoice = async (voiceId: string, voiceName: string) => {
    if (session?.id) {
      const targetSessionId = session.id;
      try {
        const res = await api.updateSessionVoice(targetSessionId, {
          voiceIdOverride: voiceId,
          voiceNameOverride: voiceName,
        });
        const current = model.getState().session;
        if (current?.id === targetSessionId) {
          if (res.session) {
            model.setSession(res.session);
          } else {
            model.setSession({
              ...current,
              voiceIdOverride: res.voiceIdOverride,
              voice_id_override: res.voiceIdOverride,
              voiceNameOverride: res.voiceNameOverride,
              voice_name_override: res.voiceNameOverride,
              ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
            });
          }
        }
      } catch (err: any) {
        console.warn('Failed to update session voice override:', err.message);
      }
    }
  };

  const activateSession = useCallback((next: ChatSession, defaultPersonaId: string) => {
    if (next.characterId !== characterId) throw new Error('This chat belongs to another character.');
    setActiveSessionForCharacter(characterId, next.id);
    model.setSession(next, { defaultPersonaId });
    model.setProvider(resolveSupportedProvider(next.provider || model.getState().provider, isAdmin));
  }, [characterId, isAdmin, model]);

  const initWorkspace = useCallback(async () => {
    const request = ++sessionRequest.current;
    setLoading(true);
    setError(null);
    try {
      const [nextCharacter, nextPersonas, latestSessions] = await Promise.all([
        api.getCharacter(characterId),
        api.getPersonas().catch(() => [] as UserPersona[]),
        initialSessionId ? Promise.resolve([]) : api.getChatSessions(characterId),
      ]);
      if (request !== sessionRequest.current) return;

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

      if (request !== sessionRequest.current) return;
      model.setCharacter(nextCharacter);
      activateSession(next, defaultPersonaId);
      setPersonas(nextPersonas);
    } catch (err: unknown) {
      if (request !== sessionRequest.current) return;
      setError(err instanceof Error ? err.message : 'Failed to initialize chat workspace');
    } finally {
      if (request === sessionRequest.current) setLoading(false);
    }
  }, [characterId, initialSessionId, activateSession, isAdmin, model]);

  const invalidateSessionRequest = useCallback(() => {
    // Late responses from the previous route must not commit state.
    sessionRequest.current += 1;
    pendingSessionChange.current = false;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
  }, []);

  const userId = user?.id;
  useLayoutEffect(() => {
    if (authLoading || !userId) return;
    const timer = window.setTimeout(initWorkspace, 0);
    return () => {
      window.clearTimeout(timer);
      invalidateSessionRequest();
    };
  }, [authLoading, userId, initWorkspace, invalidateSessionRequest]);

  const changeSession = async (targetId?: string) => {
    if (isStreaming) {
      setActionError('Wait for the current reply before switching chats.');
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
              aiProvider || accountPreferencesRef.current.storyDefaults.defaultProvider,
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

  // Send standard user message via ChatSessionModel (with /update command pre-check)
  const handleSendMessage = async (text: string) => {
    if (!character || !session || isStreaming || pendingSessionChange.current) return;

    // Handle in-chat /update command
    if (text.startsWith('/update ')) {
      setIsUpdating(true);
      try {
        const targetSessionId = session.id;
        const res = await api.sendChatMessage({
          charId: character.id,
          sessionId: targetSessionId,
          message: text,
        });
        if (res.characterUpdated) {
          model.setCharacter(res.characterUpdated);
        }
        const updatedSession = await api.getChatSession(targetSessionId);
        if (model.getState().session?.id === targetSessionId) {
          model.setSession(updatedSession);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Update command failed';
        setActionError(msg);
        throw err;
      } finally {
        setIsUpdating(false);
      }
      return;
    }

    sessionRevisionRef.current += 1;
    setActionError('');
    streamingBufferStoreRef.current?.reset();
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('send', accountPreferencesRef.current.audio.voiceVolume);
    }
    streamAbortRef.current?.abort();
    const abortController = new AbortController();
    streamAbortRef.current = abortController;

    try {
      await model.sendMessage(text, {
        abortController,
        onToken: (token) => {
          streamingBufferStoreRef.current?.append(token);
        },
        onDone: (doneChunk, finalized) => {
          const finalResponse = finalized?.response || doneChunk?.response;
          const finalAiMsg = finalized?.aiMessage || doneChunk?.aiMessage;
          if (accountPreferencesRef.current.audio.soundEffects && finalResponse) {
            playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
          }
          if (autoTTSRef.current && finalResponse) {
            speakText(
              finalResponse,
              finalAiMsg?.id,
              finalAiMsg?.selectedVariantIndex ?? 0,
              doneChunk?.sessionId || session.id
            );
          }
        },
      });
    } catch (streamErr: unknown) {
      if (isAbortError(streamErr)) {
        return;
      }
      if (sessionRef.current?.id === session.id) {
        setActionError(
          getErrorMessage(
            streamErr,
            'Connection interrupted. Review the conversation before sending again.'
          )
        );
      }
      throw streamErr;
    } finally {
      if (streamAbortRef.current === abortController) {
        streamAbortRef.current = null;
      }
      streamingBufferStoreRef.current?.reset();
    }
  };

  // Handle scene continuation (empty message turn)
  const handleContinueScene = async () => {
    if (!character || !session || isStreaming || pendingSessionChange.current) return;

    sessionRevisionRef.current += 1;
    setActionError('');
    streamingBufferStoreRef.current?.reset();
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('send', accountPreferencesRef.current.audio.voiceVolume);
    }
    try {
      const res = await model.continueScene();
      if (accountPreferencesRef.current.audio.soundEffects && res?.response) {
        playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
      }
      if (autoTTSRef.current && res?.response) {
        speakText(
          res.response,
          res.message?.id,
          res.message?.selectedVariantIndex ?? 0,
          res.sessionId || session.id
        );
      }
    } catch (err: unknown) {
      try {
        await safeRefreshSession(session.id);
      } catch {
        // Keep current client view if reload fails
      }
      if (sessionRef.current?.id === session.id) {
        setActionError(getErrorMessage(err, 'Could not continue the scene right now. Please try again.'));
      }
    } finally {
      streamingBufferStoreRef.current?.reset();
    }
  };

  // Variant Swiping (0ms optimistic update + 250ms debounced sync via ChatSessionModel)
  const handleSelectVariant = useCallback((messageId: string, index: number) => {
    if (!sessionRef.current) return;
    sessionRevisionRef.current += 1;
    model.swipeVariant(messageId, index, { isIndex: true });
  }, [model]);

  // Regenerate new alternative take
  const handleRegenerate = useCallback(async (messageId: string) => {
    const currentCharacter = characterRef.current;
    const currentSession = sessionRef.current;
    if (!currentCharacter || !currentSession || isStreamingRef.current || pendingSessionChange.current) return;
    sessionRevisionRef.current += 1;
    streamingBufferStoreRef.current?.reset();
    try {
      const res = await model.regenerateVariant(messageId);
      if (accountPreferencesRef.current.audio.soundEffects && res?.response) {
        playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
      }
      if (autoTTSRef.current && res?.response) {
        speakText(
          res.response,
          res.message?.id || messageId,
          res.message?.selectedVariantIndex ?? 0,
          res.sessionId || currentSession.id
        );
      }
    } catch (err: unknown) {
      try {
        await safeRefreshSession(currentSession.id);
      } catch {
        // Keep current client view if reload fails
      }
      if (sessionRef.current?.id === currentSession.id) {
        setActionError(getErrorMessage(err, 'Could not generate a new take right now. Please try again.'));
      }
    } finally {
      streamingBufferStoreRef.current?.reset();
    }
  }, [model, safeRefreshSession, speakText]);

  // Pin message to character memory
  const handlePinMessage = useCallback(async (messageId: string) => {
    if (!sessionRef.current) return;
    try {
      sessionRevisionRef.current += 1;
      await model.togglePinMessage(messageId);
      sessionRevisionRef.current += 1;
    } catch {
      // ignore
    }
  }, [model]);

  // Edit message
  const handleEditMessage = useCallback(async (messageId: string, newContent: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession) return;
    try {
      sessionRevisionRef.current += 1;
      await model.editMessage(messageId, newContent);
      sessionRevisionRef.current += 1;
    } catch (err: unknown) {
      if (sessionRef.current?.id === currentSession.id) {
        setActionError(getErrorMessage(err, 'Failed to update message. Please try again.'));
      }
    }
  }, [model]);

  // Rewind storyline (confirmation handled by ChatTranscript)
  const handleRewindMessage = useCallback(async (messageId: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession) return;
    try {
      sessionRevisionRef.current += 1;
      await model.rewindToMessage(messageId);
      sessionRevisionRef.current += 1;
    } catch (err: unknown) {
      if (sessionRef.current?.id === currentSession.id) {
        setActionError(getErrorMessage(err, 'Failed to rewind storyline. Please try again.'));
      }
    }
  }, [model]);

  // Save relationship override
  const handleSaveRelationshipOverride = async (overrides: {
    affinity: number;
    trust: number;
    strain: number;
    relationshipStage: string;
    relationshipMood: string;
  }) => {
    if (!session) return;
    try {
      sessionRevisionRef.current += 1;
      await model.updateRelationship(overrides);
      sessionRevisionRef.current += 1;
    } catch (err: unknown) {
      if (sessionRef.current?.id === session.id) {
        setActionError(getErrorMessage(err, 'Failed to update relationship state. Please try again.'));
      }
    }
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

  if (loading) return <ChatSkeleton />;

  if (error || !character) {
    return (
      <StatusBanner variant="error" unstyled className="flex min-h-[400px] items-center justify-center p-4">
        <DoubleBezel coreClassName="p-8 text-center space-y-4 max-w-md">
          <AlertCircle className="h-8 w-8 text-rose-400 mx-auto" aria-hidden="true" />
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

  return (
    <div className="atlas-chat-reader relative flex h-full min-h-0 flex-col bg-transparent overflow-hidden">
      {/* Interactive Chat Header */}
      <ChatHeader
        character={character}
        relationship={relationship}
        personas={personas}
        activePersonaId={activePersonaId}
        onSelectPersona={(id) => model.setActivePersonaId(id)}
        aiProvider={aiProvider}
        onSelectProvider={(nextProv) => model.setProvider(resolveSupportedProvider(nextProv, isAdmin))}
        isAdmin={isAdmin}
        glmStatus={glmStatus}
        reasoningLevel={reasoningLevel}
        onSelectReasoningLevel={(lvl) => model.setReasoningLevel(lvl)}
        autoTTS={autoTTS}
        onToggleTTS={() => setAutoTTS((prev) => !prev)}
        onOpenRelationshipModal={() => setIsRelationshipModalOpen(true)}
        onOpenMemoriesDrawer={() => setIsMemoriesOpen(true)}
        onOpenHistoryDrawer={() => setIsHistoryOpen(true)}
        isSpeaking={isSpeaking}
        activeVoiceName={session?.voiceNameOverride || session?.voice_name_override || character?.voiceName || character?.voice_name || ''}
        onOpenVoiceModal={() => setIsVoiceModalOpen(true)}
      />

      {/* Messages Stream Viewport */}
      <ChatMessages
        key={session?.id}
        character={character}
        relationshipMood={relationship.relationshipMood}
        messages={session?.messages || []}
        userPersonaName={personaDisplayName}
        isStreaming={isStreaming}
        streamingStore={streamingBufferStoreRef.current}
        onSelectVariant={handleSelectVariant}
        onRegenerate={handleRegenerate}
        onPinMessage={handlePinMessage}
        onEditMessage={handleEditMessage}
        onRewindMessage={handleRewindMessage}
        onSpeakText={speakText}
      />

      {actionError && !isHistoryOpen && (
        <div className="atlas-chat-action-error" role="alert">
          <div className="atlas-chat-action-error-copy">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <div className="atlas-chat-action-error-actions">
            {session?.id && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={async () => {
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
            <button type="button" className="btn-secondary btn-sm" onClick={() => setActionError('')}>Dismiss</button>
          </div>
        </div>
      )}

      {/* Chat Input Bar */}
      <ChatInput
        onSendMessage={handleSendMessage}
        onContinueScene={handleContinueScene}
        disabled={switchingSession}
        isStreaming={isStreaming}
      />

      {/* Slide-over Drawers & Modals */}
      <ChatDrawerMemories
        key={session?.id}
        isOpen={isMemoriesOpen}
        onClose={() => setIsMemoriesOpen(false)}
        character={character}
        session={session}
        onRefreshSession={async () => {
          if (session) {
            const targetSessionId = session.id;
            const updated = await api.getChatSession(targetSessionId);
            if (model.getState().session?.id === targetSessionId) {
              model.setSession(updated);
            }
          }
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
        isOpen={isRelationshipModalOpen}
        onClose={() => setIsRelationshipModalOpen(false)}
        relationship={relationship}
        characterName={character.name}
        relationshipDynamic={character.relationshipDynamic || character.relationship_dynamic}
        onSaveOverride={handleSaveRelationshipOverride}
      />

      <VoicePickerModal
        isOpen={isVoiceModalOpen}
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
