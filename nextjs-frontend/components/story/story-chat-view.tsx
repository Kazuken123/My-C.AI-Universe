'use client';

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Edit3,
  Sliders,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { ChatMessage, ChatSession } from '@/types/chat';
import type { StoryNarrativeState, StorySessionConfig, StoryTurnDirectorEvent, StoryWithLike } from '@/types/story';
import type { UserPersona } from '@/types/persona';
import type { ChatSessionModel } from '../../../shared/client/chat-session-model.js';
import { api } from '@/lib/api';
import { runAsyncAction } from '@/lib/client-resilience';
import {
  clearActiveSessionForStory,
  getActiveSessionForStory,
  normalizeReasoningLevel,
  resolveSupportedProvider,
  setActiveSessionForStory,
} from '@/lib/chat-utils';
import { storyChatHref, storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { useChatSessionModel } from '@/hooks/use-chat-session-model';
import { useGlmStatus } from '@/hooks/use-glm-status';
import { useUserPreferences } from '@/context/user-preferences-context';
import { playUiCue } from '@/lib/sound-effects';
import {
  AiProviderSelect,
  GlmStatusBadge,
  GlmReasoningSelect,
} from '@/components/chat/provider-controls';
import { ChatTranscript } from '@/components/chat/chat-transcript';
import { StoryHud } from './story-hud';
import { MultiSpeakerContent } from './multi-speaker-content';
import { StorySlashBar } from './story-slash-bar';
import { StoryDrawer, type StoryDrawerTab } from './story-drawer';
import { safeStoryImgSrc } from './story-studio-editors';
import { ModalDialog } from '@/components/ui/modal-dialog';
import {
  MAX_STORY_REGEN_INSTRUCTION_CHARS,
  STORY_WRITING_STYLE_BY_ID,
  normalizeStoryWritingStyle,
} from '../../../shared/domain/story-style.js';

const REGEN_QUICK_PRESETS = [
  'More tension',
  'Focus on character reactions',
  'Slower & more descriptive',
  'Sharper dialogue',
];

export interface StoryChatViewProps {
  storyId: string;
  initialSessionId?: string | null;
}

export const StoryStreamingBubble = React.memo(function StoryStreamingBubble({
  model,
  story,
  storyState,
  onStreamUpdate,
}: {
  model: ChatSessionModel<ChatSession, unknown, StoryWithLike>;
  story: StoryWithLike;
  storyState: StoryNarrativeState | null;
  onStreamUpdate: () => void;
}) {
  const subscribe = useCallback((listener: () => void) => model.subscribe(listener), [model]);
  const getBufferSnapshot = useCallback(() => model.getState().streamingBuffer || '', [model]);
  const getDirectorBeatSnapshot = useCallback(
    () => (model.getState().activeDirectorBeat as StoryTurnDirectorEvent | null) || null,
    [model]
  );

  const streamingBuffer = useSyncExternalStore(subscribe, getBufferSnapshot, () => '');
  const activeDirectorBeat = useSyncExternalStore(subscribe, getDirectorBeatSnapshot, () => null);

  useLayoutEffect(() => {
    onStreamUpdate();
  }, [streamingBuffer, activeDirectorBeat, onStreamUpdate]);

  return (
    <div className="flex justify-start gap-3">
      <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-border-subtle bg-core-elevated">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={safeStoryImgSrc(story.coverImage)} alt={story.title} className="h-full w-full object-cover" />
      </div>
      <div className="flex min-w-0 flex-col items-start max-w-3xl space-y-1">
        <div className="atlas-stream-bubble relative rounded-2xl border border-accent/35 bg-bubble-ai px-4 py-3 text-text-primary shadow-sm w-full">
          {streamingBuffer ? (
            <>
              <MultiSpeakerContent
                text={streamingBuffer}
                story={story}
                directorBeat={activeDirectorBeat}
                storyState={storyState}
              />
              <span className="atlas-stream-caret" aria-hidden="true" />
            </>
          ) : (
            <div>
              {activeDirectorBeat && activeDirectorBeat.beatType !== 'none' && (
                <div className="story-director-banner" data-beat-type={activeDirectorBeat.beatType}>
                  <span>{activeDirectorBeat.label || activeDirectorBeat.beatType}</span>
                </div>
              )}
              <span className="hint">Directing ensemble scene...</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export function StoryChatView({ storyId, initialSessionId }: StoryChatViewProps) {
  const { user, loading: authLoading } = useAuth();
  const { accountPreferences } = useUserPreferences();
  const accountPreferencesRef = useRef(accountPreferences);
  accountPreferencesRef.current = accountPreferences;
  const isAdmin = user?.role === 'admin';

  const { model, state: modelState } = useChatSessionModel<ChatSession, unknown, StoryWithLike>({
    client: api,
    setActiveSession: (scope, sid) => {
      const cleanStoryId = scope?.startsWith('story:') ? scope.slice(6) : scope;
      setActiveSessionForStory(cleanStoryId, sid);
    },
    clearActiveSession: (scope, expectedSid) => {
      const cleanStoryId = scope?.startsWith('story:') ? scope.slice(6) : scope;
      clearActiveSessionForStory(cleanStoryId, expectedSid);
    },
  });
  const glmStatus = useGlmStatus(isAdmin);

  const story = modelState.story;
  const session = modelState.session;
  const storyState = modelState.storyState || session?.narrativeState?.story || null;
  const isStreaming = Boolean(modelState.isStreaming);
  const aiProvider = resolveSupportedProvider(modelState.provider, isAdmin);
  const reasoningLevel = normalizeReasoningLevel(modelState.reasoningLevel);
  const activePersonaId = modelState.activePersonaId;

  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [composerValue, setComposerValue] = useState('');

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<StoryDrawerTab>('cast');
  const [regenTargetId, setRegenTargetId] = useState<string | null>(null);
  const [regenInstruction, setRegenInstruction] = useState('');
  const [regenSubmitting, setRegenSubmitting] = useState(false);
  const regenTitleId = React.useId();

  const sessionRequestRef = useRef(0);

  const initWorkspace = useCallback(async () => {
    const req = ++sessionRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const [storyRes, nextPersonas, allSessions] = await Promise.all([
        api.getStory(storyId),
        api.getPersonas().catch(() => [] as UserPersona[]),
        initialSessionId ? Promise.resolve([] as ChatSession[]) : (api.getChatSessions() as Promise<any>),
      ]);
      if (req !== sessionRequestRef.current) return;

      const loadedStory = storyRes?.story;
      if (!loadedStory?.id) throw new Error('Story not found.');

      const defaultPersona = nextPersonas.find((p) => p.isDefault) || nextPersonas[0];
      const defaultPersonaId = defaultPersona?.id || 'persona_default';

      const storedId = getActiveSessionForStory(storyId);
      const matchingSessions = (Array.isArray(allSessions) ? allSessions : []).filter(
        (s: any) => (s.mode === 'story' || (!s.characterId && Boolean(s.storyId))) && s.storyId === storyId
      );
      const targetSessionId = initialSessionId || (matchingSessions.some((s: any) => s.id === storedId) ? storedId : matchingSessions[0]?.id);

      let nextSession: ChatSession;
      if (targetSessionId) {
        nextSession = await api.getChatSession(targetSessionId);
      } else {
        const defaults = accountPreferencesRef.current.storyDefaults;
        const created = await api.createStorySession(storyId, {
          personaId: defaultPersonaId,
          provider: resolveSupportedProvider(defaults.defaultProvider, isAdmin),
          writingStyle: defaults.writingStyle,
          outputLength: defaults.outputLength,
          thinkingDepth: defaults.thinkingDepth,
          directorEffort: defaults.directorEffort,
          ...(defaults.globalUserNote ? { userNote: defaults.globalUserNote } : {}),
        });
        nextSession = created.session;
      }
      if (req !== sessionRequestRef.current) return;

      model.setStory(loadedStory);
      model.setSession(nextSession, { defaultPersonaId });
      model.setProvider(resolveSupportedProvider(nextSession.provider, isAdmin));
      setPersonas(nextPersonas);
      setActiveSessionForStory(storyId, nextSession.id);
    } catch (err: unknown) {
      if (req !== sessionRequestRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load Story scene.');
    } finally {
      if (req === sessionRequestRef.current) setLoading(false);
    }
  }, [storyId, initialSessionId, isAdmin, model]);

  useEffect(() => {
    if (!authLoading && user) {
      initWorkspace();
    }
  }, [authLoading, user, initWorkspace]);

  const handleSendText = async (text: string) => {
    if (!session || isStreaming) return;
    setActionError('');
    setComposerValue('');
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('send', accountPreferencesRef.current.audio.voiceVolume);
    }
    try {
      await model.sendMessage(text);
    } catch (err: unknown) {
      // A dropped stream can still have saved the turn. Check the recovered
      // session before offering a draft to send again.
      const recovered = model.getState().session;
      if (recovered?.id !== session.id) return;
      const previousIds = new Set(session.messages.map((message) => message.id));
      const saved = recovered.messages.some((message) =>
        message.role === 'user' && message.content === text && !previousIds.has(message.id)
      );
      if (saved) return;
      setComposerValue((current) => current || text);
      setActionError(err instanceof Error ? err.message : 'Story turn failed.');
    }
  };

  const handleContinue = async () => {
    if (!session || isStreaming) return;
    setActionError('');
    try {
      await model.continueScene();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Continue failed.');
    }
  };

  const handleAutoPlay = async () => {
    if (!session || isStreaming) return;
    setActionError('');
    try {
      await model.autoPlayTurn();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Auto-Play failed.');
    }
  };

  const runModelAction = useCallback(
    (action: () => Promise<unknown>, fallbackMessage: string) =>
      runAsyncAction(action, {
        fallbackMessage,
        onClearError: () => setActionError(''),
        onError: setActionError,
      }),
    []
  );

  const handleSelectVariant = useCallback(
    (messageId: string, index: number) => {
      model.swipeVariant(messageId, index, { isIndex: true });
    },
    [model]
  );

  const handleRegenerateVariant = useCallback((messageId: string) => {
    setRegenTargetId(messageId);
    setRegenInstruction('');
  }, []);

  const handleConfirmRegenerate = useCallback(async () => {
    const targetId = regenTargetId;
    if (!targetId || regenSubmitting) return;
    const instruction = regenInstruction.trim().slice(0, MAX_STORY_REGEN_INSTRUCTION_CHARS);
    setRegenSubmitting(true);
    setRegenTargetId(null);
    try {
      await runModelAction(
        () =>
          model.regenerateVariant(
            targetId,
            instruction ? { regenerationInstruction: instruction } : {}
          ),
        'Failed to generate alternative take.'
      );
    } finally {
      setRegenSubmitting(false);
      setRegenInstruction('');
    }
  }, [model, regenTargetId, regenInstruction, regenSubmitting, runModelAction]);

  const handleStoryConfigUpdated = useCallback(
    (nextConfig: StorySessionConfig, updatedAt?: string) => {
      model.applyStoryConfig(nextConfig, updatedAt);
    },
    [model]
  );

  const handleTogglePin = useCallback(
    (messageId: string) => {
      void runModelAction(
        () => model.togglePinMessage(messageId),
        'Failed to update pinned message.'
      );
    },
    [model, runModelAction]
  );

  const handleEditMessage = useCallback(
    (messageId: string, content: string) =>
      runModelAction(
        () => model.editMessage(messageId, content),
        'Failed to save message edit.'
      ),
    [model, runModelAction]
  );

  const handleRewindMessage = useCallback(
    (messageId: string) => {
      void runModelAction(
        () => model.rewindToMessage(messageId),
        'Failed to rewind storyline.'
      );
    },
    [model, runModelAction]
  );

  const renderModelContent = useCallback(
    (msg: ChatMessage, displayText: string) => {
      if (!story) return null;
      return (
        <MultiSpeakerContent
          text={displayText}
          story={story}
          directorBeat={msg.metadata?.directorBeat || null}
          storyState={storyState}
        />
      );
    },
    [story, storyState]
  );

  const handleReplyComplete = useCallback(() => {
    if (accountPreferencesRef.current.audio.soundEffects) {
      playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
    }
  }, []);

  const renderStreamingContent = useCallback(
    (_buffer: string, onBufferUpdate: () => void) => {
      if (!story) return null;
      return (
        <StoryStreamingBubble
          model={model}
          story={story}
          storyState={storyState}
          onStreamUpdate={onBufferUpdate}
        />
      );
    },
    [model, story, storyState]
  );

  if (authLoading || loading) {
    return (
      <div className="content-container atlas-workspace" style={{ padding: '2rem' }}>
        <p className="hint" role="status">Entering ensemble Story World...</p>
      </div>
    );
  }

  if (!user) {
    const ret = storyChatHref(storyId);
    return (
      <div className="atlas-chat-state">
        <h2>Sign in to enter this Story</h2>
        <Link href={`/auth?mode=signin&return=${encodeURIComponent(ret)}`} className="btn-secondary">
          Sign in
        </Link>
      </div>
    );
  }

  if (error || !story || !session) {
    return (
      <div className="atlas-chat-state" role="alert">
        <h2>Could not open Story scene</h2>
        <p>{error || 'Story session could not be restored.'}</p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn-secondary" onClick={initWorkspace}>
            Try again
          </button>
          <Link href={storyLobbyHref(storyId)} className="btn-ghost">
            Story Lobby
          </Link>
        </div>
      </div>
    );
  }

  const activePersona = personas.find((p) => p.id === activePersonaId);
  const userPersonaName =
    story.originType === 'wiki' && session.storyConfig?.playerRoleType === 'canon'
      ? story.cast?.find((c) => c.id === session.storyConfig?.canonCastId)?.name || activePersona?.name || 'Traveler'
      : activePersona?.name || 'Traveler';
  const messages = Array.isArray(session.messages) ? session.messages : [];
  const presentCastNames = storyState?.presentCastNames || session.narrativeState?.story?.presentCastNames || [];
  const coverAvatarUrl = safeStoryImgSrc(story.coverImage);
  const activeWritingStyleId = normalizeStoryWritingStyle(session.storyConfig?.writingStyle);
  const activeWritingStylePreset = STORY_WRITING_STYLE_BY_ID[activeWritingStyleId];
  const latestMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const latestSuggestions =
    !isStreaming && latestMsg?.role === 'model'
      ? Array.isArray(latestMsg.metadata?.suggestedActions) && latestMsg.metadata.suggestedActions.length > 0
        ? latestMsg.metadata.suggestedActions
        : Array.isArray(storyState?.lastSuggestedActions)
          ? storyState.lastSuggestedActions
          : []
      : [];

  return (
    <div className="atlas-chat-reader chat-main-column flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent text-text-primary">
      {/* Header */}
      <header className="atlas-chat-header shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3 border-b border-border-hairline px-4 py-2.5 backdrop-blur-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <Link href="/stories" className="icon-btn shrink-0" title="Back to Stories" aria-label="Back to Stories">
            <i className="ph-light ph-arrow-left" aria-hidden="true" />
          </Link>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={coverAvatarUrl}
            alt={story.title}
            style={{ width: '36px', height: '36px', borderRadius: '.55rem', objectFit: 'cover', flexShrink: 0 }}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: '.96rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {story.title}
              </h1>
              <span className="story-origin-badge" data-origin={story.originType}>
                {story.originType === 'wiki' ? 'Wiki' : 'Original'}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {story.tagline || 'Multi-character ensemble scene'}
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AiProviderSelect
            layout="toolbar"
            value={aiProvider}
            onChange={(nextProv) => model.setProvider(resolveSupportedProvider(nextProv, isAdmin))}
            isAdmin={isAdmin}
            glmStatus={glmStatus}
          />

          <GlmStatusBadge
            layout="toolbar"
            isAdmin={isAdmin}
            glmStatus={glmStatus}
          />

          <GlmReasoningSelect
            layout="toolbar"
            value={reasoningLevel}
            onChange={(nextLvl) => model.setReasoningLevel(nextLvl)}
            isAdmin={isAdmin}
            aiProvider={aiProvider}
          />

          <Link
            href={storyLobbyHref(story.id)}
            className="btn-secondary btn-sm"
            title="New playthrough setup in Lobby"
          >
            <Plus size={14} aria-hidden="true" />
            <span className="max-sm:sr-only">Lobby</span>
          </Link>

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              setDrawerTab('style');
              setIsDrawerOpen(true);
            }}
            title="Writing Style, Length, Thinking Depth & User Note"
          >
            <Sparkles size={14} aria-hidden="true" />
            <span className="max-sm:sr-only">
              {activeWritingStyleId !== 'default' ? `Style: ${activeWritingStylePreset.name}` : 'Style & Note'}
            </span>
          </button>

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              setDrawerTab('cast');
              setIsDrawerOpen(true);
            }}
          >
            <Sliders size={14} aria-hidden="true" />
            <span className="max-sm:sr-only">World &amp; Cast</span>
          </button>
        </div>
      </header>

      {/* Live Story HUD */}
      <StoryHud
        story={story}
        session={session}
        storyState={storyState}
        onOpenEventsDrawer={() => {
          setDrawerTab('events');
          setIsDrawerOpen(true);
        }}
        onPrefillSummon={(name) => setComposerValue(`/summon ${name} `)}
      />

      {actionError && (
        <div className="atlas-chat-action-error" role="alert">
          <div className="atlas-chat-action-error-copy">
            <AlertCircle className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <div className="atlas-chat-action-error-actions">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setActionError('')}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Paginated Message Stream */}
      <ChatTranscript
        key={session.id}
        messages={messages}
        userPersonaName={userPersonaName}
        modelName={story.title}
        modelAvatarUrl={coverAvatarUrl}
        isStreaming={isStreaming}
        onSelectVariant={handleSelectVariant}
        onRegenerate={handleRegenerateVariant}
        onPinMessage={handleTogglePin}
        onEditMessage={handleEditMessage}
        onRewindMessage={handleRewindMessage}
        confirmRewind
        allowUserRewind
        allowModelEdit
        allowRewindOnLatest
        showUserCopy={false}
        modelBubbleMaxWidthClass="max-w-3xl"
        modelHeaderClassName="font-mono text-[11px] font-semibold text-accent"
        userAvatarClassName="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-core-elevated text-[11px] font-bold text-accent"
        regenerateLabel="Alternative Take"
        variantStyle="inline"
        renderModelContent={renderModelContent}
        renderStreamingContent={renderStreamingContent}
        onReplyComplete={handleReplyComplete}
      />

      {/* Contextual Suggested Player Actions */}
      {accountPreferences.chat.showSuggestedActions && latestSuggestions.length > 0 && (
        <div className="story-suggested-actions" aria-label="Suggested next moves">
          {latestSuggestions.slice(0, 3).map((suggestion: string, idx: number) => (
            <div className="story-suggested-chip" key={`${idx}-${suggestion.slice(0, 16)}`}>
              <button
                type="button"
                className="story-suggested-chip-send"
                onClick={() => handleSendText(suggestion)}
              >
                {suggestion}
              </button>
              <button
                type="button"
                className="story-suggested-chip-edit"
                aria-label={`Edit suggestion: ${suggestion}`}
                title="Load into composer"
                onClick={() => setComposerValue(suggestion)}
              >
                <Edit3 className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Slash Command Bar + Auto-Play Composer */}
      <StorySlashBar
        story={story}
        presentCastNames={presentCastNames}
        value={composerValue}
        onChange={setComposerValue}
        onSend={handleSendText}
        onAutoPlay={handleAutoPlay}
        onContinue={handleContinue}
        isStreaming={isStreaming}
      />

      {/* World & Cast Slide-Over Inspector */}
      <StoryDrawer
        open={isDrawerOpen}
        initialTab={drawerTab}
        story={story}
        session={session}
        storyState={storyState}
        onClose={() => setIsDrawerOpen(false)}
        onPrefillSummon={(name) => setComposerValue(`/summon ${name} `)}
        onStoryConfigUpdated={handleStoryConfigUpdated}
      />

      {/* Regenerate With Optional One-Shot Instruction */}
      <ModalDialog
        isOpen={Boolean(regenTargetId)}
        onClose={() => setRegenTargetId(null)}
        labelledBy={regenTitleId}
        style={{ maxWidth: '30rem', width: 'calc(100% - 2rem)', padding: '1.15rem' }}
      >
        <div style={{ display: 'grid', gap: '.85rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.5rem' }}>
            <h2 id={regenTitleId} style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              Regenerate Take
            </h2>
            <button type="button" className="icon-btn" onClick={() => setRegenTargetId(null)} aria-label="Close regenerate dialog">
              <i className="ph-light ph-x" aria-hidden="true" />
            </button>
          </div>
          <label htmlFor="storyRegenInstruction" style={{ fontSize: '.8rem', color: 'var(--text-secondary)' }}>
            How should the response change? (Optional)
          </label>
          <textarea
            id="storyRegenInstruction"
            className="story-note-textarea"
            style={{ minHeight: '5rem' }}
            maxLength={MAX_STORY_REGEN_INSTRUCTION_CHARS}
            value={regenInstruction}
            onChange={(e) => setRegenInstruction(e.target.value)}
            placeholder="e.g. Make the room tenser and linger on Kana's reaction..."
          />
          <div className="story-regen-chips">
            {REGEN_QUICK_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="story-regen-chip"
                onClick={() => setRegenInstruction(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="story-note-footer">
            <span>One-shot only — your instruction won&apos;t be saved.</span>
            <span className="font-mono">
              {regenInstruction.length} / {MAX_STORY_REGEN_INSTRUCTION_CHARS}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '.5rem' }}>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setRegenTargetId(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-island btn-sm"
              disabled={regenSubmitting}
              onClick={handleConfirmRegenerate}
            >
              {regenSubmitting ? 'Regenerating...' : 'Regenerate'}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
