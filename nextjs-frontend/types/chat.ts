import type { Character } from './character';
import type { StorySessionConfig, StoryNarrativeState } from './story';

export interface MessageVariant {
  id: string;
  text: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  content: string;
  selectedVariantIndex: number;
  variants: MessageVariant[];
  isPinned: boolean;
  rating: number;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface RelationshipMetrics {
  changeReason?: string;
  emotionIntensity?: number;
  affinity: number;
  trust: number;
  strain: number;
  relationshipStage: string;
  relationshipMood: string;
}

export interface ChatSessionSummary {
  id: string;
  userId?: string | null;
  mode?: 'character' | 'story';
  characterId: string;
  characterName: string;
  characterAvatar: string;
  characterTagline: string;
  storyId?: string | null;
  storyTitle?: string;
  storyCoverImage?: string;
  storyOriginType?: 'wiki' | 'original' | string;
  personaId?: string;
  title: string;
  provider: string;
  affinity: number;
  trust: number;
  strain: number;
  relationshipStage: string;
  relationshipMood: string;
  voice_id_override?: string;
  voiceIdOverride?: string;
  voice_name_override?: string;
  voiceNameOverride?: string;
  messageCount: number;
  lastMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatSession {
  id: string;
  userId?: string | null;
  mode?: 'character' | 'story';
  characterId: string;
  characterName?: string;
  characterAvatar?: string;
  characterTagline?: string;
  storyId?: string | null;
  storyTitle?: string;
  storyCoverImage?: string;
  storyOriginType?: 'wiki' | 'original' | string;
  storyConfig?: StorySessionConfig;
  personaId?: string;
  title: string;
  provider: string;
  affinity?: number;
  trust?: number;
  strain?: number;
  relationshipStage?: string;
  relationshipMood?: string;
  relationship?: RelationshipMetrics;
  voice_id_override?: string;
  voiceIdOverride?: string;
  voice_name_override?: string;
  voiceNameOverride?: string;
  narrativeState?: {
    lastChange?: string;
    emotion?: { intensity?: number };
    memories?: Array<{ kind: string; content: string; evidence: string; messageId: string }>;
    story?: StoryNarrativeState;
  };
  revision?: number;
  createdAt: string;
  updatedAt?: string;
  messages: ChatMessage[];
}

export interface CreateChatSessionPayload {
  characterId: string;
  personaId?: string;
  title?: string;
  provider?: string;
}

export interface UpdateMessagePayload {
  selectedVariantIndex?: number;
  content?: string;
  isPinned?: boolean;
  rating?: number;
}

export interface UpdateMessageResponse {
  sessionId?: string;
  message: ChatMessage;
  revision?: number;
  updatedAt?: string;
  relationship?: RelationshipMetrics;
  narrativeState?: ChatSession['narrativeState'];
}

export interface UpdateRelationshipPayload {
  affinity?: number;
  trust?: number;
  strain?: number;
  relationshipStage?: string;
  relationshipMood?: string;
}

export interface SendChatMessagePayload {
  charId?: string;
  storyId?: string;
  sessionId?: string;
  message?: string;
  autoPlay?: boolean;
  memory?: Array<{ role: string; content: string }>;
  personaId?: string;
  provider?: string;
  reasoningLevel?: 'off' | 'low' | 'medium' | 'high';
  regenerate?: boolean;
  regenerationInstruction?: string;
  messageId?: string;
  excludeVariants?: string[];
  continue?: boolean;
  lastMessage?: string;
}

export interface SendChatMessageResponse {
  response: string;
  sessionId: string;
  userMessage?: ChatMessage;
  aiMessage?: ChatMessage;
  message?: ChatMessage;
  regenerated?: boolean;
  continuation?: boolean;
  characterUpdated?: Character;
  memoriesUsed?: number;
  relationship?: RelationshipMetrics;
  storyState?: StoryNarrativeState | null;
  messageMetadata?: Record<string, any>;
}

export interface ChatStreamTokenChunk {
  token: string;
}

export interface ChatStreamDoneChunk {
  done: true;
  sessionId: string;
  userMessage?: ChatMessage;
  aiMessage?: ChatMessage;
  response: string;
  relationship?: RelationshipMetrics;
  storyState?: StoryNarrativeState | null;
  messageMetadata?: Record<string, any>;
}

export type ChatStreamChunk = ChatStreamTokenChunk | ChatStreamDoneChunk;
