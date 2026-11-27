export class ApiError extends Error {
  status: number;
  code?: number;
  field?: string;
  data?: unknown;

  constructor(message: string, status?: number, code?: number, field?: string, data?: unknown);
  static fromResponse(data: unknown, status?: number, fallbackMessage?: string): ApiError;
}

export interface UniverseClientOptions {
  baseUrl?: string;
  getToken?: () => string | null;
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

export class UniverseClient {
  baseUrl: string;

  constructor(options?: UniverseClientOptions | string);
  getToken(): string | null;
  setToken(token: string | null | undefined): void;
  syncAuthCookie(token: string | null | undefined): void;
  request<T = unknown>(url: string, options?: UniverseRequestOptions): Promise<T>;

  register(payload: unknown): Promise<any>;
  login(payload: unknown): Promise<any>;
  socialAuth(payload: unknown): Promise<any>;
  socialLogin(payload: unknown): Promise<any>;
  forgotPassword(payloadOrEmail: unknown): Promise<any>;
  verifyResetCode(payload: unknown): Promise<any>;
  resetPassword(payload: unknown): Promise<any>;
  getMe(token?: string): Promise<any>;
  updateProfile(payload: unknown): Promise<any>;
  uploadAvatar(imageData: string): Promise<any>;
  getCurrentUser(): Promise<any>;
  logout(): Promise<any>;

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

  getChatSessions(characterId?: string | null): Promise<any>;
  createChatSession(payload: unknown): Promise<any>;
  getChatSession(sessionId: string): Promise<any>;
  deleteChatSession(sessionId: string): Promise<any>;
  updateSessionRelationship(sessionId: string, payload: unknown): Promise<any>;
  updateSessionVoice(sessionId: string, payload: unknown): Promise<any>;

  searchVoiceModels(params?: Record<string, any>): Promise<any>;
  createCustomVoice(payload: unknown): Promise<any>;
  synthesizeMessageVoice(payload: unknown): Promise<Blob>;

  sendChatMessage(payload: unknown): Promise<any>;
  sendChatMessageStream(
    payload: unknown,
    onToken: (token: string) => void,
    onDone?: (doneChunk: any) => Promise<void> | void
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
  getAdminUsers(): Promise<any>;
  updateUserRole(userId: string, role: string): Promise<any>;
  deleteAdminUser(userId: string): Promise<any>;
  getAdminCharacters(): Promise<any>;
  deleteAdminCharacter(characterId: string): Promise<any>;
  getAdminRateLimits(options?: UniverseRequestOptions): Promise<any>;
  unblockClient(key: string, limiter?: string): Promise<any>;
}
