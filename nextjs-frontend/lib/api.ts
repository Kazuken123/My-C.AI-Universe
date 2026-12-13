import { UniverseClient } from '../../shared/client/universe-client.js';
import { getAuthToken, setAuthToken, removeAuthToken } from './auth';
import { ApiError, HealthResponse, SystemPingResponse, AdminOverviewResponse, GlmEndpointStatus, UpdateGlmEndpointPayload } from '@/types/api';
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
  StoryListParams,
  StoryMemoryItem,
  StorySummaryWithLike,
  StoryTurnDoneEvent,
  StoryTurnStreamCallbacks,
  StoryTurnStreamPayload,
  StoryWithLike,
  WikiCompileDoneEvent,
  WikiCompileProgressEvent,
  WikiDiscoverResponse,
} from '@/types/story';

export interface RequestOptions extends RequestInit {
  silent?: boolean;
  token?: string | null;
}

export class ApiClient {
  private client: UniverseClient;
  private baseUrl: string;

  constructor(baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || '') {
    this.baseUrl = baseUrl;
    this.client = new UniverseClient({
      baseUrl,
      getToken: getAuthToken,
      setToken: (token) => (token ? setAuthToken(token) : removeAuthToken()),
      removeToken: removeAuthToken,
    });
  }

  request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    return this.client.request<T>(endpoint, options);
  }

  // Authentication & Profile
  register(payload: RegisterPayload): Promise<AuthResponse> {
    return this.client.register(payload);
  }

  login(payload: LoginCredentials): Promise<AuthResponse> {
    return this.client.login(payload);
  }

  socialAuth(payload: SocialAuthPayload): Promise<AuthResponse> {
    return this.client.socialAuth(payload);
  }

  getAuthConfig(): Promise<AuthConfigResponse> {
    return this.client.getAuthConfig();
  }

  getMe(token?: string): Promise<AuthMeResponse> {
    return this.client.getMe(token);
  }

  updateProfile(payload: UpdateProfilePayload): Promise<{ user: User; message: string }> {
    return this.client.updateProfile(payload);
  }

  uploadAvatar(base64Image: string): Promise<UploadAvatarResponse> {
    return this.client.uploadAvatar(base64Image);
  }

  forgotPassword(payload: ForgotPasswordPayload): Promise<ForgotPasswordResponse> {
    return this.client.forgotPassword(payload);
  }

  verifyResetCode(payload: VerifyResetCodePayload): Promise<VerifyResetCodeResponse> {
    return this.client.verifyResetCode(payload);
  }

  resetPassword(payload: ResetPasswordPayload): Promise<ResetPasswordResponse> {
    return this.client.resetPassword(payload);
  }

  logout(): Promise<LogoutResponse> {
    return this.client.logout();
  }

  // Characters
  getCharacters(params: CharacterListParams = {}): Promise<Character[]> {
    return this.client.getCharacters(params);
  }

  getCharacter(id: string): Promise<Character> {
    return this.client.getCharacter(id);
  }

  createCharacter(payload: CharacterCreatePayload): Promise<Character> {
    return this.client.createCharacter(payload);
  }

  updateCharacter(id: string, payload: CharacterUpdatePayload): Promise<Character> {
    return this.client.updateCharacter(id, payload);
  }

  deleteCharacter(id: string): Promise<{ success: boolean; deletedId: string }> {
    return this.client.deleteCharacter(id);
  }

  toggleLike(id: string): Promise<CharacterLikeResponse> {
    return this.client.toggleLike(id);
  }

  parseWiki(url: string): Promise<WikiParseResponse> {
    return this.client.parseWiki(url);
  }

  generateCharacterAI(concept: string): Promise<AIGenerateCharacterResponse> {
    return this.client.generateCharacterAI(concept);
  }

  generateCharacterImage(payload: GenerateCharacterImagePayload): Promise<GenerateCharacterImageResponse> {
    return this.client.generateCharacterImage(payload);
  }

  generateCharacterExpressions(payload: GenerateCharacterImagePayload): Promise<GenerateCharacterExpressionsResponse> {
    return this.client.generateCharacterExpressions(payload);
  }

  // Personas
  getPersonas(): Promise<UserPersona[]> {
    return this.client.getPersonas();
  }

  createPersona(payload: PersonaCreatePayload): Promise<UserPersona> {
    return this.client.createPersona(payload);
  }

  updatePersona(id: string, payload: PersonaUpdatePayload): Promise<UserPersona> {
    return this.client.updatePersona(id, payload);
  }

  setDefaultPersona(id: string): Promise<UserPersona> {
    return this.client.setDefaultPersona(id);
  }

  deletePersona(id: string): Promise<{ success: boolean; deletedId: string }> {
    return this.client.deletePersona(id);
  }

  // Chat Sessions & Streaming
  getChatSessions(characterId?: string): Promise<ChatSessionSummary[]> {
    return this.client.getChatSessions(characterId);
  }

  createChatSession(payload: CreateChatSessionPayload): Promise<ChatSession> {
    return this.client.createChatSession(payload);
  }

  getChatSession(sessionId: string): Promise<ChatSession> {
    return this.client.getChatSession(sessionId);
  }

  deleteChatSession(sessionId: string): Promise<{ success: boolean; deletedId: string }> {
    return this.client.deleteChatSession(sessionId);
  }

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
  }> {
    return this.client.updateSessionRelationship(sessionId, payload);
  }

  sendChatMessage(payload: SendChatMessagePayload): Promise<SendChatMessageResponse> {
    return this.client.sendChatMessage(payload);
  }

  sendChatMessageStream(
    payload: SendChatMessagePayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: ChatStreamDoneChunk) => Promise<void> | void,
    extraCallbacks?: Omit<StoryTurnStreamCallbacks, 'onToken' | 'onDone'>
  ): Promise<void> {
    return this.client.sendChatMessageStream(payload, onToken, onDone, extraCallbacks);
  }

  // Story Mode
  getStories(params: StoryListParams = {}): Promise<{ stories: StorySummaryWithLike[] }> {
    return this.client.getStories(params) as Promise<{ stories: StorySummaryWithLike[] }>;
  }

  getStory(id: string): Promise<{ story: StoryWithLike }> {
    return this.client.getStory(id) as Promise<{ story: StoryWithLike }>;
  }

  createStory(payload: Partial<Story>): Promise<{ story: StoryWithLike }> {
    return this.client.createStory(payload) as Promise<{ story: StoryWithLike }>;
  }

  updateStory(id: string, payload: Partial<Story>): Promise<{ story: StoryWithLike }> {
    return this.client.updateStory(id, payload) as Promise<{ story: StoryWithLike }>;
  }

  deleteStory(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.client.deleteStory(id);
  }

  toggleStoryLike(id: string): Promise<{ liked: boolean; likes: number }> {
    return this.client.toggleStoryLike(id);
  }

  discoverWikiUniverse(urlOrPayload: string | { url: string }): Promise<WikiDiscoverResponse> {
    return this.client.discoverWikiUniverse(urlOrPayload);
  }

  compileWikiUniverseStream(
    payload: Record<string, any>,
    onProgress: (progress: WikiCompileProgressEvent) => Promise<void> | void,
    onDone?: (doneChunk: WikiCompileDoneEvent) => Promise<void> | void,
    options?: {
      onError?: (error: Error) => void;
      onEvent?: (event: Record<string, unknown>) => Promise<void> | void;
      abortController?: AbortController;
    }
  ): Promise<void> {
    return this.client.compileWikiUniverseStream(payload, onProgress, onDone, options);
  }

  applyWikiCanonOverrides(payload: {
    draft: Partial<Story>;
    canonOverrides: CanonOverride[];
  }): Promise<{ draft: Story; summary: string }> {
    return this.client.applyWikiCanonOverrides(payload);
  }

  assistOriginalStory(
    stepOrPayload: StoryAssistPayload | StoryAssistPayload['step'],
    context?: Record<string, any>
  ): Promise<{ suggestion: Record<string, any> }> {
    if (typeof stepOrPayload === 'string') {
      return this.client.assistOriginalStory(stepOrPayload, context);
    }
    return this.client.assistOriginalStory(stepOrPayload);
  }

  createStorySession(
    storyId: string,
    payload: CreateStorySessionPayload = {}
  ): Promise<{ session: ChatSession; story: StoryWithLike }> {
    return this.client.createStorySession(storyId, payload) as Promise<{
      session: ChatSession;
      story: StoryWithLike;
    }>;
  }

  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    callbacks?: StoryTurnStreamCallbacks<StoryTurnDoneEvent>
  ): Promise<void>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: StoryTurnDoneEvent) => Promise<void> | void
  ): Promise<void>;
  sendStoryTurnStream(
    payload: StoryTurnStreamPayload,
    callbacksOrOnToken: StoryTurnStreamCallbacks<StoryTurnDoneEvent> | ((token: string) => void) = {},
    onDone?: (doneChunk: StoryTurnDoneEvent) => Promise<void> | void
  ): Promise<void> {
    if (typeof callbacksOrOnToken === 'function') {
      return this.client.sendStoryTurnStream(payload, callbacksOrOnToken, onDone);
    }
    return this.client.sendStoryTurnStream(payload, callbacksOrOnToken);
  }

  getStoryMemories(sessionId: string): Promise<{
    memories: StoryMemoryItem[];
    count: number;
    storySummary: string;
  }> {
    return this.request(`/api/memories?sessionId=${encodeURIComponent(sessionId)}`);
  }

  updateChatMessage(
    sessionId: string,
    messageId: string,
    payload: UpdateMessagePayload
  ): Promise<UpdateMessageResponse> {
    return this.client.updateChatMessage(sessionId, messageId, payload);
  }

  rewindChatSession(sessionId: string, messageId: string): Promise<ChatSession> {
    return this.client.rewindChatSession(sessionId, messageId);
  }

  // Memories
  getMemories(characterId: string, sessionId?: string): Promise<MemoriesResponse> {
    return this.client.getMemories(characterId, sessionId);
  }

  addMemory(characterId: string, content: string): Promise<CharacterMemory> {
    return this.client.addMemory(characterId, content);
  }

  deleteMemory(id: string): Promise<{ success: boolean; deletedId: string }> {
    return this.client.deleteMemory(id);
  }

  // Admin
  getAdminOverview(): Promise<AdminOverviewResponse> {
    return this.client.getAdminOverview();
  }

  getAdminUsers(): Promise<User[]> {
    return this.client.getAdminUsers();
  }

  updateUserRole(userId: string, role: 'admin' | 'user'): Promise<{ success: boolean; user: User; message: string }> {
    return this.client.updateUserRole(userId, role);
  }

  deleteAdminUser(userId: string): Promise<{ success: boolean; deletedId: string; message: string }> {
    return this.client.deleteAdminUser(userId);
  }

  getAdminCharacters(): Promise<Character[]> {
    return this.client.getAdminCharacters();
  }

  deleteAdminCharacter(characterId: string): Promise<{ success: boolean; deletedId: string; message: string }> {
    return this.client.deleteAdminCharacter(characterId);
  }

  getAdminRateLimits(): Promise<AdminOverviewResponse['rateLimiters']> {
    return this.client.getAdminRateLimits();
  }

  unblockClient(key: string, limiter = 'all'): Promise<{ success: boolean; key: string; message: string }> {
    return this.client.unblockClient(key, limiter);
  }

  getColabGlmStatus(options: { force?: boolean; silent?: boolean } = {}): Promise<GlmEndpointStatus> {
    return this.client.getColabGlmStatus(options);
  }

  updateColabGlmEndpoint(payload: UpdateGlmEndpointPayload): Promise<GlmEndpointStatus & { success?: boolean }> {
    return this.client.updateColabGlmEndpoint(payload);
  }

  clearColabGlmEndpoint(): Promise<GlmEndpointStatus & { success?: boolean }> {
    return this.client.clearColabGlmEndpoint();
  }

  // System Health
  getHealth(): Promise<HealthResponse> {
    return this.client.getHealth();
  }

  getPing(): Promise<SystemPingResponse> {
    return this.client.getPing();
  }

  // Voice & TTS
  searchVoiceModels(params: { search?: string; language?: string; page?: number; pageSize?: number } = {}): Promise<{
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
  }> {
    return this.client.searchVoiceModels(params);
  }

  createCustomVoice(payload: { title: string; description?: string; audioDataUrl: string }): Promise<{
    success: boolean;
    voice: { id: string; title: string };
  }> {
    return this.client.createCustomVoice(payload);
  }

  updateSessionVoice(sessionId: string, payload: { voiceIdOverride?: string; voiceNameOverride?: string }): Promise<{
    success: boolean;
    sessionId?: string;
    voiceIdOverride: string;
    voiceNameOverride: string;
    voice_id_override?: string;
    voice_name_override?: string;
    updatedAt?: string;
  }> {
    return this.client.updateSessionVoice(sessionId, payload);
  }

  async synthesizeMessageVoice(payload: { sessionId: string; messageId: string; variantIndex?: number }): Promise<Blob> {
    try {
      return await this.client.synthesizeMessageVoice(payload);
    } catch (err: unknown) {
      if (err instanceof ApiError) throw err;
      throw ApiError.fromResponse(err, 500, 'Voice synthesis failed');
    }
  }
}

export const api = new ApiClient();
