'use client';

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Edit3,
  Pin,
  RotateCcw,
  Sliders,
  Compass,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { ChatMessage, ChatSession } from '@/types/chat';
import type { StoryNarrativeState, StorySessionConfig, StoryTurnDirectorEvent, StoryWithLike } from '@/types/story';
import type { UserPersona } from '@/types/persona';
import { api } from '@/lib/api';
import { InlineRoleplayText } from '@/components/chat/inline-roleplay-text';
import { runAsyncAction } from '@/lib/client-resilience';
import {
  clearActiveSessionForStory,
  getActiveSessionForStory,
  getAvailableProviders,
  getInitials,
  GLM_REASONING_LEVELS,
  normalizeReasoningLevel,
  resolveSupportedProvider,
  setActiveSessionForStory,
  stripStreamingRelState,
  type GlmReasoningLevel,
} from '@/lib/chat-utils';
import type { GlmEndpointStatus } from '@/types/api';
import { ChatSessionModel } from '../../../shared/client/chat-session-model.js';
import { storyChatHref, storyLobbyHref } from '@/lib/routes';
import { useAuth } from '@/context/auth-context';
import { useLiveAnnouncer } from '@/context/live-announcer-context';
import { useUserPreferences } from '@/context/user-preferences-context';
import { playUiCue } from '@/lib/sound-effects';
import { StoryHud } from './story-hud';
import { ChatSkeleton } from '../chat/chat-skeleton';
import { StoryFolioSlip, useStoryFolioSlip } from './story-folio-slip';
import { MultiSpeakerContent } from './multi-speaker-content';
import { StorySlashBar } from './story-slash-bar';
import { StoryDrawer, type StoryDrawerTab } from './story-drawer';
import { safeStoryImgSrc } from './story-studio-editors';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { StatusBanner } from '@/components/ui/status-banner';
import {
  MAX_STORY_REGEN_INSTRUCTION_CHARS,
  STORY_WRITING_STYLE_BY_ID,
  normalizeStoryWritingStyle,
} from '../../../shared/domain/story-style.js';

const EMPTY_STORY_MESSAGES: ChatMessage[] = [];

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

export interface StoryMessageRowProps {
  msg: ChatMessage;
  isLatest: boolean;
  isStreaming: boolean;
  story: StoryWithLike;
  storyState: StoryNarrativeState | null;
  userPersonaName: string;
  userInitials: string;
  isEditing: boolean;
  editText: string;
  isCopied: boolean;
  onEditTextChange: (nextText: string) => void;
  onStartEdit: (msgId: string, initialText: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msgId: string) => void;
  onCopy: (id: string, text: string) => void;
  onSwipeVariant: (msgId: string, delta: number) => void;
  onRegenerateVariant: (msgId: string) => void;
  onTogglePin: (msgId: string) => void;
  onRewind: (msgId: string) => void;
}

export const StoryMessageRow = React.memo(function StoryMessageRow({
  msg,
  isLatest,
  isStreaming,
  story,
  storyState,
  userPersonaName,
  userInitials,
  isEditing,
  editText,
  isCopied,
  onEditTextChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCopy,
  onSwipeVariant,
  onRegenerateVariant,
  onTogglePin,
  onRewind,
}: StoryMessageRowProps) {
  const isUser = msg.role === 'user';
  const variants = msg.variants || [];
  const variantIndex = msg.selectedVariantIndex ?? 0;
  const displayText =
    variants.length > 0 && variants[variantIndex]?.text ? variants[variantIndex].text : msg.content;

  if (isUser) {
    return (
      <div data-turn-id={msg.id} tabIndex={-1} className="atlas-turn-row flex justify-end gap-3 group">
        <div className="flex min-w-0 flex-col items-end max-w-xl space-y-1">
          <span className="font-mono text-[11px] text-text-muted px-1">{userPersonaName}</span>
          {isEditing ? (
            <div className="w-full space-y-2 rounded-2xl border border-accent/40 bg-bubble-user p-3">
              <textarea
                aria-label="Edit your message"
                value={editText}
                onChange={(e) => onEditTextChange(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-border-hairline bg-input p-2 text-xs text-text-primary"
              />
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost btn-sm" onClick={onCancelEdit}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-island btn-sm"
                  onClick={() => onSaveEdit(msg.id)}
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <div className="relative max-w-full rounded-2xl border border-bubble-user-border bg-bubble-user px-4 py-3 text-text-primary shadow-sm">
              <p className="whitespace-pre-wrap break-words" style={{ margin: 0 }}>
                <InlineRoleplayText text={displayText} />
              </p>
            </div>
          )}

          {!isEditing && (
            <div className="atlas-turn-actions opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-2 pt-0.5 text-text-muted text-[11px]">
              <button
                type="button"
                onClick={() => onStartEdit(msg.id, displayText)}
                className="hover:text-text-primary flex items-center gap-1"
              >
                <Edit3 className="h-3 w-3" /> Edit
              </button>
              <button
                type="button"
                onClick={() => onRewind(msg.id)}
                className="hover:text-danger flex items-center gap-1"
              >
                <RotateCcw className="h-3 w-3" /> Rewind here
              </button>
            </div>
          )}
        </div>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-core-elevated text-[11px] font-bold text-accent">
          {userInitials}
        </div>
      </div>
    );
  }

  return (
    <div data-turn-id={msg.id} tabIndex={-1} className="atlas-turn-row flex justify-start gap-3 group">
      <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-border-subtle bg-core-elevated">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={safeStoryImgSrc(story.coverImage)} alt={story.title} className="h-full w-full object-cover" />
      </div>

      <div className="flex min-w-0 flex-col items-start max-w-3xl space-y-1">
        <div className="flex items-center gap-2 px-1">
          <span className="font-mono text-[11px] font-semibold text-accent">{story.title}</span>
          {msg.isPinned && <Pin className="h-3 w-3 text-warning" />}
        </div>

        {isEditing ? (
          <div className="w-full space-y-2 rounded-2xl border border-accent/40 bg-bubble-ai p-3">
            <textarea
              aria-label={`Edit ${story.title} turn`}
              value={editText}
              onChange={(e) => onEditTextChange(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-border-hairline bg-input p-2 text-xs text-text-primary"
            />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost btn-sm" onClick={onCancelEdit}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-island btn-sm"
                onClick={() => onSaveEdit(msg.id)}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="relative rounded-2xl border border-bubble-ai-border bg-bubble-ai px-5 py-4 text-text-primary shadow-sm w-full">
            <MultiSpeakerContent
              text={displayText}
              story={story}
              directorBeat={msg.metadata?.directorBeat || null}
              storyState={storyState}
            />
          </div>
        )}

        {!isEditing && (
          <div className="atlas-turn-actions max-w-full flex-wrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-2 pt-0.5 text-text-muted text-[11px]">
            {variants.length > 1 && (
              <div className="flex items-center gap-1 rounded-md border border-border-hairline bg-input px-1.5 py-0.5 text-[10px]">
                <button
                  type="button"
                  disabled={variantIndex === 0 || isStreaming}
                  onClick={() => onSwipeVariant(msg.id, -1)}
                  aria-label="Previous take"
                >
                  <ChevronLeft className="h-3 w-3" />
                </button>
                <span className="font-mono">
                  {variantIndex + 1}/{variants.length}
                </span>
                <button
                  type="button"
                  disabled={variantIndex >= variants.length - 1 || isStreaming}
                  onClick={() => onSwipeVariant(msg.id, 1)}
                  aria-label="Next take"
                >
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            )}
            {isLatest && !isStreaming && (
              <button
                type="button"
                onClick={() => onRegenerateVariant(msg.id)}
                className="hover:text-text-primary flex items-center gap-1"
              >
                <Compass className="h-3 w-3" /> Alternative Take
              </button>
            )}
            <button
              type="button"
              onClick={() => onStartEdit(msg.id, displayText)}
              className="hover:text-text-primary flex items-center gap-1"
            >
              <Edit3 className="h-3 w-3" /> Edit
            </button>
            <button
              type="button"
              onClick={() => onTogglePin(msg.id)}
              className="hover:text-warning flex items-center gap-1"
            >
              <Pin className="h-3 w-3" /> {msg.isPinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              onClick={() => onCopy(msg.id, displayText)}
              aria-label="Copy message"
              className="hover:text-text-primary flex items-center gap-1"
            >
              {isCopied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => onRewind(msg.id)}
              className="hover:text-danger flex items-center gap-1"
            >
              <RotateCcw className="h-3 w-3" /> Rewind
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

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

function getLatestAssistantReply(messages: ChatMessage[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role === 'user') continue;
    const variants = msg.variants || [];
    const variantIndex = msg.selectedVariantIndex ?? 0;
    const rawText =
      variants.length > 0 && variants[variantIndex]?.text
        ? variants[variantIndex].text
        : msg.content;
    const cleanText = stripStreamingRelState(rawText || '').trim();
    return {
      signature: `${msg.id}:${variantIndex}:${cleanText}`,
      text: cleanText,
    };
  }
  return null;
}

export function StoryChatView(props: StoryChatViewProps) {
  const { user } = useAuth();
  // Account changes can leave the exact Story URL unchanged. Discard the old
  // model and its open inspector in this render, before the next session load.
  const scope = JSON.stringify([user?.id, props.storyId, props.initialSessionId]);
  return <StoryWorkspace key={scope} {...props} />;
}

function StoryWorkspace({ storyId, initialSessionId }: StoryChatViewProps) {
  const { user, loading: authLoading } = useAuth();
  const { announce } = useLiveAnnouncer();
  const { accountPreferences } = useUserPreferences();
  const accountPreferencesRef = useRef(accountPreferences);
  accountPreferencesRef.current = accountPreferences;
  const isAdmin = user?.role === 'admin';

  const [story, setStory] = useState<StoryWithLike | null>(null);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [storyState, setStoryState] = useState<StoryNarrativeState | null>(null);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string>('persona_default');
  const [aiProvider, setAiProvider] = useState<string>('gemini');
  const [reasoningLevel, setReasoningLevel] = useState<GlmReasoningLevel>('off');
  const [glmStatus, setGlmStatus] = useState<GlmEndpointStatus | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [composerValue, setComposerValue] = useState('');

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<StoryDrawerTab>('cast');
  const [regenTargetId, setRegenTargetId] = useState<string | null>(null);
  const [regenInstruction, setRegenInstruction] = useState('');
  const [regenSubmitting, setRegenSubmitting] = useState(false);
  const regenTitleId = React.useId();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const editTextRef = useRef(editText);
  editTextRef.current = editText;
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const sessionRequestRef = useRef(0);
  const sessionRef = useRef<ChatSession | null>(session);
  sessionRef.current = session;
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const keepAtBottomRef = useRef(true);
  const messages = Array.isArray(session?.messages) ? session.messages : EMPTY_STORY_MESSAGES;
  const folio = useStoryFolioSlip(
    transcriptRef, !authLoading && !loading && user && session ? session.id : null,
    messages, isStreaming, announce,
  );
  const cancelFolioIntent = folio.cancelIntent;
  const modelRef = useRef<ChatSessionModel<ChatSession, unknown, StoryWithLike> | null>(null);
  const wasStreamingRef = useRef(isStreaming);
  const streamStartSignatureRef = useRef<string | null>(null);

  if (!modelRef.current) {
    modelRef.current = new ChatSessionModel<ChatSession, unknown, StoryWithLike>({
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
  }

  useEffect(() => {
    const model = modelRef.current;
    if (!model) return;
    let lastSession = model.getState().session;
    let lastStoryState = model.getState().storyState || lastSession?.narrativeState?.story || null;
    let lastIsStreaming = Boolean(model.getState().isStreaming);
    let lastProvider = model.getState().provider ? resolveSupportedProvider(model.getState().provider, isAdmin) : '';
    let lastReasoningLevel = model.getState().reasoningLevel ? normalizeReasoningLevel(model.getState().reasoningLevel) : '';
    let lastPersonaId = model.getState().activePersonaId || '';

    const unsub = model.subscribe((st) => {
      const nextStoryState = st.storyState || st.session?.narrativeState?.story || null;
      const nextIsStreaming = Boolean(st.isStreaming);
      const nextProvider = st.provider ? resolveSupportedProvider(st.provider, isAdmin) : '';
      const nextReasoningLevel = st.reasoningLevel ? normalizeReasoningLevel(st.reasoningLevel) : '';
      const nextPersonaId = st.activePersonaId || '';

      if (st.session !== lastSession) {
        lastSession = st.session;
        setSession(st.session);
      }
      if (nextStoryState !== lastStoryState) {
        lastStoryState = nextStoryState;
        setStoryState(nextStoryState);
      }
      if (nextIsStreaming !== lastIsStreaming) {
        lastIsStreaming = nextIsStreaming;
        setIsStreaming(nextIsStreaming);
      }
      if (nextProvider && nextProvider !== lastProvider) {
        lastProvider = nextProvider;
        setAiProvider(nextProvider);
      }
      if (nextReasoningLevel && nextReasoningLevel !== lastReasoningLevel) {
        lastReasoningLevel = nextReasoningLevel;
        setReasoningLevel(nextReasoningLevel);
      }
      if (nextPersonaId && nextPersonaId !== lastPersonaId) {
        lastPersonaId = nextPersonaId;
        setActivePersonaId(nextPersonaId);
      }
    });
    return () => {
      unsub();
      model.destroy();
    };
  }, [isAdmin]);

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

  useLayoutEffect(() => {
    const el = transcriptRef.current;
    if (el && accountPreferences.chat.autoScroll && keepAtBottomRef.current) {
      cancelFolioIntent();
      el.scrollTop = el.scrollHeight;
    }
  }, [session?.messages, isStreaming, accountPreferences.chat.autoScroll, cancelFolioIntent]);

  const scrollToBottomIfPinned = useCallback(() => {
    const el = transcriptRef.current;
    if (el && accountPreferencesRef.current.chat.autoScroll && keepAtBottomRef.current) {
      cancelFolioIntent();
      el.scrollTop = el.scrollHeight;
    }
  }, [cancelFolioIntent]);

  useEffect(() => {
    const sessionMessages = Array.isArray(session?.messages) ? session.messages : [];
    const speakerName = story?.title || 'Story';
    if (!wasStreamingRef.current && isStreaming) {
      streamStartSignatureRef.current = getLatestAssistantReply(sessionMessages)?.signature ?? null;
      announce(`${speakerName} is replying...`, 'polite');
    } else if (wasStreamingRef.current && !isStreaming) {
      const latestReply = getLatestAssistantReply(sessionMessages);
      if (latestReply && latestReply.signature !== streamStartSignatureRef.current && latestReply.text) {
        announce(`${speakerName}: ${latestReply.text}`, 'polite');
        if (accountPreferencesRef.current.audio.soundEffects) {
          playUiCue('receive', accountPreferencesRef.current.audio.voiceVolume);
        }
      }
      streamStartSignatureRef.current = null;
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, session?.messages, story?.title, announce]);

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

      if (
        !nextSession?.id || (targetSessionId && nextSession.id !== targetSessionId) ||
        (nextSession.storyId && nextSession.storyId !== storyId) ||
        (nextSession.userId && nextSession.userId !== user?.id)
      ) {
        throw new Error('This session is unavailable for this Story or account.');
      }

      modelRef.current?.setStory(loadedStory);
      modelRef.current?.setSession(nextSession, { defaultPersonaId });
      modelRef.current?.setProvider(resolveSupportedProvider(nextSession.provider, isAdmin));
      setStory(loadedStory);
      setPersonas(nextPersonas);
      setActiveSessionForStory(storyId, nextSession.id);
    } catch (err: unknown) {
      if (req !== sessionRequestRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load Story scene.');
    } finally {
      if (req === sessionRequestRef.current) setLoading(false);
    }
  }, [storyId, initialSessionId, isAdmin, user?.id]);

  useEffect(() => {
    if (!authLoading && user) {
      initWorkspace();
    }
    return () => { sessionRequestRef.current += 1; };
  }, [authLoading, user, initWorkspace]);

  const handleSendText = async (text: string) => {
    const model = modelRef.current;
    if (!model || !session || isStreaming) return;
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
    const model = modelRef.current;
    if (!model || !session || isStreaming) return;
    setActionError('');
    try {
      await model.continueScene();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Continue failed.');
    }
  };

  const handleAutoPlay = async () => {
    const model = modelRef.current;
    if (!model || !session || isStreaming) return;
    setActionError('');
    try {
      await model.autoPlayTurn();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Auto-Play failed.');
    }
  };

  const handleCopy = useCallback((id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    announce('Message copied to clipboard', 'polite');
    window.setTimeout(() => setCopiedId(null), 1500);
  }, [announce]);

  const handleStartEdit = useCallback((msgId: string, initialText: string) => {
    setEditingId(msgId);
    setEditText(initialText);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const runModelAction = useCallback(
    (action: () => Promise<unknown>, fallbackMessage: string) =>
      runAsyncAction(action, {
        fallbackMessage,
        onClearError: () => setActionError(''),
        onError: setActionError,
      }),
    []
  );

  const handleSaveEdit = useCallback(async (msgId: string) => {
    const trimmed = editTextRef.current.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    const ok = await runModelAction(
      () => modelRef.current?.editMessage(msgId, trimmed) ?? Promise.resolve(),
      'Failed to save message edit.'
    );
    if (ok) {
      setEditingId(null);
    }
  }, [runModelAction]);

  const handleSwipeVariant = useCallback((msgId: string, delta: number) => {
    const target = sessionRef.current?.messages?.find((m) => m.id === msgId);
    const totalVariants = target?.variants?.length ?? 0;
    const currentIndex = target?.selectedVariantIndex ?? 0;
    const nextIndex = currentIndex + delta;
    if (totalVariants > 1 && (nextIndex < 0 || nextIndex >= totalVariants)) return;
    modelRef.current?.swipeVariant(msgId, delta);
    if (totalVariants > 1) {
      announce(`Take ${nextIndex + 1} of ${totalVariants}`, 'polite');
    }
  }, [announce]);

  const handleRegenerateVariant = useCallback((msgId: string) => {
    setRegenTargetId(msgId);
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
          modelRef.current?.regenerateVariant(
            targetId,
            instruction ? { regenerationInstruction: instruction } : {}
          ) ?? Promise.resolve(),
        'Failed to generate alternative take.'
      );
    } finally {
      setRegenSubmitting(false);
      setRegenInstruction('');
    }
  }, [regenTargetId, regenInstruction, regenSubmitting, runModelAction]);

  const handleStoryConfigUpdated = useCallback((nextConfig: StorySessionConfig, updatedAt?: string) => {
    modelRef.current?.applyStoryConfig(nextConfig, updatedAt);
    setSession((prev) =>
      prev
        ? { ...prev, storyConfig: { ...(prev.storyConfig || {}), ...nextConfig }, ...(updatedAt ? { updatedAt } : {}) }
        : prev
    );
  }, []);

  const handleTogglePin = useCallback((msgId: string) => {
    void runModelAction(
      () => modelRef.current?.togglePinMessage(msgId) ?? Promise.resolve(),
      'Failed to update pinned message.'
    );
  }, [runModelAction]);

  const handleRewind = useCallback((msgId: string) => {
    void runModelAction(
      () => modelRef.current?.rewindToMessage(msgId) ?? Promise.resolve(),
      'Failed to rewind storyline.'
    );
  }, [runModelAction]);

  if (authLoading || (user && loading)) return <ChatSkeleton story />;

  if (!user) {
    const ret = storyChatHref(storyId);
    return (
      <div className="atlas-chat-state">
        <h1>Sign in to enter this Story</h1>
        <Link href={`/auth?mode=signin&return=${encodeURIComponent(ret)}`} className="btn-secondary">
          Sign in
        </Link>
      </div>
    );
  }

  if (error || !story || !session) {
    return (
      <StatusBanner variant="error" unstyled className="flex min-h-[400px] items-center justify-center p-4">
        <DoubleBezel coreClassName="p-8 text-center space-y-4 max-w-md">
          <AlertCircle className="h-8 w-8 text-danger mx-auto" aria-hidden="true" />
          <h1 className="font-display text-lg font-bold text-text-primary">Could not open Story scene</h1>
          <p className="text-xs text-text-muted">{error || 'Story session could not be restored.'}</p>
          <div className="atlas-chat-actions">
            <button type="button" className="btn-secondary" onClick={initWorkspace}>Try again</button>
            <Link href={storyLobbyHref(storyId)} className="btn-island py-2 px-4 text-xs">Story Lobby</Link>
          </div>
        </DoubleBezel>
      </StatusBanner>
    );
  }

  const activePersona = personas.find((p) => p.id === activePersonaId);
  const userPersonaName =
    story.originType === 'wiki' && session.storyConfig?.playerRoleType === 'canon'
      ? story.cast?.find((c) => c.id === session.storyConfig?.canonCastId)?.name || activePersona?.name || 'Traveler'
      : activePersona?.name || 'Traveler';
  const userInitials = getInitials(userPersonaName);
  const presentCastNames = storyState?.presentCastNames || session.narrativeState?.story?.presentCastNames || [];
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
            src={safeStoryImgSrc(story.coverImage)}
            alt={story.title}
            style={{ width: '36px', height: '36px', borderRadius: '.55rem', objectFit: 'cover', flexShrink: 0 }}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h1 className="atlas-chat-title">
                {story.title}
              </h1>
              <span className="story-origin-badge" data-origin={story.originType}>
                {story.originType === 'wiki' ? 'Wiki' : 'Original'}
              </span>
            </div>
            <p className="atlas-chat-subtitle">
              {story.tagline || 'Multi-character ensemble scene'}
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            aria-label="AI Engine"
            value={aiProvider}
            onChange={(e) => {
              const nextProv = resolveSupportedProvider(e.target.value, isAdmin);
              setAiProvider(nextProv);
              modelRef.current?.setProvider(nextProv);
            }}
            className="select-control min-w-0 max-w-full flex-[1_1_10rem] truncate"
            style={{ minHeight: '34px', fontSize: '.76rem', width: 'auto' }}
          >
            {getAvailableProviders(isAdmin).map((p) => (
              <option key={p.id} value={p.id} disabled={p.disabled}>
                {p.id === 'colab_glm'
                  ? `${p.label} (${glmStatus?.online ? `● Online ${glmStatus.quantTier || '3.05'} bpw` : '○ Offline'})`
                  : p.label}
              </option>
            ))}
          </select>

          {isAdmin && (
            <span
              className={`font-mono text-[11px] ${glmStatus?.online ? 'text-emerald-400' : 'text-text-muted'}`}
              title="Colab G4 Endpoint Status"
            >
              {glmStatus?.online
                ? `● Online (${glmStatus.quantTier || '3.05'} bpw)`
                : '○ Offline'}
            </span>
          )}

          {isAdmin && aiProvider === 'colab_glm' && (
            <select
              aria-label="GLM Reasoning Level"
              value={reasoningLevel}
              onChange={(e) => {
                const nextLvl = normalizeReasoningLevel(e.target.value);
                setReasoningLevel(nextLvl);
                modelRef.current?.setReasoningLevel(nextLvl);
              }}
              className="select-control min-w-0 max-w-full truncate"
              style={{ minHeight: '34px', fontSize: '.76rem', width: 'auto' }}
            >
              {GLM_REASONING_LEVELS.map((lvl) => (
                <option key={lvl.id} value={lvl.id}>
                  Reasoning: {lvl.label}
                </option>
              ))}
            </select>
          )}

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

      {/* Message Stream */}
      <div
        ref={transcriptRef}
        onScroll={(e) => {
          const c = e.currentTarget;
          keepAtBottomRef.current = c.scrollHeight - c.scrollTop - c.clientHeight < 120;
          folio.onScroll(c);
        }}
        onWheel={folio.onWheel}
        onTouchStart={folio.onTouchStart}
        onTouchMove={folio.onTouchMove}
        onTouchEnd={folio.onTouchEnd}
        onTouchCancel={folio.onTouchCancel}
        onKeyDown={folio.onKeyDown}
        tabIndex={0}
        role="region"
        aria-label="Story transcript"
        className={`atlas-chat-transcript flex-1 min-h-0 overflow-y-auto p-4 md:p-6 space-y-6 ${folio.transcriptClassName}`}
      >
        {messages.map((msg, idx) => {
          const isLatest = idx === messages.length - 1;
          const isEditing = editingId === msg.id;
          const hasVariants = (msg.variants?.length ?? 0) > 1;

          return (
            <StoryMessageRow
              key={msg.id}
              msg={msg}
              isLatest={isLatest}
              isStreaming={isStreaming && (isLatest || hasVariants)}
              story={story}
              storyState={storyState}
              userPersonaName={userPersonaName}
              userInitials={userInitials}
              isEditing={isEditing}
              editText={isEditing ? editText : ''}
              isCopied={copiedId === msg.id}
              onEditTextChange={setEditText}
              onStartEdit={handleStartEdit}
              onCancelEdit={handleCancelEdit}
              onSaveEdit={handleSaveEdit}
              onCopy={handleCopy}
              onSwipeVariant={handleSwipeVariant}
              onRegenerateVariant={handleRegenerateVariant}
              onTogglePin={handleTogglePin}
              onRewind={handleRewind}
            />
          );
        })}

        {/* Streaming Preview Turn */}
        {isStreaming && modelRef.current && (
          <StoryStreamingBubble
            model={modelRef.current}
            story={story}
            storyState={storyState}
            onStreamUpdate={scrollToBottomIfPinned}
          />
        )}
      </div>

      {/* Fixed reading seam: never covers transcript, suggested moves or composer. */}
      <StoryFolioSlip
        passage={folio.passage}
        count={folio.count}
        onReturn={() => {
          folio.returnToPassage();
          const el = transcriptRef.current;
          if (el) keepAtBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        onDismiss={folio.dismiss}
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
