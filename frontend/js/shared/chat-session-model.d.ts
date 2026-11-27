import type { UniverseClient } from './universe-client.js';

export interface ChatSessionModelState<TSession = any, TCharacter = any> {
  session: TSession | null;
  character: TCharacter | null;
  provider: string;
  activePersonaId: string;
  isStreaming: boolean;
  streamingBuffer: string;
}

export interface ChatSessionModelOptions {
  client: Pick<
    UniverseClient,
    | 'updateChatMessage'
    | 'sendChatMessageStream'
    | 'sendChatMessage'
    | 'getChatSession'
    | 'rewindChatSession'
    | 'updateSessionRelationship'
    | 'deleteChatSession'
  >;
  debounceMs?: number;
  setActiveSession?: (characterId?: string | null, sessionId?: string | null) => void;
  clearActiveSession?: (characterId?: string | null, expectedSessionId?: string | null) => void;
}

export class ChatSessionModel<TSession = any, TCharacter = any> {
  client: ChatSessionModelOptions['client'];
  debounceMs: number;
  state: ChatSessionModelState<TSession, TCharacter>;

  constructor(options: ChatSessionModelOptions);
  getState(): ChatSessionModelState<TSession, TCharacter>;
  subscribe(listener: (state: ChatSessionModelState<TSession, TCharacter>) => void): () => void;
  setCharacter(character: TCharacter | null): void;
  setProvider(provider: string): void;
  setActivePersonaId(personaId: string): void;
  setSession(session: TSession | null, opts?: { defaultPersonaId?: string }): void;
  swipeVariant(messageId: string, deltaOrIndex: number, options?: { isIndex?: boolean }): any;
  queueVariantSync(sessionId: string, msgId: string, selectedVariantIndex: number): void;
  flushVariantSync(msgId?: string): Promise<void>;
  applyStreamDone(
    donePayload: any,
    options?: { tempUserMsgId?: string; fallbackUserMsg?: any; accumulatedText?: string }
  ): any;
  sendMessage(
    text: string,
    options?: {
      onToken?: (token: string, accumulated: string) => void;
      onDone?: (doneChunk: any, finalized: any) => Promise<void> | void;
      memoryLimit?: number;
    }
  ): Promise<any>;
  regenerateVariant(messageId: string, overrides?: Record<string, unknown>): Promise<any>;
  continueScene(overrides?: Record<string, unknown>): Promise<any>;
  editMessage(messageId: string, content: string): Promise<any>;
  togglePinMessage(messageId: string): Promise<any>;
  rateMessage(messageId: string, rating: number): Promise<any>;
  rewindToMessage(messageId: string): Promise<TSession | null>;
  updateRelationship(payload: Record<string, unknown>): Promise<any>;
  deleteSession(sessionId?: string, characterId?: string): Promise<void>;
  destroy(): void;
}
