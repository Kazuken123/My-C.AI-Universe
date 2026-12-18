export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatar: string;
  role: 'user' | 'admin';
  authProvider: string;
  sessionCount: number;
  characterCount: number;
  storyCount: number;
  personaCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCharacter {
  id: string;
  name: string;
  avatar: string;
  tagline: string;
  creator: string;
  ownerUserId: string | null;
  categories: string[];
  voiceModel: string;
  interactions: number;
  likes: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminStory {
  id: string;
  title: string;
  tagline: string;
  originType: 'wiki' | 'original';
  visibility: 'public' | 'draft';
  creator: string;
  ownerUserId: string | null;
  interactions: number;
  likes: number;
  castCount: number;
  lorebookCount: number;
  sessionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminMemory {
  id: string;
  characterName: string;
  sessionId: string | null;
  content: string;
  source: string;
  createdAt: string;
  canPromoteToSession: boolean;
}

export interface AdminSession {
  id: string;
  title: string;
  mode: 'character' | 'story';
  provider: string;
  username: string | null;
  characterId: string | null;
  storyId: string | null;
  characterName: string | null;
  storyTitle: string | null;
  messageCount: number;
  relationshipStage: string;
  relationshipMood: string;
  updatedAt: string;
  createdAt: string;
}

interface ActivityWindow {
  newUsers: number;
  activeSessions: number;
  newMessages: number;
  newCharacters: number;
  newStories: number;
}

export interface AdminActivity {
  last24h: ActivityWindow;
  last7d: ActivityWindow;
  sessionsByMode: Record<string, number>;
  sessionsByProvider: Record<string, number>;
  characterMemoriesByVisibility: { global: number; session: number; quarantined: number };
  storyMemories: number;
  media: { count: number; totalBytes: number };
  passwordResets: { total: number; active: number; usedOrExpired: number };
  responseLab: {
    count: number;
    trialsByStatus: { ready: number; generating: number; interrupted: number };
    staleGenerating: number;
    reviewedBatches: number;
  };
  topCharacters: Array<{ id: string; name: string; sessionCount: number; messageCount: number }>;
  topStories: Array<{ id: string; title: string; sessionCount: number; messageCount: number }>;
}

export type AdminProvider = 'gemini' | 'cloud_oss' | 'colab_glm' | 'modal_gemma' | 'ollama';

interface ProviderStats {
  totalCalls: number;
  successes: number;
  failures: number;
  fallbackTriggers: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
  lastError: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
}

export interface AdminProbe {
  ok: boolean | null;
  latencyMs: number | null;
  error: string | null;
}

export interface AdminProbes {
  checkedAt: string;
  database: AdminProbe & { engineName: string };
  colab_glm: AdminProbe;
  memory: AdminProbe;
  ollama: AdminProbe;
}

export interface LogStats {
  totalLogs: number;
  errorCount: number;
  warnCount: number;
  http4xx: number;
  http5xx: number;
  startedAt: string;
}

export interface AdminLog {
  id: number | string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  meta: Record<string, unknown>;
}

export interface AdminOperations {
  capturedAt: string;
  runtime: { uptimeSeconds: number; nodeVersion: string; platform: string; rss: number; heapUsed: number; heapTotal: number };
  database: AdminProbes['database'];
  activity: AdminActivity;
  tableCounts: Record<string, number>;
  migrations: Array<{ name: string; applied_at: string }>;
  recentSessions: AdminSession[];
  runtimeSettings: Array<{ key: string; updated_at: string; preview: string }>;
  providers: Record<AdminProvider, { configured: boolean; host: string; model: string }> & {
    cloud_oss: { preset: string; jsonModel: string };
    gemini: { fallbackModel: string };
    colab_glm: { webhookConfigured: boolean };
  };
  stageRoutes: Array<{ stage: string; provider: string; model: string; timeout: number | null; overridden: boolean; configured: boolean }>;
  integrations: {
    r2: { configured: boolean; bucket: string; publicUrl: string };
    memory: { configured: boolean; url: string };
    fishAudio: { configured: boolean; model: string };
    google: { configured: boolean };
    facebook: { configured: boolean };
    email: { configured: boolean };
    arize: { enabled: boolean; projectName: string; endpoint: string };
  };
  readiness: Array<{ id: number; rule: string; status: 'pass' | 'fail' | 'info'; severity: string; detail: string }>;
  aiTelemetry: Record<AdminProvider, ProviderStats>;
  backgroundTasks: {
    activeCount: number;
    completedCount: number;
    failedCount: number;
    recentTasks: Array<{ description: string; status: 'active' | 'completed' | 'failed'; startedAt: string; finishedAt: string | null }>;
  };
  logStats: LogStats;
}

interface AdminChange {
  success: boolean;
  affected: number;
}

export interface AdminOperationsClient {
  getAdminOperations(): Promise<AdminOperations>;
  probeAdminServices(): Promise<AdminProbes>;
  getAdminLogs(filters?: { level?: AdminLog['level'] | 'all'; search?: string; limit?: number }): Promise<{ logs: AdminLog[]; stats: LogStats }>;
  clearAdminLogs(): Promise<{ success: boolean }>;
  getAdminStories(): Promise<AdminStory[]>;
  updateStoryVisibility(id: string, visibility: AdminStory['visibility']): Promise<AdminChange>;
  deleteAdminStory(id: string): Promise<AdminChange>;
  getQuarantinedMemories(): Promise<AdminMemory[]>;
  updateMemoryVisibility(id: string, visibility: 'session' | 'global'): Promise<AdminChange>;
  deleteAdminMemory(id: string): Promise<AdminChange>;
  deleteRuntimeSetting(key: string): Promise<AdminChange>;
  purgeExpiredPasswordResets(): Promise<{ success: boolean; deleted: number }>;
  expireStaleResponseLabTrials(): Promise<AdminChange>;
  getAdminUsers(): Promise<AdminUser[]>;
  getAdminCharacters(): Promise<AdminCharacter[]>;
  unblockClient(key: string, limiter?: string): Promise<{ success: boolean; key: string; removed: boolean; message: string }>;
}
