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
  StoryCheckpoints,
  StoryCheckpoint,
  StoryCheckpointState,
  StoryChronicleCursor,
  StorySiblingPlaythrough,
  StoryLedger,
  StoryLedgerRuntimeProvenance,
  StoryLedgerWorldEntry,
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
} from '../../shared/client/universe-client.js';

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

export type StorySummaryWithLike = import('../../shared/client/universe-client.js').StorySummary & {
  isLiked?: boolean;
  canonOverridesCount?: number;
  canonOverrides?: import('../../shared/client/universe-client.js').CanonOverride[];
};

export type StoryWithLike = import('../../shared/client/universe-client.js').Story & {
  isLiked?: boolean;
  memories?: StoryMemoryItem[];
};
