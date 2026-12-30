import { UniverseClient, type UniverseRequestOptions } from '../../shared/client/universe-client.js';
import { getAuthTokenVersion } from '../../shared/client/auth-token.js';
import { getAuthToken, setAuthToken, removeAuthToken } from './auth';
import type {
  HealthResponse,
  SystemPingResponse,
  AdminOverviewResponse,
  AdminOperationsClient,
  GlmEndpointStatus,
  UpdateGlmEndpointPayload,
} from '@/types/api';
import type { AccountPreferences, AccountPreferencesPatch } from '../../shared/domain/user-preferences.js';
import type {
  AuthConfigResponse,
  AuthResponse,
  AuthMeResponse,
  LoginCredentials,
  RegisterPayload,
  SocialAuthPayload,
  ForgotPasswordPayload,
  ForgotPasswordResponse,
  VerifyResetCodePayload,
  VerifyResetCodeResponse,
  ResetPasswordPayload,
  ResetPasswordResponse,
  UpdateProfilePayload,
  UploadAvatarResponse,
  LogoutResponse,
  User,
} from '@/types/auth';
import type {
  Character,
  CharacterListParams,
  CharacterCreatePayload,
  CharacterUpdatePayload,
  CharacterLikeResponse,
  WikiParseResponse,
  AIGenerateCharacterResponse,
  GenerateCharacterImagePayload,
  GenerateCharacterImageResponse,
  GenerateCharacterExpressionsResponse,
} from '@/types/character';
import type {
  ChatSession,
  ChatSessionSummary,
  CreateChatSessionPayload,
  SendChatMessagePayload,
  SendChatMessageResponse,
  ChatStreamDoneChunk,
  UpdateMessagePayload,
  UpdateMessageResponse,
  UpdateRelationshipPayload,
  RelationshipMetrics,
} from '@/types/chat';
import type {
  UserPersona,
  PersonaCreatePayload,
  PersonaUpdatePayload,
} from '@/types/persona';
import type {
  CharacterMemory,
  MemoriesResponse,
} from '@/types/memory';
import type {
  CanonOverride,
  CreateStorySessionPayload,
  Story,
  StoryAssistPayload,
  StoryCheckpoints,
  StoryLedger,
  StoryListParams,
  StoryMemoryItem,
  StorySessionConfig,
  StorySummaryWithLike,
  StoryTurnDoneEvent,
  StoryTurnStreamCallbacks,
  StoryTurnStreamPayload,
  StoryWithLike,
  WikiCompileDoneEvent,
  WikiCompileProgressEvent,
  WikiDiscoverResponse,
} from '@/types/story';

export type { AuthMutationOptions, UniverseRequestOptions as RequestOptions } from '../../shared/client/universe-client.js';
import type { AuthMutationOptions } from '../../shared/client/universe-client.js';

export interface FrontendApiClient extends AdminOperationsClient {
  request<T>(endpoint: string, options?: UniverseRequestOptions): Promise<T>;

  // Authentication & Profile
  register(payload: RegisterPayload, options?: AuthMutationOptions): Promise<AuthResponse>;
  login(payload: LoginCredentials, options?: AuthMutationOptions): Promise<AuthResponse>;
  socialAuth(payload: SocialAuthPayload, options?: AuthMutationOptions): Promise<AuthResponse>;
  getAuthConfig(): Promise<AuthConfigResponse>;
  getMe(token?: string): Promise<AuthMeResponse>;
  updateProfile(payload: UpdateProfilePayload, options?: AuthMutationOptions): Promise<{ user: User; message: string }>;
  updatePreferences(preferences: AccountPreferencesPatch, options?: AuthMutationOptions): Promise<{ user: User; preferences: AccountPreferences; message: string }>;
  uploadAvatar(base64Image: string): Promise<UploadAvatarResponse>;
  forgotPassword(payload: ForgotPasswordPayload): Promise<ForgotPasswordResponse>;
  verifyResetCode(payload: VerifyResetCodePayload): Promise<VerifyResetCodeResponse>;
  resetPassword(payload: ResetPasswordPayload): Promise<ResetPasswordResponse>;
  logout(options?: AuthMutationOptions): Promise<LogoutResponse>;

  // Characters
  getCharacters(params?: CharacterListParams): Promise<Character[]>;
  getCharacter(id: string): Promise<Character>;
  createCharacter(payload: CharacterCreatePayload): Promise<Character>;
  updateCharacter(id: string, payload: CharacterUpdatePayload): Promise<Character>;
  deleteCharacter(id: string): Promise<{ success: boolean; deletedId: string }>;
  toggleLike(id: string): Promise<CharacterLikeResponse>;
  parseWiki(url: string): Promise<WikiParseResponse>;
  generateCharacterAI(concept: string): Promise<AIGenerateCharacterResponse>;
  generateCharacterImage(payload: GenerateCharacterImagePayload): Promise<GenerateCharacterImageResponse>;
  generateCharacterExpressions(payload: GenerateCharacterImagePayload): Promise<GenerateCharacterExpressionsResponse>;

  // Personas
  getPersonas(): Promise<UserPersona[]>;
  createPersona(payload: PersonaCreatePayload): Promise<UserPersona>;
  updatePersona(id: string, payload: PersonaUpdatePayload): Promise<UserPersona>;
  setDefaultPersona(id: string): Promise<UserPersona>;
  deletePersona(id: string): Promise<{ success: boolean; deletedId: string }>;

  // Chat Sessions & Streaming
  getChatSessions(characterId?: string): Promise<ChatSessionSummary[]>;
  createChatSession(payload: CreateChatSessionPayload): Promise<ChatSession>;
  getChatSession(sessionId: string, options?: { signal?: AbortSignal }): Promise<ChatSession>;
  getStoryLedger(sessionId: string, options?: { signal?: AbortSignal }): Promise<StoryLedger>;
  getStoryCheckpoints(sessionId: string, options?: { signal?: AbortSignal }): Promise<StoryCheckpoints>;
  deleteChatSession(sessionId: string): Promise<{ success: boolean; deletedId: string }>;
  updateSessionRelationship(
    sessionId: string,
    payload: UpdateRelationshipPayload
  ): Promise<{
    success: boolean;
    sessionId?: string;
    relationship: RelationshipMetrics;
    narrativeState?: ChatSession['narrativeState'];
    revision?: number;
    updatedAt?: string;
    session?: ChatSession;
  }>;
  updateStoryConfig(
    sessionId: string,
    payload: Partial<Pick<StorySessionConfig, 'writingStyle' | 'outputLength' | 'thinkingDepth' | 'directorEffort' | 'userNote'>>
  ): Promise<{
    success: boolean;
    sessionId: string;
    storyConfig: StorySessionConfig;
    updatedAt: string;
  }>;
  sendChatMessage(payload: SendChatMessagePayload): Promise<SendChatMessageResponse>;
  sendChatMessageStream(
    payload: SendChatMessagePayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: ChatStreamDoneChunk) => Promise<void> | void,
    extraCallbacks?: Omit<StoryTurnStreamCallbacks, 'onToken' | 'onDone'>
  ): Promise<void>;

  // Story Mode
  getStories(params?: StoryListParams): Promise<{ stories: StorySummaryWithLike[] }>;
  getStory(id: string): Promise<{ story: StoryWithLike }>;
  createStory(payload: Partial<Story>): Promise<{ story: StoryWithLike }>;
  updateStory(id: string, payload: Partial<Story>): Promise<{ story: StoryWithLike }>;
  deleteStory(id: string): Promise<{ deleted: boolean; id: string }>;
  toggleStoryLike(id: string): Promise<{ liked: boolean; likes: number }>;
  discoverWikiUniverse(urlOrPayload: string | { url: string }): Promise<WikiDiscoverResponse>;
  compileWikiUniverseStream(
    payload: Record<string, any>,
    onProgress: (progress: WikiCompileProgressEvent) => Promise<void> | void,
    onDone?: (doneChunk: WikiCompileDoneEvent) => Promise<void> | void,
    options?: {
      onError?: (error: Error) => void;
      onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
      abortController?: AbortController;
    }
  ): Promise<void>;
  applyWikiCanonOverrides(payload: {
    draft: Partial<Story>;
    canonOverrides: CanonOverride[];
  }): Promise<{ draft: Story; summary: string }>;
  assistOriginalStory(
    stepOrPayload: StoryAssistPayload | StoryAssistPayload['step'],
    context?: Record<string, any>
  ): Promise<{ suggestion: Record<string, any> }>;
  createStorySession(
    storyId: string,
    payload?: CreateStorySessionPayload
  ): Promise<{ session: ChatSession; story: StoryWithLike }>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    callbacks?: StoryTurnStreamCallbacks<StoryTurnDoneEvent>
  ): Promise<void>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: StoryTurnDoneEvent) => Promise<void> | void
  ): Promise<void>;
  getStoryMemories(sessionId: string): Promise<{
    memories: StoryMemoryItem[];
    count: number;
    storySummary: string;
  }>;
  updateChatMessage(
    sessionId: string,
    messageId: string,
    payload: UpdateMessagePayload
  ): Promise<UpdateMessageResponse>;
  rewindChatSession(sessionId: string, messageId: string): Promise<ChatSession>;

  // Memories
  getMemories(characterId: string, sessionId?: string): Promise<MemoriesResponse>;
  addMemory(characterId: string, content: string): Promise<CharacterMemory>;
  deleteMemory(id: string): Promise<{ success: boolean; deletedId: string }>;

  // Admin
  getAdminOverview(): Promise<AdminOverviewResponse>;
  updateUserRole(userId: string, role: 'admin' | 'user'): Promise<{ success: boolean; user: User; message: string }>;
  deleteAdminUser(userId: string): Promise<{ success: boolean; deletedId: string; message: string }>;
  deleteAdminCharacter(characterId: string): Promise<{ success: boolean; deletedId: string; message: string }>;
  getAdminRateLimits(): Promise<AdminOverviewResponse['rateLimiters']>;
  getColabGlmStatus(options?: { force?: boolean; silent?: boolean }): Promise<GlmEndpointStatus>;
  updateColabGlmEndpoint(payload: UpdateGlmEndpointPayload): Promise<GlmEndpointStatus & { success?: boolean }>;
  clearColabGlmEndpoint(): Promise<GlmEndpointStatus & { success?: boolean }>;

  // System Health
  getHealth(): Promise<HealthResponse>;
  getPing(): Promise<SystemPingResponse>;

  // Voice & TTS
  searchVoiceModels(params?: { search?: string; language?: string; page?: number; pageSize?: number }): Promise<{
    success: boolean;
    total: number;
    items: Array<{
      id: string;
      title: string;
      description: string;
      author: string;
      coverImage: string | null;
      tags: string[];
      languages?: string[];
      taskCount?: number;
      likeCount?: number;
      sampleAudio: string | null;
    }>;
    unconfigured?: boolean;
  }>;
  createCustomVoice(payload: { title: string; description?: string; audioDataUrl: string }): Promise<{
    success: boolean;
    voice: { id: string; title: string };
  }>;
  updateSessionVoice(sessionId: string, payload: { voiceIdOverride?: string; voiceNameOverride?: string }): Promise<{
    success: boolean;
    sessionId?: string;
    voiceIdOverride: string;
    voiceNameOverride: string;
    voice_id_override?: string;
    voice_name_override?: string;
    updatedAt?: string;
    session?: ChatSession;
  }>;
  synthesizeMessageVoice(payload: { sessionId: string; messageId: string; variantIndex?: number }): Promise<Blob>;
}

export const api: FrontendApiClient = new UniverseClient({
  baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL || '',
  getToken: getAuthToken,
  getAuthTokenVersion,
  bindChatRequestIds: true,
  setToken: (token) => (token ? setAuthToken(token) : removeAuthToken()),
  removeToken: removeAuthToken,
}) as FrontendApiClient;
