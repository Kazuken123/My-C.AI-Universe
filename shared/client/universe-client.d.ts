import type { AdminOperationsClient } from './admin-types.js';
export * from './admin-types.js';

export class ApiError extends Error {
  status: number;
  code?: number;
  field?: string;
  data?: unknown;
  readonly rejectedByAppRateLimit: boolean;

  constructor(message: string, status?: number, code?: number, field?: string, data?: unknown);
  static fromResponse(data: unknown, status?: number, fallbackMessage?: string): ApiError;
}

export class AccountScopeChangedError extends Error {}

export interface UniverseClientOptions {
  baseUrl?: string;
  getToken?: () => string | null;
  getAuthTokenVersion?: () => number;
  bindChatRequestIds?: boolean;
  setToken?: (token: string | null | undefined) => void;
  removeToken?: () => void;
  syncAuthCookie?: (token: string | null | undefined) => void;
  onRequestStart?: (info: { url: string; silent: boolean }) => void;
  onRequestEnd?: (info: { url: string; silent: boolean }) => void;
  fetchImpl?: typeof fetch;
}

export interface UniverseRequestOptions extends RequestInit {
  silent?: boolean;
  token?: string | null;
}

export interface CanonOverride {
  id: string;
  type: 'delete_event' | 'alter_event' | 'add_fact' | 'alter_relationship';
  target: string;
  replacement: string;
  note?: string;
}

export interface StoryCastMember {
  id: string;
  storyId: string;
  sourceCharacterId?: string | null;
  name: string;
  roleTier: 'lead' | 'supporting' | 'antagonist' | 'minor';
  avatar: string;
  expressions?: Record<string, string>;
  appearance: string;
  personality: string;
  motivation: string;
  frictionTrigger: string;
  speechStyle: string;
  canonArcIntro: string;
  keywords: string[];
  isPlayableCanon: boolean;
  wikiUrl: string;
  sortOrder: number;
}

export interface StoryLorebookEntry {
  id: string;
  storyId: string;
  title: string;
  category: 'location' | 'faction' | 'rule' | 'event' | 'arc' | 'item';
  keywords: string[];
  content: string;
  priority: number;
  cooldownTurns: number;
  arcScope: string;
}

export interface StoryArc {
  id: string;
  title: string;
  summary: string;
  startingScene: string;
  canonMilestones: string[];
  activeCastNames: string[];
}

export interface StoryEventSeed {
  id?: string;
  title: string;
  description: string;
  triggerHint?: string;
  weight?: number;
}

export interface StartingHook {
  id?: string;
  title: string;
  summary: string;
  openingScene: string;
  activeCastNames?: string[];
}

export interface StorySummary {
  id: string;
  originType: 'wiki' | 'original';
  title: string;
  tagline: string;
  coverImage: string;
  wikiSourceUrl: string;
  genreTags: string[];
  toneStyle: string;
  visibility: 'public' | 'draft';
  creator: string;
  ownerUserId: string | null;
  interactions: number;
  likes: number;
  createdAt: string;
  updatedAt: string;
  castCount?: number;
  arcCount?: number;
  hookCount?: number;
  cast?: StoryCastMember[];
  arcs?: StoryArc[];
  startingHooks?: StartingHook[];
}

export interface Story extends StorySummary {
  worldPremise: string;
  worldRules: string;
  arcs: StoryArc[];
  eventDeck: StoryEventSeed[];
  canonOverrides: CanonOverride[];
  startingHooks: StartingHook[];
  cast?: StoryCastMember[];
  lorebooks?: StoryLorebookEntry[];
}

export interface StorySessionConfig {
  startingArcId?: string | null;
  playerRoleType?: 'oc' | 'canon';
  canonCastId?: string | null;
  canonStrictness?: 'faithful' | 'butterfly' | 'au';
  openingHookIndex?: number;
  sessionOverrides?: CanonOverride[];
  directorEffort?: 'off' | 'low' | 'medium' | 'high';
  writingStyle?: 'default' | 'romance' | 'hard_boiled' | 'comic' | 'literary';
  outputLength?: 'default' | '1.5x' | '2x' | '3x';
  thinkingDepth?: 'off' | 'basic' | 'deep' | 'deeper';
  userNote?: string;
}

export type StoryLedgerRuntimeProvenance = 'inferred' | 'unavailable';

export interface StoryLedgerWorldEntry {
  id: string;
  name: string;
  location: string;
  status: string;
  agenda: string;
  knownFacts: string[];
  lastUpdatedTurn: number | null;
}

export interface StoryCheckpointState {
  turnIndex: number;
  location: string | null;
  arcId: string | null;
  arcTitle: string | null;
  beatType: string | null;
  beatLabel: string | null;
  canonDivergence: number | null;
  tensionLevel: number | null;
  activeEventCount: number | null;
}

export type StoryCheckpoint = {
  id: string | null;
  position: number | null;
  kind: 'initial' | 'turn' | 'autoplay' | null;
  messageId: string | null;
  createdAt: string | null;
} & (
  | { stateStatus: 'recorded'; state: StoryCheckpointState }
  | { stateStatus: 'unavailable' | 'malformed' | 'oversized'; state: null }
);

export interface StoryChronicleCursor {
  kind: 'internal_summarization';
  summarizedCount: number | null;
  lastMessageId: string | null;
  revision: number | null;
  updatedAt: string | null;
}

export interface StorySiblingPlaythrough {
  sessionId: string;
  title: string | null;
  revision: number | null;
  turnIndex: number | null;
  messageCount: number | null;
  updatedAt: string | null;
  isCurrent: boolean;
}

export interface StoryCheckpoints {
  meta: {
    sessionId: string;
    storyId: string | null;
    revision: number | null;
    storyAvailable: boolean;
    legacy: boolean;
    bounds: { checkpoints: number; siblings: number; text: number; stateJsonBytes: number };
    truncation: { checkpoints: boolean; siblings: boolean; text: boolean; stateJson: boolean };
  };
  checkpoints: StoryCheckpoint[];
  chronicleCursor: StoryChronicleCursor | null;
  siblings: StorySiblingPlaythrough[];
}

export interface StoryLedger {
  meta: {
    sessionId: string;
    storyId: string | null;
    revision: number | null;
    turnIndex: number | null;
    storyAvailable: boolean;
    legacy: boolean;
    bounds: {
      overrides: 24;
      milestones: 24;
      npcs: 24;
      factions: 8;
      events: 8;
      knownFacts: 6;
      memories: 30;
      text: 320;
      key: 128;
      scan: 256;
      parentJsonBytes: 262144;
      sessionJsonBytes: 262144;
      stateMemoryText: 4096;
      forgottenKeys: 2048;
    };
    truncation: Record<'overrides' | 'milestones' | 'npcs' | 'factions' | 'events' | 'knownFacts' |
      'memories' | 'text' | 'sessionJson', boolean>;
  };
  canon: {
    baseline: { title: string; worldPremise: string; worldRules: string; provenance: 'authored' } | null;
    userNote: { content: string; provenance: 'authored' } | null;
    overrides: Array<{
      id: string | null;
      type: CanonOverride['type'];
      target: string;
      replacement: string;
      note: string;
      source: 'story' | 'session';
      provenance: 'authored';
    }>;
    milestones: Array<{ arcId: string | null; content: string; provenance: 'authored' | 'inferred' }>;
  };
  relationships: {
    npcs: Array<{
      id: string;
      name: string;
      trust: number | null;
      affinity: number | null;
      disposition: string;
      note: string;
      provenance: StoryLedgerRuntimeProvenance;
    }>;
    sessionAppraisal: { provenance: 'unavailable' };
  };
  worldLedger: {
    provenance: StoryLedgerRuntimeProvenance;
    npcs: StoryLedgerWorldEntry[];
    factions: StoryLedgerWorldEntry[];
  };
  events: {
    provenance: StoryLedgerRuntimeProvenance;
    items: Array<{ title: string; description: string; ttlTurns: number | null }>;
  };
  memories: {
    provenance: StoryLedgerRuntimeProvenance;
    items: Array<{
      id: string;
      source: 'story_memory' | 'session_state';
      kind: string;
      content: string;
      createdAt: string | null;
      provenance: 'inferred';
    }>;
  };
}

export interface StoryNpcRelationState {
  name: string;
  trust: number;
  affinity: number;
  disposition: string;
  note?: string;
}

export interface StoryActiveEventState {
  title: string;
  description?: string;
  ttlTurns?: number;
}

export interface StoryNarrativeState {
  turnIndex: number;
  turnsSinceLastBeat: number;
  location: string;
  timeLabel: string;
  arcId: string | null;
  arcTitle: string;
  presentCastIds: string[];
  presentCastNames: string[];
  activeEvents: StoryActiveEventState[];
  npcRelations: Record<string, StoryNpcRelationState>;
  loreCooldowns: Record<string, number>;
  npcCooldowns: Record<string, number>;
  canonDivergence: number;
  tensionLevel: number;
  triggeredMilestones: string[];
  lastSuggestedActions?: string[];
  lastBeat?: { beatType: string; label?: string; eventHook?: any; directorDirective?: string; characterAgendas?: any[] } | null;
}

export interface WikiDiscoverCandidate {
  title: string;
  pageId?: number;
  summary?: string;
  url?: string;
  image?: string;
  selected?: boolean;
  roleHint?: string;
}

export interface WikiDiscoverResponse {
  siteOrigin: string;
  sourceUrl: string;
  title: string;
  tagline: string;
  coverImage: string;
  fallbackSinglePage: boolean;
  castCandidates: WikiDiscoverCandidate[];
  arcCandidates: WikiDiscoverCandidate[];
  loreCandidates: WikiDiscoverCandidate[];
}

export interface WikiCompileProgressEvent {
  step: string;
  completed: number;
  total: number;
  message: string;
  [key: string]: any;
}

export interface WikiCompileDoneEvent {
  done: true;
  draft: Story;
  [key: string]: any;
}

export interface StoryAssistPayload {
  step: 'premise' | 'cast' | 'lore' | 'opening';
  context: Record<string, any>;
}

export interface CreateStorySessionPayload extends StorySessionConfig {
  personaId?: string;
  provider?: string;
}

export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high';

export interface GlmEndpointStatus {
  configured: boolean;
  online: boolean;
  status: 'online' | 'offline' | 'unconfigured';
  endpointUrl: string | null;
  modelName: string;
  quantTier: string | null;
  maxContext: number | null;
  source: string | null;
  updatedAt: string | null;
  checkedAt: string;
  latencyMs: number | null;
  models: string[];
  error: string | null;
}

export interface UpdateGlmEndpointPayload {
  endpointUrl: string;
  modelName?: string;
  quantTier?: string;
  maxContext?: number;
}

export interface StoryTurnStreamPayload {
  sessionId: string;
  storyId?: string;
  charId?: string;
  message?: string;
  autoPlay?: boolean;
  continue?: boolean;
  regenerate?: boolean;
  regenerationInstruction?: string;
  messageId?: string;
  provider?: string;
  reasoningLevel?: ReasoningLevel;
  personaId?: string;
  memory?: Array<{ role: string; content: string }>;
}

export interface StoryTurnDirectorEvent {
  beatType: string;
  label?: string;
  eventHook?: any;
  [key: string]: any;
}

export interface StoryTurnDoneEvent {
  done: true;
  sessionId: string;
  response?: string;
  userMessage?: any;
  aiMessage?: any;
  storyState?: StoryNarrativeState | null;
  messageMetadata?: Record<string, any>;
  relationship?: any;
  [key: string]: any;
}

export interface StoryTurnStreamCallbacks<TDone = StoryTurnDoneEvent> {
  onDirector?: (director: StoryTurnDirectorEvent, frame?: Record<string, unknown>) => Promise<void> | void;
  onProgress?: (progress: WikiCompileProgressEvent) => Promise<void> | void;
  onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
  onToken?: (token: string) => void;
  onDone?: (doneChunk: TDone) => Promise<void> | void;
  onError?: (error: Error) => void;
  inactivityTimeoutMs?: number;
  abortController?: AbortController;
  onTimeout?: () => void;
}

export interface AuthMutationOptions {
  persistToken?: boolean;
  shouldCommitToken?: (res?: unknown) => boolean;
  token?: string | null;
}

export class UniverseClient {
  baseUrl: string;

  constructor(options?: UniverseClientOptions | string);
  getToken(): string | null;
  setToken(token: string | null | undefined): void;
  syncAuthCookie(token: string | null | undefined): void;
  request<T = unknown>(url: string, options?: UniverseRequestOptions): Promise<T>;

  register(payload: unknown, options?: AuthMutationOptions): Promise<any>;
  login(payload: unknown, options?: AuthMutationOptions): Promise<any>;
  socialAuth(payload: unknown, options?: AuthMutationOptions): Promise<any>;
  getAuthConfig(options?: UniverseRequestOptions): Promise<{ googleClientId: string }>;
  socialLogin(payload: unknown, options?: AuthMutationOptions): Promise<any>;
  forgotPassword(payloadOrEmail: unknown): Promise<any>;
  verifyResetCode(payload: unknown): Promise<any>;
  resetPassword(payload: unknown): Promise<any>;
  getMe(token?: string): Promise<any>;
  updateProfile(payload: unknown, options?: AuthMutationOptions): Promise<any>;
  updatePreferences(preferences: unknown, options?: AuthMutationOptions): Promise<any>;
  uploadAvatar(imageData: string): Promise<any>;
  getCurrentUser(): Promise<any>;
  logout(options?: AuthMutationOptions): Promise<any>;

  getHealth(options?: UniverseRequestOptions): Promise<any>;
  getPing(): Promise<any>;

  getCharacters(params?: Record<string, any>): Promise<any>;
  getCharacter(id: string): Promise<any>;
  createCharacter(payload: unknown): Promise<any>;
  updateCharacter(id: string, payload: unknown): Promise<any>;
  deleteCharacter(id: string): Promise<any>;
  toggleLike(id: string): Promise<any>;
  parseWikiPreview(url: string): Promise<any>;
  parseWiki(url: string): Promise<any>;
  generateCharacterAI(concept: string): Promise<any>;
  generateCharacter(concept: string): Promise<any>;
  generateCharacterImage(payload: {
    name?: string;
    appearance?: string;
    personality?: string;
    tagline?: string;
    style?: string;
    expression?: string;
    prompt?: string;
    seed?: number;
  }): Promise<{
    url: string;
    filename: string;
    storageKey: string;
    mimeType: string;
    size: number;
    expression: string | null;
    seed: number;
    provider: string;
    model: string;
  }>;
  generateCharacterExpressions(payload: {
    name?: string;
    appearance?: string;
    personality?: string;
    tagline?: string;
    style?: string;
    prompt?: string;
    seed?: number;
    expressions?: string[];
  }): Promise<{
    expressions: Record<string, string>;
    avatar: string;
    seed: number;
    provider: string;
    model: string;
    errors?: Record<string, string>;
  }>;

  getStories(params?: {
    origin?: 'all' | 'wiki' | 'original' | string;
    q?: string;
    search?: string;
    mine?: boolean;
    sort?: string;
  }): Promise<{ stories: StorySummary[] }>;
  getStory(id: string): Promise<{ story: Story }>;
  createStory(payload: Partial<Story>): Promise<{ story: Story }>;
  updateStory(id: string, payload: Partial<Story>): Promise<{ story: Story }>;
  deleteStory(id: string): Promise<{ deleted: boolean; id: string }>;
  toggleStoryLike(id: string, options?: UniverseRequestOptions): Promise<{ liked: boolean; likes: number }>;
  discoverWikiUniverse(urlOrPayload: string | { url: string }): Promise<WikiDiscoverResponse>;
  compileWikiUniverseStream(
    payload: Record<string, any>,
    onProgress: (progress: WikiCompileProgressEvent) => Promise<void> | void,
    onDone?: (doneChunk: WikiCompileDoneEvent) => Promise<void> | void,
    options?: {
      onError?: (error: Error) => void;
      onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
      requireDone?: boolean;
      incompleteStreamMessage?: string;
      abortController?: AbortController;
      inactivityTimeoutMs?: number;
      onTimeout?: () => void;
    }
  ): Promise<void>;
  compileWikiUniverseStream(
    payload: Record<string, any>,
    callbacks: {
      onProgress?: (progress: WikiCompileProgressEvent) => Promise<void> | void;
      onDone?: (doneChunk: WikiCompileDoneEvent) => Promise<void> | void;
      onError?: (error: Error) => void;
      onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
      requireDone?: boolean;
      incompleteStreamMessage?: string;
      abortController?: AbortController;
      inactivityTimeoutMs?: number;
      onTimeout?: () => void;
    }
  ): Promise<void>;
  applyWikiCanonOverrides(payload: {
    draft: Partial<Story>;
    canonOverrides: CanonOverride[];
  }): Promise<{ draft: Story; summary: string }>;
  assistOriginalStory(payload: StoryAssistPayload): Promise<{ suggestion: Record<string, any> }>;
  assistOriginalStory(
    step: StoryAssistPayload['step'],
    context?: Record<string, any>
  ): Promise<{ suggestion: Record<string, any> }>;
  createStorySession(
    storyId: string,
    payload?: CreateStorySessionPayload
  ): Promise<{ session: any; story: Story }>;
  createStorySession(
    payload: CreateStorySessionPayload & { storyId: string }
  ): Promise<{ session: any; story: Story }>;
  getStoryMemories(sessionId: string): Promise<{
    memories: Array<{
      id: string;
      sessionId?: string | null;
      storyId?: string;
      kind?: string;
      source?: string;
      content: string;
      evidence?: string;
      messageId?: string;
      createdAt: string;
    }>;
    count: number;
    storySummary: string;
  }>;

  getChatSessions(characterId?: string | null): Promise<any>;
  createChatSession(payload: unknown): Promise<any>;
  getChatSession(sessionId: string, options?: { signal?: AbortSignal }): Promise<any>;
  getStoryLedger(sessionId: string, options?: { signal?: AbortSignal }): Promise<StoryLedger>;
  getStoryCheckpoints(sessionId: string, options?: { signal?: AbortSignal }): Promise<StoryCheckpoints>;
  deleteChatSession(sessionId: string): Promise<any>;
  updateSessionRelationship(sessionId: string, payload: unknown): Promise<any>;
  updateSessionVoice(sessionId: string, payload: unknown): Promise<any>;
  updateStoryConfig(
    sessionId: string,
    payload: Partial<Pick<StorySessionConfig, 'writingStyle' | 'outputLength' | 'thinkingDepth' | 'directorEffort' | 'userNote'>>
  ): Promise<{ success: boolean; sessionId: string; storyConfig: StorySessionConfig; updatedAt: string }>;

  searchVoiceModels(params?: Record<string, any>): Promise<any>;
  createCustomVoice(payload: unknown): Promise<any>;
  synthesizeMessageVoice(payload: unknown): Promise<Blob>;

  sendChatMessage(payload: unknown): Promise<any>;
  sendChatMessageStream(
    payload: unknown,
    onToken: (token: string) => void,
    onDone?: (doneChunk: any) => Promise<void> | void,
    extraCallbacks?: Omit<StoryTurnStreamCallbacks, 'onToken' | 'onDone'>
  ): Promise<void>;
  sendChatMessageStream(
    payload: unknown,
    callbacks: StoryTurnStreamCallbacks
  ): Promise<void>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    callbacks?: StoryTurnStreamCallbacks
  ): Promise<void>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: StoryTurnDoneEvent) => Promise<void> | void
  ): Promise<void>;
  updateChatMessage(sessionId: string, messageId: string, payload: unknown): Promise<any>;
  rewindChatSession(sessionId: string, messageId: string): Promise<any>;

  getPersonas(): Promise<any>;
  createPersona(payload: unknown): Promise<any>;
  updatePersona(id: string, payload: unknown): Promise<any>;
  setDefaultPersona(id: string): Promise<any>;
  deletePersona(id: string): Promise<any>;

  getMemories(characterId: string, sessionId?: string | null): Promise<any>;
  addMemory(characterId: string, content: string): Promise<any>;
  deleteMemory(id: string): Promise<any>;

  getAdminOverview(options?: UniverseRequestOptions): Promise<any>;
  updateUserRole(userId: string, role: string): Promise<any>;
  deleteAdminUser(userId: string): Promise<any>;
  deleteAdminCharacter(characterId: string): Promise<any>;
  getAdminRateLimits(options?: UniverseRequestOptions): Promise<any>;
  getColabGlmStatus(options?: UniverseRequestOptions & { force?: boolean }): Promise<GlmEndpointStatus>;
  updateColabGlmEndpoint(payload: UpdateGlmEndpointPayload): Promise<GlmEndpointStatus & { success?: boolean }>;
  clearColabGlmEndpoint(): Promise<GlmEndpointStatus & { success?: boolean }>;
}

export interface UniverseClient extends AdminOperationsClient {}
