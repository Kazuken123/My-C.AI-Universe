import type {
  UniverseClient,
  StoryNarrativeState,
  StorySessionConfig,
  StoryTurnDirectorEvent,
  StoryTurnStreamCallbacks,
} from './universe-client.js';

export interface ChatSessionModelState<TSession = any, TCharacter = any, TStory = any> {
  session: TSession | null;
  character: TCharacter | null;
  story: TStory | null;
  mode: 'character' | 'story';
  storyState: StoryNarrativeState | null;
  activeDirectorBeat: StoryTurnDirectorEvent | null;
  provider: string;
  reasoningLevel: 'off' | 'low' | 'medium' | 'high';
  activePersonaId: string;
  isStreaming: boolean;
  streamingBuffer: string;
}

export interface ChatSessionModelOptions {
  client: Pick<
    UniverseClient,
    | 'updateChatMessage'
    | 'sendChatMessage'
    | 'getChatSession'
    | 'rewindChatSession'
    | 'updateSessionRelationship'
    | 'deleteChatSession'
  > & {
    sendChatMessageStream: (
      payload: any,
      onToken: (token: string) => void,
      onDone?: (doneChunk: any) => Promise<void> | void,
      extraCallbacks?: Omit<StoryTurnStreamCallbacks, 'onToken' | 'onDone'>
    ) => Promise<void>;
  } & Partial<Pick<UniverseClient, 'sendStoryTurnStream' | 'updateStoryConfig'>>;
  debounceMs?: number;
  setActiveSession?: (scopeKey?: string | null, sessionId?: string | null) => void;
  clearActiveSession?: (scopeKey?: string | null, expectedSessionId?: string | null) => void;
}

export class ChatSessionModel<TSession = any, TCharacter = any, TStory = any> {
  client: ChatSessionModelOptions['client'];
  debounceMs: number;
  state: ChatSessionModelState<TSession, TCharacter, TStory>;

  constructor(options: ChatSessionModelOptions);
  getState(): ChatSessionModelState<TSession, TCharacter, TStory>;
  subscribe(listener: (state: ChatSessionModelState<TSession, TCharacter, TStory>) => void): () => void;
  setCharacter(character: TCharacter | null): void;
  setStory(story: TStory | null): void;
  setProvider(provider: string): void;
  setReasoningLevel(reasoningLevel: 'off' | 'low' | 'medium' | 'high'): void;
  setActivePersonaId(personaId: string): void;
  setSession(session: TSession | null, opts?: { defaultPersonaId?: string }): void;
  swipeVariant(messageId: string, deltaOrIndex: number, options?: { isIndex?: boolean }): any;
  queueVariantSync(sessionId: string, msgId: string, selectedVariantIndex: number): void;
  flushVariantSync(msgId?: string): Promise<void>;
  applyStreamDone(
    donePayload: any,
    options?: { tempUserMsgId?: string | null; fallbackUserMsg?: any; accumulatedText?: string }
  ): any;
  sendMessage(
    text: string,
    options?: {
      onToken?: (token: string, accumulated: string) => void;
      onDone?: (doneChunk: any, finalized: any) => Promise<void> | void;
      onDirector?: (director: StoryTurnDirectorEvent, frame?: Record<string, unknown>) => Promise<void> | void;
      onError?: (error: Error) => void;
      abortController?: AbortController;
      autoPlay?: boolean;
      memoryLimit?: number;
    }
  ): Promise<any>;
  autoPlayTurn(options?: {
    onToken?: (token: string, accumulated: string) => void;
    onDone?: (doneChunk: any, finalized: any) => Promise<void> | void;
    onDirector?: (director: StoryTurnDirectorEvent, frame?: Record<string, unknown>) => Promise<void> | void;
    onError?: (error: Error) => void;
    memoryLimit?: number;
  }): Promise<any>;
  regenerateVariant(messageId: string, overrides?: Record<string, unknown>): Promise<any>;
  continueScene(overrides?: Record<string, unknown>): Promise<any>;
  editMessage(messageId: string, content: string): Promise<any>;
  togglePinMessage(messageId: string): Promise<any>;
  rateMessage(messageId: string, rating: number): Promise<any>;
  rewindToMessage(messageId: string): Promise<TSession | null>;
  updateRelationship(payload: Record<string, unknown>): Promise<any>;
  applyStoryConfig(nextStoryConfig: StorySessionConfig, updatedAt?: string): void;
  updateStoryConfig(
    payload: Partial<Pick<StorySessionConfig, 'writingStyle' | 'outputLength' | 'thinkingDepth' | 'directorEffort' | 'userNote'>>
  ): Promise<any>;
  deleteSession(sessionId?: string, scopeId?: string): Promise<void>;
  destroy(): void;
}
