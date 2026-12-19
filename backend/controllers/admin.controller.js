import { BaseController } from './BaseController.js';
import {
  userRepository,
  characterRepository,
  chatSessionRepository,
  personaRepository,
  memoryRepository
} from '../repositories/index.js';
import { DatabaseConnection } from '../db/database.js';
import { adminOpsService, probeIntegrations, databaseEngine } from '../services/admin-ops.service.js';
import { clearRecentLogs, getRecentLogs, getLogStats, sanitizeText } from '../core/logger.js';
import {
  globalRateLimiter,
  authRateLimiter,
  sensitiveEndpointLimiter
} from '../middlewares/security.js';
import { ValidationError, NotFoundError, ForbiddenError } from '../core/errors.js';
import { config } from '../config/index.js';
import { colabGlmService } from '../services/colab-glm.service.js';

// Preserve the seven legacy slots, with outcomes supplied by the runtime checks.
const SECURITY_CHECKLIST = Object.freeze([1, 2, 3, 4, 5, 6, 7]);

function resourceId(req) {
  const id = req.params?.id;
  if (typeof id !== 'string' || !id.trim() || id.length > 128) {
    throw new ValidationError('A valid ID is required', 'id');
  }
  return id;
}

/**
 * AdminController Class (extends BaseController)
 * Provides comprehensive Administrative Operations, Threat Monitoring, User RBAC, and Content Moderation.
 */
export class AdminController extends BaseController {
  constructor() {
    super();
    this.userRepo = userRepository;
    this.charRepo = characterRepository;
    this.sessionRepo = chatSessionRepository;
    this.personaRepo = personaRepository;
    this.memoryRepo = memoryRepository;

    this.getOverview = this.getOverview.bind(this);
    this.getUsers = this.getUsers.bind(this);
    this.updateUserRole = this.updateUserRole.bind(this);
    this.deleteUser = this.deleteUser.bind(this);
    this.getCharacters = this.getCharacters.bind(this);
    this.deleteCharacter = this.deleteCharacter.bind(this);
    this.getRateLimitStatus = this.getRateLimitStatus.bind(this);
    this.unblockClient = this.unblockClient.bind(this);
    this.registerColabGlmWebhook = this.registerColabGlmWebhook.bind(this);
    this.unregisterColabGlmWebhook = this.unregisterColabGlmWebhook.bind(this);
    this.getGlmEndpoint = this.getGlmEndpoint.bind(this);
    this.updateGlmEndpoint = this.updateGlmEndpoint.bind(this);
    this.deleteGlmEndpoint = this.deleteGlmEndpoint.bind(this);
  }

  // Enforce the actor on all mounted endpoints, including legacy read handlers.
  requireActor = (req, res, next) => {
    try {
      this.#assertAdminActor(req);
    } catch (error) {
      return this.handleError(res, error);
    }
    return next();
  };

  #operation(action) {
    return async (req, res) => {
      try {
        this.#assertAdminActor(req);
        return this.sendJson(res, await action(req));
      } catch (error) {
        return this.handleError(res, error, 'Admin operation failed');
      }
    };
  }

  getOperations = this.#operation(() => adminOpsService.getOperations());
  probeServices = this.#operation(probeIntegrations);
  getLogs = this.#operation(({ query = {} }) => {
    const { level = 'all', search = '', limit = '100' } = query;
    if (typeof limit !== 'string' || !['all', 'error', 'warn', 'info'].includes(level) || typeof search !== 'string' ||
        search.length > 200 || !/^\d{1,3}$/.test(limit) || Number(limit) < 1) {
      throw new ValidationError('Invalid log filter');
    }
    return { logs: getRecentLogs({ level, search, limit: Math.min(250, Number(limit)) }), stats: getLogStats() };
  });
  clearLogs = this.#operation(() => {
    clearRecentLogs();
    return { success: true };
  });
  getStories = this.#operation(() => adminOpsService.getStories());
  updateStoryVisibility = this.#operation(req => adminOpsService.updateStoryVisibility(resourceId(req), req.body?.visibility));
  deleteStory = this.#operation(req => adminOpsService.deleteStory(resourceId(req)));
  getQuarantinedMemories = this.#operation(() => adminOpsService.getQuarantinedMemories());
  updateMemoryVisibility = this.#operation(req => adminOpsService.updateMemoryVisibility(resourceId(req), req.body?.visibility));
  deleteMemory = this.#operation(req => adminOpsService.deleteMemory(resourceId(req)));
  deleteRuntimeSetting = this.#operation(req => adminOpsService.deleteRuntimeSetting(req.params.key));
  purgeResets = this.#operation(() => adminOpsService.purgeExpiredPasswordResets());
  expireTrials = this.#operation(() => adminOpsService.expireStaleResponseLabTrials());

  #formatMemoryUsage() {
    const memUsage = process.memoryUsage();
    const toMB = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`;
    return {
      rss: toMB(memUsage.rss),
      heapUsed: toMB(memUsage.heapUsed),
      heapTotal: toMB(memUsage.heapTotal)
    };
  }

  #collectRateLimiterStats() {
    return {
      global: globalRateLimiter.getStats(),
      auth: authRateLimiter.getStats(),
      sensitiveAi: sensitiveEndpointLimiter.getStats()
    };
  }

  /**
   * System Telemetry, Security Audit, and Resource Counts Overview
   */
  async getOverview(_req, res) {
    try {
      const [
        totalUsers,
        adminCount,
        charactersCount,
        sessionsCount,
        memoriesCount,
        personasCount,
        messagesCount,
        extras
      ] = await Promise.all([
        typeof this.userRepo?.count === 'function' ? this.userRepo.count() : 0,
        typeof this.userRepo?.countAdmins === 'function' ? this.userRepo.countAdmins() : 0,
        typeof this.charRepo?.count === 'function' ? this.charRepo.count() : 0,
        typeof this.sessionRepo?.count === 'function' ? this.sessionRepo.count() : 0,
        typeof this.memoryRepo?.count === 'function' ? this.memoryRepo.count() : 0,
        typeof this.personaRepo?.count === 'function' ? this.personaRepo.count() : 0,
        typeof this.sessionRepo?.countMessages === 'function'
          ? this.sessionRepo.countMessages()
          : 0,
        this.userRepo === userRepository && this.sessionRepo === chatSessionRepository
          ? adminOpsService.getOverviewExtras()
          : null
      ]);

      return this.sendJson(res, {
        telemetry: {
          uptimeSeconds: Math.floor(process.uptime()),
          nodeVersion: process.version,
          platform: process.platform,
          databaseEngine: databaseEngine(DatabaseConnection.getInstance()),
          aiProvider: sanitizeText(config.AI_PROVIDER),
          aiModel: sanitizeText(config.GEMINI_MODEL),
          memory: this.#formatMemoryUsage()
        },
        counts: {
          totalUsers,
          admins: adminCount,
          standardUsers: Math.max(0, totalUsers - adminCount),
          characters: charactersCount,
          chatSessions: sessionsCount,
          chatMessages: messagesCount,
          personas: personasCount,
          memories: memoriesCount
        },
        ...extras,
        securityChecklist: (extras?.health.readiness || []).filter(check => SECURITY_CHECKLIST.includes(check.id)),
        rateLimiters: this.#collectRateLimiterStats()
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to retrieve admin system overview');
    }
  }

  /**
   * List all registered users with session counts
   */
  async getUsers(_req, res) {
    try {
      // Use the joined query for the application stores, preserving injected repositories.
      if (this.userRepo === userRepository && this.sessionRepo === chatSessionRepository) {
        return this.sendJson(res, await adminOpsService.getUsers());
      }
      const [users, sessionCounts] = await Promise.all([
        this.userRepo.findAll(),
        typeof this.sessionRepo?.countByUser === 'function'
          ? this.sessionRepo.countByUser()
          : new Map()
      ]);

      const countMap = sessionCounts instanceof Map
        ? sessionCounts
        : new Map((sessionCounts || []).map(r => [r.user_id, Number(r.count) || 0]));

      const enriched = (users || []).map(u => {
        const base = typeof u?.toJSON === 'function' ? u.toJSON() : {
          id: u?.id,
          username: u?.username,
          displayName: u?.displayName,
          avatar: u?.avatar,
          authProvider: u?.authProvider,
          createdAt: u?.createdAt,
          updatedAt: u?.updatedAt
        };
        return {
          ...base,
          email: u?.email || 'N/A',
          role: u?.role || 'user',
          sessionCount: countMap.get(u?.id) || 0
        };
      });

      return this.sendJson(res, enriched);
    } catch (error) {
      return this.handleError(res, error, 'Failed to retrieve users list');
    }
  }

  #assertAdminActor(req) {
    if (!req?.user?.id || req.user.role !== 'admin') {
      throw new ForbiddenError('Administrator authentication required');
    }
  }

  /**
   * Promote or demote user role
   */
  async updateUserRole(req, res) {
    try {
      this.#assertAdminActor(req);
      const { id } = req.params;
      const { role } = req.body || {};

      if (!id || typeof id !== 'string' || id.length > 100) {
        throw new ValidationError('Valid user ID is required', 'id');
      }

      if (!role || typeof role !== 'string' || !['admin', 'user'].includes(role.toLowerCase())) {
        throw new ValidationError('Role must be either "admin" or "user"', 'role');
      }

      const targetUser = await adminOpsService.updateUserRole(id, req.user.id, role.toLowerCase());

      return this.sendJson(res, {
        success: true,
        user: targetUser.toJSON(),
        message: `User @${targetUser.username} role updated to "${targetUser.role}"`
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to update user role');
    }
  }

  /**
   * Delete user account and cascade associated data
   */
  async deleteUser(req, res) {
    try {
      this.#assertAdminActor(req);
      const { id } = req.params;
      if (!id || typeof id !== 'string' || id.length > 100) {
        throw new ValidationError('Valid user ID is required', 'id');
      }

      const targetUser = await adminOpsService.deleteUser(id, req.user.id);

      return this.sendJson(res, {
        success: true,
        deletedId: id,
        message: `User @${targetUser.username} deleted. Published work was anonymized.`
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete user');
    }
  }

  /**
   * List all characters with compact moderation summary (strips heavy prompt & lore text to minimize JSON payload)
   */
  async getCharacters(_req, res) {
    try {
      const characters = await this.charRepo.findAllSummary();
      const compactList = characters.map(c => ({
        id: c.id,
        name: c.name,
        tagline: c.tagline,
        voiceModel: c.voiceModel || c.voiceName || '',
        avatar: c.avatar,
        creator: c.creator,
        ownerUserId: c.ownerUserId || null,
        interactions: Number(c.interactions) || 0,
        likes: Number(c.likes) || 0,
        categories: Array.isArray(c.categories) ? c.categories : [],
        createdAt: c.createdAt,
        updatedAt: c.updatedAt
      }));
      return this.sendJson(res, compactList);
    } catch (error) {
      return this.handleError(res, error, 'Failed to retrieve characters');
    }
  }

  /**
   * Admin content moderation: delete any character
   */
  async deleteCharacter(req, res) {
    try {
      this.#assertAdminActor(req);
      const { id } = req.params;
      if (!id || typeof id !== 'string' || id.length > 100) {
        throw new ValidationError('Valid character ID is required', 'id');
      }

      const character = await this.charRepo.findById(id);
      if (!character) {
        throw new NotFoundError('Character not found');
      }

      await this.charRepo.deleteById(id);
      return this.sendJson(res, {
        success: true,
        deletedId: id,
        message: `Character "${character.name}" moderated and deleted by administrator`
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete character');
    }
  }

  /**
   * View live rate limiter entries and throttled clients
   */
  getRateLimitStatus(_req, res) {
    try {
      return this.sendJson(res, this.#collectRateLimiterStats());
    } catch (error) {
      return this.handleError(res, error, 'Failed to get rate limit status');
    }
  }

  /**
   * Unblock a throttled IP or User ID in rate limiters
   */
  async unblockClient(req, res) {
    try {
      this.#assertAdminActor(req);
      const { key, limiter = 'all' } = req.body || {};

      if (!key || typeof key !== 'string' || key.length > 128 || !/^(ip:|user:)[a-zA-Z0-9._:-]+$/.test(key.trim())) {
        throw new ValidationError('Target key must be a valid identifier starting with "ip:" or "user:"', 'key');
      }

      const allowedLimiters = ['all', 'auth', 'global', 'sensitiveAi'];
      if (typeof limiter !== 'string' || !allowedLimiters.includes(limiter)) {
        throw new ValidationError('Invalid rate limiter target specified', 'limiter');
      }

      const cleanKey = key.trim();
      const targets = { global: globalRateLimiter, auth: authRateLimiter, sensitiveAi: sensitiveEndpointLimiter };
      const stores = limiter === 'all' ? Object.values(targets) : [targets[limiter]];
      const results = await Promise.all(stores.map(store => store.resetKey(cleanKey)));
      const removed = results.some(Boolean);

      return this.sendJson(res, {
        success: true,
        key: cleanKey,
        removed,
        message: removed ? `Cleared ${cleanKey} from ${limiter} rate limiter(s)` : 'No matching rate limit entry'
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to unblock client');
    }
  }

  /**
   * Webhook: Register live Colab G4 Cloudflare tunnel endpoint
   */
  async registerColabGlmWebhook(req, res) {
    try {
      const { endpointUrl, modelName, quantTier, maxContext } = req.body || {};
      const record = await colabGlmService.registerEndpoint({
        endpointUrl,
        modelName,
        quantTier,
        maxContext,
        source: 'webhook'
      });
      return this.sendJson(res, { success: true, endpoint: record });
    } catch (error) {
      return this.handleError(res, error, 'Failed to register Colab GLM endpoint');
    }
  }

  /**
   * Webhook: Unregister active Colab G4 endpoint
   */
  async unregisterColabGlmWebhook(_req, res) {
    try {
      const result = await colabGlmService.unregisterEndpoint();
      return this.sendJson(res, { success: true, ...result });
    } catch (error) {
      return this.handleError(res, error, 'Failed to unregister Colab GLM endpoint');
    }
  }

  /**
   * Admin: Get live Colab G4 GLM endpoint health and configuration (without apiKey)
   */
  async getGlmEndpoint(req, res) {
    try {
      this.#assertAdminActor(req);
      const force = String(req.query?.force || '').toLowerCase() === 'true';
      const status = await colabGlmService.checkHealth({ force });
      return this.sendJson(res, status);
    } catch (error) {
      return this.handleError(res, error, 'Failed to check Colab GLM endpoint');
    }
  }

  /**
   * Admin: Register or update Colab G4 GLM endpoint manually
   */
  async updateGlmEndpoint(req, res) {
    try {
      this.#assertAdminActor(req);
      const { endpointUrl, modelName, quantTier, maxContext } = req.body || {};
      await colabGlmService.registerEndpoint({
        endpointUrl,
        modelName,
        quantTier,
        maxContext,
        source: 'admin'
      });
      const status = await colabGlmService.checkHealth({ force: true });
      return this.sendJson(res, { success: true, ...status });
    } catch (error) {
      return this.handleError(res, error, 'Failed to update Colab GLM endpoint');
    }
  }

  /**
   * Admin: Clear Colab G4 GLM endpoint
   */
  async deleteGlmEndpoint(req, res) {
    try {
      this.#assertAdminActor(req);
      await colabGlmService.unregisterEndpoint();
      const status = await colabGlmService.checkHealth({ force: true });
      return this.sendJson(res, { success: true, ...status });
    } catch (error) {
      return this.handleError(res, error, 'Failed to clear Colab GLM endpoint');
    }
  }
}

export const adminController = new AdminController();
