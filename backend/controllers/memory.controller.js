import { ChatTurnPipeline } from '../services/chat-turn.pipeline.js';
import { BaseController } from './BaseController.js';
import { memoryService } from '../services/memory.service.js';
import { characterRepository, chatSessionRepository, storyRepository } from '../repositories/index.js';
import { ValidationError, NotFoundError } from '../core/errors.js';

/**
 * MemoryController Class (extends BaseController)
 * Handles HTTP requests for CharacterMemory and StoryMemory retrieval, creation, and deletion.
 */
export class MemoryController extends BaseController {
  constructor(
    service = memoryService,
    charRepo = characterRepository,
    sessionRepo = chatSessionRepository,
    storiesRepo = storyRepository
  ) {
    super();
    this.service = service;
    this.charRepo = charRepo;
    this.sessionRepo = sessionRepo;
    this.storiesRepo = storiesRepo;
    this.pipeline = new ChatTurnPipeline({ sessionsRepo: sessionRepo, charsRepo: charRepo, storiesRepo, memoryService: service });

    this.getMemories = this.getMemories.bind(this);
    this.addMemory = this.addMemory.bind(this);
    this.deleteMemory = this.deleteMemory.bind(this);
  }

  async getMemories(req, res) {
    try {
      const { characterId, sessionId } = req.query;
      if ([characterId, sessionId].some(id => id !== undefined && (typeof id !== 'string' || !id.trim()))) {
        throw new ValidationError('characterId and sessionId must be non-empty strings');
      }
      const isAdmin = typeof req.user?.isAdmin === 'function' ? req.user.isAdmin() : req.user?.role === 'admin';
      if (!characterId && !sessionId && !isAdmin) {
        throw new ValidationError('characterId or sessionId parameter is required to retrieve memories', 'characterId');
      }

      let verifiedSessionId = null;
      let verifiedSession = null;
      if (sessionId) {
        let session = null;
        if (req.user?.id) {
          session = typeof this.sessionRepo.findMetaById === 'function'
            ? await this.sessionRepo.findMetaById(sessionId, req.user.id)
            : await this.sessionRepo.findById(sessionId, req.user.id);
        }
        if (!session && isAdmin) {
          session = typeof this.sessionRepo.findMetaByIdAdmin === 'function'
            ? await this.sessionRepo.findMetaByIdAdmin(sessionId)
            : await this.sessionRepo.findByIdAdmin(sessionId);
        }
        if (session && characterId && session.characterId !== characterId) {
          throw new NotFoundError('Session not found for this character');
        }
        if (session) {
          verifiedSessionId = session.id;
          verifiedSession = session;
        }
      }

      const isStorySession = Boolean(
        verifiedSession && (verifiedSession.mode === 'story' || (!verifiedSession.characterId && verifiedSession.storyId))
      );

      let memories = [];
      if (isStorySession) {
        const storyMems = await this.storiesRepo.getStoryMemories(verifiedSession.id, { limit: 50 });
        memories = storyMems.map(m => ({
          id: m.id,
          storyId: m.storyId,
          sessionId: m.sessionId,
          kind: m.kind,
          source: m.kind,
          visibility: 'session',
          content: m.content,
          createdAt: m.createdAt
        }));
      } else if (characterId) {
        memories = await this.service.getMemories(characterId, verifiedSessionId);
      } else if (isAdmin && !sessionId) {
        memories = await this.service.getMemories(null);
      }

      if (verifiedSession) memories = [...memories, ...this.pipeline.listSessionStateMemories(verifiedSession)];
      let storySummary = '';
      if (!isStorySession && verifiedSessionId) {
        storySummary = await this.service.getSessionStorySummary(verifiedSessionId);
      }
      return this.sendJson(res, { memories, count: memories.length, storySummary: storySummary || '' });
    } catch (error) {
      return this.handleError(res, error, 'Failed to load memories');
    }
  }

  async addMemory(req, res) {
    try {
      const { characterId, content, source } = req.body;
      if (!characterId) {
        throw new ValidationError('characterId is required', 'characterId');
      }
      if (!content || !content.trim()) {
        throw new ValidationError('Memory content is required', 'content');
      }
      if (content.length > 2000) {
        throw new ValidationError('Memory content exceeds max length (2000 characters)', 'content');
      }

      const character = await this.charRepo.findById(characterId);
      if (!character) {
        throw new NotFoundError('Character not found');
      }

      // Check centralized domain authorization rule
      if (!character.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to add memories to this character', 403);
      }

      const ALLOWED_SOURCES = new Set(['conversation', 'manual', 'lore', 'wiki', 'system']);
      const cleanSource = source && ALLOWED_SOURCES.has(String(source).toLowerCase())
        ? String(source).toLowerCase()
        : 'manual';

      const memory = await this.service.addMemory(content.trim(), characterId, cleanSource);
      if (!memory) {
        return this.sendJson(res, { message: 'Memory already exists', duplicate: true }, 200);
      }

      return this.sendJson(res, memory, 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to add memory');
    }
  }

  async deleteMemory(req, res) {
    try {
      if (req.params.id.startsWith('state:')) {
        const [, sessionId, key] = req.params.id.split(':');
        const result = await this.pipeline.forgetStateMemory({ userId: req.user?.id, sessionId, memoryKey: key });
        return this.sendJson(res, result);
      }
      const memory = await this.service.repository.findById(req.params.id);
      if (!memory) {
        throw new NotFoundError('Memory not found');
      }

      const isAdmin = req.user && (typeof req.user.isAdmin === 'function' ? req.user.isAdmin() : req.user.role === 'admin');

      if (memory.sessionId) {
        let isOwner = false;
        if (req.user?.id) {
          const session = typeof this.sessionRepo.findMetaById === 'function'
            ? await this.sessionRepo.findMetaById(memory.sessionId, req.user.id)
            : await this.sessionRepo.findById(memory.sessionId, req.user.id);
          if (session) isOwner = true;
        }
        if (!isOwner && !isAdmin) {
          return this.sendError(res, 'You do not have permission to delete this session memory', 403);
        }
      } else {
        const character = await this.charRepo.findById(memory.characterId);
        if (!character || !character.canModify(req.user)) {
          return this.sendError(res, 'You do not have permission to delete this memory', 403);
        }
      }

      const deleted = await this.service.deleteMemory(req.params.id);
      if (!deleted) {
        throw new NotFoundError('Memory not found');
      }
      return this.sendJson(res, { success: true, deletedId: req.params.id });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete memory');
    }
  }
}

export const memoryController = new MemoryController();

export const {
  getMemories,
  addMemory,
  deleteMemory
} = memoryController;
