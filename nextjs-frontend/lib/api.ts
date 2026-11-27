import { UniverseClient } from '../../frontend/js/shared/universe-client.js';
import { getAuthToken, setAuthToken, removeAuthToken } from './auth';
import { ApiError, HealthResponse, SystemPingResponse, AdminOverviewResponse } from '@/types/api';
import type {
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

export interface RequestOptions extends RequestInit {
  silent?: boolean;
  token?: string | null;
}

export class ApiClient {
  private client: UniverseClient;
  private baseUrl: string;

  constructor(baseUrl = '') {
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
  ): Promise<{ success: boolean; relationship: RelationshipMetrics; session: ChatSession }> {
    return this.client.updateSessionRelationship(sessionId, payload);
  }

  sendChatMessage(payload: SendChatMessagePayload): Promise<SendChatMessageResponse> {
    return this.client.sendChatMessage(payload);
  }

  sendChatMessageStream(
    payload: SendChatMessagePayload,
    onToken: (token: string) => void,
    onDone?: (doneChunk: ChatStreamDoneChunk) => Promise<void> | void
  ): Promise<void> {
    return this.client.sendChatMessageStream(payload, onToken, onDone);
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
    voiceIdOverride: string;
    voiceNameOverride: string;
    session: ChatSession;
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
