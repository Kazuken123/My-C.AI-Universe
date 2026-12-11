/**
 * Standard API error detail returned by Express BaseController
 */
export interface ApiErrorDetail {
  message: string;
  code?: number;
  field?: string;
}

/**
 * Standard API error response body
 */
export interface ApiErrorResponse {
  error: ApiErrorDetail;
}

/**
 * Strongly typed error thrown by ApiClient (re-exported from shared UniverseClient)
 */
export { ApiError } from '../../shared/client/universe-client.js';

/**
 * Health check response from GET /api/health
 */
export interface HealthResponse {
  status: string;
  database: string;
  stats?: {
    users?: number;
    characters?: number;
    chat_sessions?: number;
  };
  aiProvider?: string;
  uptime?: number;
}

/**
 * Telemetry ping response from GET /api/system/ping
 */
export interface SystemPingResponse {
  status: string;
  version: string;
  uptime: number;
  timestamp: string;
}

/**
 * Admin telemetry overview from GET /api/admin/overview
 */
export interface ThrottledClientEntry {
  key: string;
  count: number;
  maxRequests: number;
  retryAfterSeconds: number;
}

export interface AdminOverviewResponse {
  telemetry: {
    uptimeSeconds: number;
    nodeVersion: string;
    platform: string;
    databaseEngine: string;
    aiProvider: string;
    aiModel: string;
    memory: {
      rss: string;
      heapUsed: string;
      heapTotal: string;
    };
  };
  counts: {
    totalUsers: number;
    admins: number;
    standardUsers: number;
    characters: number;
    chatSessions: number;
    chatMessages: number;
    personas: number;
    memories: number;
  };
  securityChecklist: Array<{
    id: number;
    rule: string;
    status: 'pass' | 'fail' | 'info';
    severity: 'critical' | 'high' | 'medium' | 'low';
    detail: string;
  }>;
  rateLimiters: {
    global: { activeKeysCount: number; throttledCount: number; throttled: ThrottledClientEntry[] };
    auth: { activeKeysCount: number; throttledCount: number; throttled: ThrottledClientEntry[] };
    sensitiveAi: { activeKeysCount: number; throttledCount: number; throttled: ThrottledClientEntry[] };
  };
}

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
