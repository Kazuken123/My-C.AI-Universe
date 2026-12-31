import { BaseController } from './BaseController.js';
import {
  characterRepository,
  chatSessionRepository,
  personaRepository,
  storyRepository
} from '../repositories/index.js';
import { aiOrchestrator } from '../ai/index.js';
import { memoryService } from '../services/memory.service.js';
import { appraisalService } from '../services/appraisal.service.js';
import { relationshipService } from '../services/relationship.service.js';
import { ChatTurnPipeline } from '../services/chat-turn.pipeline.js';
import { ValidationError, NotFoundError } from '../core/errors.js';
import { SAFE_VOICE_ID_REGEX } from '../models/Character.js';
import { Story } from '../models/Story.js';
import { normalizeDirectorEffort } from '../services/story-director.service.js';
import {
  isLedgerId, ledgerStoryState, projectStoryLedger, readLedgerStateMemories, STORY_LEDGER_BOUNDS
} from '../services/story-ledger-projection.js';
import { projectStoryCheckpoints, STORY_CHECKPOINT_BOUNDS } from '../services/story-checkpoints-projection.js';
import {
  normalizeStoryWritingStyle,
  normalizeStoryOutputLength,
  normalizeStoryThinkingDepth,
  resolveEffectiveStoryThinkingDepth,
  sanitizeStoryUserNote
} from '../../shared/domain/story-style.js';

export function createSseStreamWriter(res, {
  requestId,
  keepaliveMs = 15000,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval
} = {}) {
  let keepaliveTimer = null;
  let started = false;

  const isWritable = () => !res.writableEnded && !res.destroyed && !res.ended;

  const cleanup = () => {
    if (keepaliveTimer) {
      clearIntervalFn(keepaliveTimer);
      keepaliveTimer = null;
    }
    res.off?.('close', cleanup);
    res.removeListener?.('close', cleanup);
  };

  const safeWrite = (chunk) => {
    if (!isWritable()) return false;
    try {
      res.write(chunk);
      return true;
    } catch {
      cleanup();
      return false;
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }
      if (!safeWrite(': connected\n\n')) {
        return;
      }
      res.on?.('close', cleanup);
      keepaliveTimer = setIntervalFn(() => {
        safeWrite(': keepalive\n\n');
      }, keepaliveMs);
      keepaliveTimer?.unref?.();
    },
    writeEvent(payload) {
      const frame = requestId ? { ...payload, requestId } : payload;
      safeWrite(`data: ${JSON.stringify(frame)}\n\n`);
    },
    end() {
      cleanup();
      if (isWritable()) {
        try {
          res.end();
        } catch {
          cleanup();
        }
      }
    },
    cleanup
  };
}

/**
 * ChatController Class (extends BaseController)
 * Thin Express/SSE adapter delegating turn orchestration and state transitions to ChatTurnPipeline.
 */
export class ChatController extends BaseController {
  constructor(
    sessionsRepo = chatSessionRepository,
    charsRepo = characterRepository,
    personasRepo = personaRepository,
    memService = memoryService,
    orchestrator = aiOrchestrator,
    relService = relationshipService,
    appraiser = appraisalService
  ) {
    super();
    this.sessionsRepo = sessionsRepo;
    this.charsRepo = charsRepo;
    this.personasRepo = personasRepo;
    this.memoryService = memService;
    this.orchestrator = orchestrator;
    this.relationshipService = relService;
    this.appraiser = appraiser;
    this.pipeline = new ChatTurnPipeline({
      sessionsRepo,
      charsRepo,
      personasRepo,
      memoryService: memService,
      ai: orchestrator,
      relationshipService: relService,
      appraiser
    });

    this.getChatSessions = this.getChatSessions.bind(this);
    this.createChatSession = this.createChatSession.bind(this);
    this.getChatSession = this.getChatSession.bind(this);
    this.getStoryLedger = this.getStoryLedger.bind(this);
    this.getStoryCheckpoints = this.getStoryCheckpoints.bind(this);
    this.deleteChatSession = this.deleteChatSession.bind(this);
    this.updateChatMessage = this.updateChatMessage.bind(this);
    this.rewindChatSession = this.rewindChatSession.bind(this);
    this.sendChatMessage = this.sendChatMessage.bind(this);
    this.updateSessionRelationship = this.updateSessionRelationship.bind(this);
    this.updateSessionVoice = this.updateSessionVoice.bind(this);
    this.updateSessionStoryConfig = this.updateSessionStoryConfig.bind(this);
  }

  async getChatSessions(req, res) {
    try {
      const { characterId, limit, offset } = req.query;
      const userId = req.user ? req.user.id : null;
      if (!userId) return this.sendJson(res, []);

      const pagination = {};
      const rawLimit = typeof limit === 'string' ? limit.trim() : limit;
      if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
        const parsedLimit = Number(rawLimit);
        if (Number.isInteger(parsedLimit) && parsedLimit > 0) {
          pagination.limit = Math.min(parsedLimit, 200);
        }
      }

      const rawOffset = typeof offset === 'string' ? offset.trim() : offset;
      if (rawOffset !== undefined && rawOffset !== null && rawOffset !== '') {
        const parsedOffset = Number(rawOffset);
        if (Number.isInteger(parsedOffset) && parsedOffset >= 0) {
          pagination.offset = parsedOffset;
        }
      }

      const rows = await this.sessionsRepo.findAllLean(characterId || null, userId, pagination);
      const uniqueCharacterIds = [...new Set(rows.map(r => r.character_id).filter(Boolean))];
      let characters = [];
      if (uniqueCharacterIds.length > 0) {
        characters = typeof this.charsRepo.findSummaryByIds === 'function'
          ? await this.charsRepo.findSummaryByIds(uniqueCharacterIds)
          : await this.charsRepo.findAll();
      }
      const charMap = new Map(characters.map(c => [c.id, c]));

      const enriched = rows.map(row => {
        const isStory = row.mode === 'story' || (!row.character_id && Boolean(row.story_id));
        const char = row.character_id ? charMap.get(row.character_id) : null;
        return {
          id: row.id,
          userId: row.user_id,
          characterId: row.character_id || null,
          mode: isStory ? 'story' : 'character',
          storyId: row.story_id || null,
          storyTitle: row.story_title || (isStory ? row.title : ''),
          storyCoverImage: row.story_cover_image || '',
          storyOriginType: row.story_origin_type || '',
          characterName: char ? char.name : (isStory ? (row.story_title || row.title || 'Story') : 'Unknown Character'),
          characterAvatar: char ? char.avatar : (isStory ? (row.story_cover_image || '') : ''),
          characterTagline: char ? char.tagline : '',
          personaId: row.persona_id,
          title: row.title || (isStory ? (row.story_title || 'Story') : (char ? `Chat with ${char.name}` : 'Chat')),
          provider: row.provider,
          affinity: Number(row.affinity ?? 0),
          trust: Number(row.trust ?? row.affinity ?? 0),
          strain: Number(row.strain ?? 0),
          relationshipStage: row.relationship_stage || 'Stranger / Neutral',
          relationshipMood: row.relationship_mood || 'Calm',
          messageCount: Number(row.message_count) || 0,
          lastMessage: row.last_message || '',
          createdAt: row.created_at,
          updatedAt: row.updated_at
        };
      });

      return this.sendJson(res, enriched);
    } catch (error) {
      return this.handleError(res, error, 'Failed to list chat sessions');
    }
  }

  async createChatSession(req, res) {
    try {
      const { characterId, personaId, provider, title, directorEffort } = req.body;
      const session = await this.pipeline.createSession({
        user: req.user || null,
        userId: req.user ? req.user.id : null,
        characterId,
        personaId,
        provider,
        title,
        directorEffort
      });
      return this.sendJson(res, session.toJSON(), 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to create chat session');
    }
  }

  async getChatSession(req, res) {
    try {
      const session = await this.sessionsRepo.findById(req.params.sessionId, req.user ? req.user.id : null);
      if (!session) throw new NotFoundError('Chat session not found');
      return this.sendJson(res, session.toJSON());
    } catch (error) {
      return this.handleError(res, error, 'Failed to load chat session');
    }
  }

  async getStoryLedger(req, res) {
    try {
      const { sessionId } = req.params;
      if (!isLedgerId(sessionId)) throw new ValidationError('Invalid session ID', 'sessionId');
      const bounds = STORY_LEDGER_BOUNDS;
      const session = await this.sessionsRepo.findMetaById(sessionId, req.user.id, null, {
        maxJsonBytes: bounds.sessionJsonBytes
      });
      if (!session) throw new NotFoundError('Chat session not found');
      const legacyStoryMode = session.mode === 'character' && !session.characterId && Boolean(session.storyId);
      if (session.mode !== 'story' && !legacyStoryMode) {
        throw new ValidationError('The ledger is only available for Story Mode sessions', 'sessionId');
      }

      const state = ledgerStoryState(session);
      if (!isLedgerId(session.storyId) || legacyStoryMode) {
        return this.sendJson(res, projectStoryLedger({ session, state, legacyStoryMode }));
      }

      const storyMemories = await storyRepository.listLedgerMemories(session.id, session.storyId, {
        rowLimit: bounds.memories + 1, textLimit: bounds.text, keyLimit: bounds.key
      });
      // Resolve access after the runtime read so a newly private parent gates those rows as well.
      const parent = await storyRepository.findLedgerCanonById(session.storyId, {
        textLimit: bounds.text, jsonByteLimit: bounds.parentJsonBytes
      });
      const story = parent?.story;
      // Match Story reads for drafts. Session ownership was already enforced above.
      const accessible = story?.visibility === 'public' || (story?.visibility === 'draft' && story.canModify(req.user));
      if (!accessible) return this.sendJson(res, projectStoryLedger({ session, state }));
      const stateMemories = readLedgerStateMemories(session, scoped => this.pipeline.listSessionStateMemories(scoped));
      return this.sendJson(res, projectStoryLedger({ session, state, parent, storyMemories, stateMemories }));
    } catch (error) {
      return this.handleError(res, error, 'Failed to load Story ledger');
    }
  }

  async getStoryCheckpoints(req, res) {
    try {
      const { sessionId } = req.params;
      if (!isLedgerId(sessionId)) throw new ValidationError('Invalid session ID', 'sessionId');
      const userId = req.user.id;
      const { checkpoints, siblings: siblingLimit, text, stateJsonBytes } = STORY_CHECKPOINT_BOUNDS;
      const session = await this.sessionsRepo.findStoryCheckpointSession(sessionId, userId, stateJsonBytes);
      if (!session) throw new NotFoundError('Chat session not found');
      const storyId = session.story_id;
      const mode = String(session.mode ?? '').trim() || 'character';
      const legacyStoryMode = mode === 'character' && !String(session.character_id ?? '').trim() && Boolean(storyId);
      if (mode !== 'story' && !legacyStoryMode) {
        throw new ValidationError('Checkpoints are only available for Story Mode sessions', 'sessionId');
      }
      if (!isLedgerId(storyId) || legacyStoryMode) {
        return this.sendJson(res, projectStoryCheckpoints({ session, legacyStoryMode }));
      }

      const [events, cursor, siblings] = await Promise.all([
        this.sessionsRepo.listStoryCheckpointEvents(sessionId, userId, storyId, {
          rowLimit: checkpoints + 1, stateJsonBytes
        }),
        this.sessionsRepo.findStoryCheckpointCursor(sessionId, userId, storyId),
        this.sessionsRepo.listStorySiblingHeaders(userId, storyId, { rowLimit: siblingLimit + 1, textLimit: text })
      ]);

      const parent = await this.sessionsRepo.findStoryCheckpointParent(sessionId, userId, storyId);
      const storyAvailable = parent?.visibility === 'public' || (parent?.visibility === 'draft' &&
        new Story({ id: storyId, ownerUserId: parent.owner_user_id }).canModify(req.user));
      return this.sendJson(res, projectStoryCheckpoints({ session, storyAvailable, events, cursor, siblings }));
    } catch (error) {
      return this.handleError(res, error, 'Failed to load Story checkpoints');
    }
  }

  async deleteChatSession(req, res) {
    try {
      const userId = req.user ? req.user.id : null;
      const session = typeof this.sessionsRepo.findMetaById === 'function'
        ? await this.sessionsRepo.findMetaById(req.params.sessionId, userId)
        : await this.sessionsRepo.findById(req.params.sessionId, userId);
      if (!session) throw new NotFoundError('Chat session not found');
      const deleted = await this.sessionsRepo.deleteById(req.params.sessionId);
      if (!deleted) throw new NotFoundError('Chat session not found');
      return this.sendJson(res, { success: true, deletedId: req.params.sessionId });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete chat session');
    }
  }

  async updateChatMessage(req, res) {
    try {
      const { content, selectedVariantIndex, isPinned, rating } = req.body || {};
      const result = await this.pipeline.updateMessage({
        content,
        selectedVariantIndex,
        isPinned,
        rating,
        userId: req.user ? req.user.id : null,
        sessionId: req.params.sessionId,
        messageId: req.params.messageId
      });
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to update message');
    }
  }

  async rewindChatSession(req, res) {
    try {
      const sessionJson = await this.pipeline.rewindSession({
        userId: req.user ? req.user.id : null,
        sessionId: req.params.sessionId,
        messageId: req.body.messageId
      });
      return this.sendJson(res, sessionJson);
    } catch (error) {
      return this.handleError(res, error, 'Failed to rewind chat session');
    }
  }

  async sendChatMessage(req, res) {
    const isStreaming = req.query?.stream === 'true' || req.headers?.accept === 'text/event-stream';
    let sse = null;
    const abortController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded && !res.ended) {
        abortController.abort(new Error('Client disconnected'));
      }
    };
    res.on?.('close', onClientClose);

    try {
      if (isStreaming) {
        const requestId = req.body?.requestId;
        if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId))) {
          throw new ValidationError('Invalid stream request ID', 'requestId');
        }
        sse = createSseStreamWriter(res, { requestId });
      }
      const {
        charId,
        storyId,
        sessionId,
        messageId,
        personaId,
        provider,
        reasoningLevel,
        directorEffort,
        message,
        memory,
        regenerate,
        regenerationInstruction,
        previousResponse,
        continue: isContinue,
        autoPlay,
        lastMessage,
        excludeVariants,
        isContinuation
      } = req.body || {};

      const result = await this.pipeline.executeTurn(
        {
          charId,
          storyId,
          sessionId,
          messageId,
          personaId,
          provider,
          reasoningLevel,
          directorEffort,
          message,
          memory,
          regenerate,
          regenerationInstruction,
          previousResponse,
          continue: isContinue,
          autoPlay,
          lastMessage,
          excludeVariants,
          isContinuation,
          user: req.user || null,
          userId: req.user ? req.user.id : null,
          stream: isStreaming
        },
        {
          onReady: () => sse?.start(),
          onDirector: (director) => sse?.writeEvent({ director }),
          onToken: (token) => sse?.writeEvent({ token }),
          signal: abortController.signal
        }
      );

      if (abortController.signal.aborted) {
        return sse?.end();
      }

      if (sse && !result.regenerated && (!result.continuation || result.autoPlay || result.storyState !== undefined) && !result.characterUpdated) {
        sse.writeEvent({
          done: true,
          sessionId: result.sessionId,
          ...(result.userMessage !== undefined ? { userMessage: result.userMessage } : {}),
          ...(result.message !== undefined ? { message: result.message } : {}),
          aiMessage: result.aiMessage,
          response: result.response,
          ...(result.relationship !== undefined ? { relationship: result.relationship } : {}),
          ...(result.storyState !== undefined ? { storyState: result.storyState } : {}),
          ...(result.messageMetadata !== undefined ? { messageMetadata: result.messageMetadata } : {}),
          ...(result.autoPlay ? { autoPlay: true } : {}),
          ...(result.continuation ? { continuation: true } : {})
        });
        return sse.end();
      }
      return this.sendJson(res, result);
    } catch (error) {
      if (abortController.signal.aborted) {
        return sse?.end();
      }
      if (res.headersSent) {
        let safeMsg = 'Turn could not be saved. Reload the conversation before retrying.';
        if (error?.name === 'AIError') {
          // SDK failures can contain a serialized upstream response. Apply the
          // same public-message policy here as for a regular HTTP failure.
          const canExpose = error.exposeMessage || error.statusCode < 500;
          safeMsg = error.publicMessage || (canExpose && error.message) || 'Could not generate a reply. Please try again.';
        }
        sse?.writeEvent({ error: safeMsg });
        return sse?.end();
      }
      return this.handleError(res, error, 'Chat service temporarily unavailable');
    } finally {
      res.off?.('close', onClientClose);
      res.removeListener?.('close', onClientClose);
      sse?.cleanup();
    }
  }

  async updateSessionRelationship(req, res) {
    try {
      const { affinity, trust, strain, relationshipStage, relationshipMood } = req.body || {};
      const result = await this.pipeline.updateRelationship({
        affinity,
        trust,
        strain,
        relationshipStage,
        relationshipMood,
        userId: req.user ? req.user.id : null,
        sessionId: req.params.sessionId
      });
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to update relationship state');
    }
  }

  async updateSessionVoice(req, res) {
    try {
      const { sessionId } = req.params;
      const userId = req.user ? req.user.id : null;
      const { voiceIdOverride, voiceNameOverride } = req.body || {};

      const session = typeof this.sessionsRepo.findMetaById === 'function'
        ? await this.sessionsRepo.findMetaById(sessionId, userId)
        : await this.sessionsRepo.findById(sessionId, userId);
      if (!session) throw new NotFoundError('Chat session not found');

      const voiceId = typeof voiceIdOverride === 'string' ? voiceIdOverride.trim() : '';
      const voiceName = typeof voiceNameOverride === 'string' ? voiceNameOverride.trim() : '';

      if (voiceId && !SAFE_VOICE_ID_REGEX.test(voiceId)) {
        throw new ValidationError('Invalid voice ID format', 'voice_id_override');
      }
      if (voiceName.length > 120) {
        throw new ValidationError('Voice name too long (max 120 characters)', 'voice_name_override');
      }

      await this.sessionsRepo.updateVoiceOverride(sessionId, {
        voiceIdOverride: voiceId,
        voiceNameOverride: voiceName
      });

      session.voiceIdOverride = voiceId;
      session.voiceNameOverride = voiceName;
      session.touch();

      return this.sendJson(res, {
        success: true,
        sessionId: session.id,
        voiceIdOverride: voiceId,
        voiceNameOverride: voiceName,
        voice_id_override: voiceId,
        voice_name_override: voiceName,
        updatedAt: session.updatedAt
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to update session voice');
    }
  }

  async updateSessionStoryConfig(req, res) {
    try {
      const { sessionId } = req.params;
      const userId = req.user ? req.user.id : null;
      const body = req.body || {};

      const session = typeof this.sessionsRepo.findMetaById === 'function'
        ? await this.sessionsRepo.findMetaById(sessionId, userId)
        : await this.sessionsRepo.findById(sessionId, userId);
      if (!session) throw new NotFoundError('Chat session not found');

      const isStorySession = session.mode === 'story' || (!session.characterId && Boolean(session.storyId));
      if (!isStorySession) {
        throw new ValidationError('Story settings are only available for Story Mode sessions', 'sessionId');
      }

      const existing = session.storyConfig && typeof session.storyConfig === 'object' ? session.storyConfig : {};
      const nextConfig = { ...existing };

      if (body.writingStyle !== undefined) {
        try {
          nextConfig.writingStyle = normalizeStoryWritingStyle(body.writingStyle, { strict: true });
        } catch (err) {
          throw new ValidationError(err.message, 'writingStyle');
        }
      } else if (!nextConfig.writingStyle) {
        nextConfig.writingStyle = 'default';
      }

      const hasOutputLength = body.outputLength !== undefined;
      if (hasOutputLength) {
        try {
          nextConfig.outputLength = normalizeStoryOutputLength(body.outputLength, { strict: true });
        } catch (err) {
          throw new ValidationError(err.message, 'outputLength');
        }
      } else if (!nextConfig.outputLength) {
        nextConfig.outputLength = 'default';
      }

      const hasThinkingDepth = body.thinkingDepth !== undefined;
      if (hasThinkingDepth) {
        try {
          nextConfig.thinkingDepth = normalizeStoryThinkingDepth(body.thinkingDepth, { strict: true });
        } catch (err) {
          throw new ValidationError(err.message, 'thinkingDepth');
        }
      } else if (!nextConfig.thinkingDepth) {
        nextConfig.thinkingDepth = 'off';
      }

      // Auto-promote default -> 1.5x when the user turns on thinkingDepth without specifying outputLength
      if (hasThinkingDepth && nextConfig.thinkingDepth !== 'off' && !hasOutputLength && nextConfig.outputLength === 'default') {
        nextConfig.outputLength = '1.5x';
      }
      nextConfig.thinkingDepth = resolveEffectiveStoryThinkingDepth(nextConfig.outputLength, nextConfig.thinkingDepth);

      if (body.directorEffort !== undefined) {
        nextConfig.directorEffort = normalizeDirectorEffort(body.directorEffort, { defaultValue: 'medium', strict: true });
      }

      if (body.userNote !== undefined) {
        nextConfig.userNote = sanitizeStoryUserNote(body.userNote);
      }

      await this.sessionsRepo.updateStoryConfig(sessionId, nextConfig, session);
      session.storyConfig = nextConfig;
      session.touch();

      return this.sendJson(res, {
        success: true,
        sessionId: session.id,
        storyConfig: nextConfig,
        updatedAt: session.updatedAt
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to update story settings');
    }
  }
}

export const chatController = new ChatController();

export const {
  getChatSessions,
  createChatSession,
  getChatSession,
  getStoryLedger,
  getStoryCheckpoints,
  deleteChatSession,
  updateChatMessage,
  rewindChatSession,
  sendChatMessage,
  updateSessionRelationship,
  updateSessionVoice,
  updateSessionStoryConfig
} = chatController;
