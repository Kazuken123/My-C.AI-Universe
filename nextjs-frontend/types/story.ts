export type {
  CanonOverride,
  StoryCastMember,
  StoryLorebookEntry,
  StoryArc,
  StoryEventSeed,
  StartingHook,
  StorySummary,
  Story,
  StorySessionConfig,
  StoryNpcRelationState,
  StoryActiveEventState,
  StoryNarrativeState,
  WikiDiscoverCandidate,
  WikiDiscoverResponse,
  WikiCompileProgressEvent,
  WikiCompileDoneEvent,
  StoryAssistPayload,
  CreateStorySessionPayload,
  StoryTurnStreamPayload,
  StoryTurnDirectorEvent,
  StoryTurnDoneEvent,
  StoryTurnStreamCallbacks,
} from '../../frontend/js/shared/universe-client.js';

export interface StoryListParams {
  origin?: 'all' | 'wiki' | 'original' | string;
  q?: string;
  search?: string;
  mine?: boolean;
  sort?: string;
}

export interface StoryMemoryItem {
  id: string;
  sessionId?: string | null;
  storyId?: string;
  kind?: string;
  source?: string;
  content: string;
  evidence?: string;
  messageId?: string;
  createdAt: string;
}

export type StorySummaryWithLike = import('../../frontend/js/shared/universe-client.js').StorySummary & {
  isLiked?: boolean;
  canonOverridesCount?: number;
  canonOverrides?: import('../../frontend/js/shared/universe-client.js').CanonOverride[];
};

export type StoryWithLike = import('../../frontend/js/shared/universe-client.js').Story & {
  isLiked?: boolean;
  memories?: StoryMemoryItem[];
};
