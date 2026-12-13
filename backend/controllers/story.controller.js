import crypto from 'node:crypto';
import { BaseController } from './BaseController.js';
import { createSseStreamWriter } from './chat.controller.js';
import {
  Story,
  StoryCastMember,
  StoryLorebookEntry,
  ALLOWED_OVERRIDE_TYPES
} from '../models/Story.js';
import { ChatSession, ChatMessage } from '../models/ChatSession.js';
import {
  storyRepository,
  chatSessionRepository,
  personaRepository
} from '../repositories/index.js';
import { wikiScraperService } from '../services/wiki.service.js';
import { wikiUniverseService } from '../services/wiki-universe.service.js';
import { isSafeImageRef } from '../../shared/domain/image-ref.js';
import { normalizeProviderName, enforceProviderAccess } from '../ai/index.js';
import { config } from '../config/index.js';
import { ValidationError, NotFoundError } from '../core/errors.js';

const ALLOWED_PLAYER_ROLE_TYPES = new Set(['oc', 'canon']);
const ALLOWED_CANON_STRICTNESS = new Set(['faithful', 'butterfly', 'au']);

function sanitizeOverrides(rawOverrides) {
  if (rawOverrides === undefined) return [];
  if (!Array.isArray(rawOverrides)) {
    throw new ValidationError('canonOverrides must be an array', 'canonOverrides');
  }
  return rawOverrides.map((ov, idx) => {
    if (!ov || typeof ov !== 'object' || Array.isArray(ov)) {
      throw new ValidationError(`Invalid override at index ${idx}`, 'canonOverrides');
    }
    if (!ALLOWED_OVERRIDE_TYPES.has(ov.type)) {
      throw new ValidationError(`Invalid override type: ${ov.type}`, 'canonOverrides');
    }
    const target = String(ov.target || '').trim();
    const replacement = String(ov.replacement || '').trim();
    if (!target && !replacement) {
      throw new ValidationError('Each override requires a target or replacement', 'canonOverrides');
    }
    return {
      id: String(ov.id || `ov_${idx + 1}`),
      type: ov.type,
      target,
      replacement,
      note: String(ov.note || '').trim()
    };
  });
}

function validateAndBuildCast(rawCast, storyId, allowedExistingIds = new Set()) {
  if (rawCast === undefined) return undefined;
  if (!Array.isArray(rawCast)) {
    throw new ValidationError('cast must be an array', 'cast');
  }
  return rawCast.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError(`Invalid cast entry at index ${idx}`, 'cast');
    }
    const avatar = String(item.avatar || '').trim();
    if (avatar && !isSafeImageRef(avatar)) {
      throw new ValidationError('Invalid cast member avatar format', 'avatar');
    }
    const safeId = typeof item.id === 'string' && allowedExistingIds.has(item.id) ? item.id : undefined;
    const member = new StoryCastMember({
      ...item,
      id: safeId,
      storyId,
      avatar,
      sortOrder: item.sortOrder ?? item.sort_order ?? idx
    });
    member.validate();
    return member;
  });
}

function validateAndBuildLorebooks(rawLore, storyId, allowedExistingIds = new Set()) {
  if (rawLore === undefined) return undefined;
  if (!Array.isArray(rawLore)) {
    throw new ValidationError('lorebooks must be an array', 'lorebooks');
  }
  return rawLore.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError(`Invalid lorebook entry at index ${idx}`, 'lorebooks');
    }
    const safeId = typeof item.id === 'string' && allowedExistingIds.has(item.id) ? item.id : undefined;
    const entry = new StoryLorebookEntry({
      ...item,
      id: safeId,
      storyId
    });
    entry.validate();
    return entry;
  });
}

/**
 * StoryController Class (extends BaseController)
 * Handles HTTP/SSE requests for Story CRUD, Likes, Wiki Discovery/Compilation, Canon Overrides,
 * Original Story Co-Author Assist, and Story Session Initialization.
 */
export class StoryController extends BaseController {
  constructor(
    repository = storyRepository,
    sessionsRepo = chatSessionRepository,
    personasRepo = personaRepository,
    wikiUniverse = wikiUniverseService,
    wikiService = wikiScraperService
  ) {
    super();
    this.repository = repository;
    this.sessionsRepo = sessionsRepo;
    this.personasRepo = personasRepo;
    this.wikiUniverse = wikiUniverse;
    this.wikiService = wikiService;

    this.getStories = this.getStories.bind(this);
    this.getStory = this.getStory.bind(this);
    this.createStory = this.createStory.bind(this);
    this.updateStory = this.updateStory.bind(this);
    this.deleteStory = this.deleteStory.bind(this);
    this.toggleLikeStory = this.toggleLikeStory.bind(this);
    this.discoverWikiUniverse = this.discoverWikiUniverse.bind(this);
    this.compileWikiUniverse = this.compileWikiUniverse.bind(this);
    this.applyCanonOverrides = this.applyCanonOverrides.bind(this);
    this.assistOriginalStory = this.assistOriginalStory.bind(this);
    this.createStorySession = this.createStorySession.bind(this);
  }

  async getStories(req, res) {
    try {
      const { origin = '', q = '', mine = '', sort, limit, offset } = req.query || {};
      const isMine = String(mine).toLowerCase() === 'true';

      if (isMine) {
        if (!req.user?.id) {
          return this.sendError(res, 'Authentication required to view your stories', 401);
        }
        const stories = await this.repository.findAllFiltered({
          origin: origin === 'wiki' || origin === 'original' ? origin : null,
          q: typeof q === 'string' ? q : '',
          mine: true,
          viewerUserId: req.user.id,
          isAdmin: req.user.role === 'admin',
          sort,
          limit,
          offset
        });
        return this.sendJson(res, { stories });
      }

      const stories = await this.repository.findAllFiltered({
        origin: origin === 'wiki' || origin === 'original' ? origin : null,
        q: typeof q === 'string' ? q : '',
        mine: false,
        viewerUserId: null,
        isAdmin: false,
        sort,
        limit,
        offset
      });
      return this.sendJson(res, { stories });
    } catch (error) {
      return this.handleError(res, error, 'Failed to list stories');
    }
  }

  async getStory(req, res) {
    try {
      const story = await this.repository.findById(req.params.id);
      if (!story) {
        throw new NotFoundError('Story not found');
      }
      if (story.visibility === 'draft') {
        if (!req.user?.id) {
          return this.sendError(res, 'Authentication required to access this draft story', 401);
        }
        if (!story.canModify(req.user)) {
          return this.sendError(res, 'You do not have permission to view this draft story', 403);
        }
      }
      return this.sendJson(res, { story: story.toJSON() });
    } catch (error) {
      return this.handleError(res, error, 'Failed to load story');
    }
  }

  async createStory(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to create a story', 401);
      }

      const body = req.body || {};
      const coverImage = typeof body.coverImage === 'string' ? body.coverImage.trim() : '';
      if (coverImage && !isSafeImageRef(coverImage)) {
        throw new ValidationError('Invalid cover image format', 'coverImage');
      }

      const storyId = `story_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const creatorHandle = req.user.username ? `@${req.user.username}` : '@you';
      const cast = validateAndBuildCast(body.cast, storyId) || [];
      const lorebooks = validateAndBuildLorebooks(body.lorebooks, storyId) || [];
      const canonOverrides = body.canonOverrides !== undefined ? sanitizeOverrides(body.canonOverrides) : [];

      const story = new Story({
        id: storyId,
        originType: body.originType,
        title: body.title,
        tagline: body.tagline,
        coverImage,
        wikiSourceUrl: body.wikiSourceUrl,
        genreTags: body.genreTags,
        worldPremise: body.worldPremise,
        worldRules: body.worldRules,
        toneStyle: body.toneStyle,
        arcs: body.arcs,
        eventDeck: body.eventDeck,
        canonOverrides,
        startingHooks: body.startingHooks,
        visibility: body.visibility || 'public',
        creator: creatorHandle,
        ownerUserId: req.user.id,
        interactions: 0,
        likes: 0
      });

      story.validate();
      const saved = await this.repository.saveStoryWithAssets(story, cast, lorebooks);
      return this.sendJson(res, { story: saved.toJSON() }, 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to create story');
    }
  }

  async updateStory(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to update a story', 401);
      }

      const story = await this.repository.findById(req.params.id);
      if (!story) {
        throw new NotFoundError('Story not found');
      }
      if (!story.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to edit this story', 403);
      }

      const body = req.body || {};
      if (body.coverImage !== undefined) {
        const nextCover = typeof body.coverImage === 'string' ? body.coverImage.trim() : '';
        if (nextCover && !isSafeImageRef(nextCover)) {
          throw new ValidationError('Invalid cover image format', 'coverImage');
        }
        story.coverImage = nextCover;
      }

      const stringFields = ['originType', 'title', 'tagline', 'wikiSourceUrl', 'worldPremise', 'worldRules', 'toneStyle', 'visibility'];
      for (const field of stringFields) {
        if (body[field] !== undefined) {
          story[field] = String(body[field] ?? '').trim();
        }
      }

      if (body.genreTags !== undefined) {
        if (!Array.isArray(body.genreTags)) {
          throw new ValidationError('genreTags must be an array', 'genreTags');
        }
        story.genreTags = body.genreTags.map(t => String(t || '').trim()).filter(Boolean);
        if (story.genreTags.length === 0) story.genreTags = ['Roleplay'];
      }
      if (body.arcs !== undefined) {
        if (!Array.isArray(body.arcs)) throw new ValidationError('arcs must be an array', 'arcs');
        story.arcs = body.arcs;
      }
      if (body.eventDeck !== undefined) {
        if (!Array.isArray(body.eventDeck)) throw new ValidationError('eventDeck must be an array', 'eventDeck');
        story.eventDeck = body.eventDeck;
      }
      if (body.canonOverrides !== undefined) {
        story.canonOverrides = sanitizeOverrides(body.canonOverrides);
      }
      if (body.startingHooks !== undefined) {
        if (!Array.isArray(body.startingHooks)) throw new ValidationError('startingHooks must be an array', 'startingHooks');
        story.startingHooks = body.startingHooks;
      }

      const existingCastIds = new Set((story.cast || []).map(c => c.id));
      const existingLoreIds = new Set((story.lorebooks || []).map(l => l.id));
      const nextCast = body.cast !== undefined ? validateAndBuildCast(body.cast, story.id, existingCastIds) : story.cast;
      const nextLore = body.lorebooks !== undefined ? validateAndBuildLorebooks(body.lorebooks, story.id, existingLoreIds) : story.lorebooks;

      story.validate();
      story.touch();
      const saved = await this.repository.saveStoryWithAssets(story, nextCast ?? [], nextLore ?? []);
      return this.sendJson(res, { story: saved.toJSON() });
    } catch (error) {
      return this.handleError(res, error, 'Failed to update story');
    }
  }

  async deleteStory(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to delete a story', 401);
      }
      const story = await this.repository.findById(req.params.id);
      if (!story) {
        throw new NotFoundError('Story not found');
      }
      if (!story.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to delete this story', 403);
      }
      await this.repository.deleteById(story.id);
      return this.sendJson(res, { deleted: true, id: story.id });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete story');
    }
  }

  async toggleLikeStory(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to like a story', 401);
      }
      const story = await this.repository.findById(req.params.id);
      if (!story || (story.visibility === 'draft' && !story.canModify(req.user))) {
        throw new NotFoundError('Story not found');
      }
      const hasExplicit = req.body && typeof req.body.liked === 'boolean';
      const allowDraft = story.canModify(req.user);
      const result = await this.repository.toggleUserLikeAtomic(
        req.params.id,
        req.user.id,
        hasExplicit ? req.body.liked : null,
        null,
        { allowDraft }
      );
      if (!result) {
        throw new NotFoundError('Story not found');
      }
      return this.sendJson(res, {
        liked: Boolean(result.liked ?? result.isLiked),
        isLiked: Boolean(result.isLiked ?? result.liked),
        likes: Number(result.likes ?? 0)
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to like story');
    }
  }

  async discoverWikiUniverse(req, res) {
    try {
      const { url } = req.body || {};
      this.wikiService.validateUrl(url);
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to discover wiki universes', 401);
      }
      const manifest = await this.wikiUniverse.discoverUniverse(url);
      return this.sendJson(res, manifest);
    } catch (error) {
      return this.handleError(res, error, 'Failed to discover wiki universe');
    }
  }

  async compileWikiUniverse(req, res) {
    const sse = createSseStreamWriter(res);
    const controller = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };

    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to compile wiki universes', 401);
      }
      const {
        sourceUrl,
        siteOrigin,
        selectedCastTitles = [],
        selectedArcTitles = [],
        selectedLoreTitles = [],
        fallbackSinglePage = false,
        title = ''
      } = req.body || {};

      this.wikiService.validateUrl(sourceUrl);
      if (siteOrigin) {
        this.wikiService.validateUrl(siteOrigin);
      }
      if (!Array.isArray(selectedCastTitles) || !Array.isArray(selectedArcTitles) || !Array.isArray(selectedLoreTitles)) {
        throw new ValidationError('Selected candidate title lists must be arrays', 'selectedCastTitles');
      }

      req.on?.('aborted', onDisconnect);
      res.on?.('close', onDisconnect);
      sse.start();

      const draft = await this.wikiUniverse.compileUniverse(
        {
          sourceUrl,
          siteOrigin,
          selectedCastTitles,
          selectedArcTitles,
          selectedLoreTitles,
          fallbackSinglePage: Boolean(fallbackSinglePage),
          title: typeof title === 'string' ? title : ''
        },
        {
          signal: controller.signal,
          onProgress: (ev) => sse.writeEvent(ev)
        }
      );

      sse.writeEvent({ done: true, draft });
      return sse.end();
    } catch (error) {
      if (res.headersSent) {
        const isClientErr = error instanceof ValidationError || (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500);
        sse.writeEvent({ error: isClientErr ? error.message : 'Failed to compile wiki universe' });
        return sse.end();
      }
      return this.handleError(res, error, 'Failed to compile wiki universe');
    } finally {
      req.off?.('aborted', onDisconnect);
      res.off?.('close', onDisconnect);
      sse.cleanup();
    }
  }

  async applyCanonOverrides(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to apply canon overrides', 401);
      }
      const { draft, canonOverrides } = req.body || {};
      const result = await this.wikiUniverse.applyCanonOverrides({ draft, canonOverrides });
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to apply canon overrides');
    }
  }

  async assistOriginalStory(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required for story co-author assist', 401);
      }
      const { step, context = {} } = req.body || {};
      const result = await this.wikiUniverse.assistOriginalStory({ step, context });
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to generate story assist');
    }
  }

  async createStorySession(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to start a story session', 401);
      }

      const story = await this.repository.findById(req.params.id);
      if (!story) {
        throw new NotFoundError('Story not found');
      }
      if (story.visibility === 'draft' && !story.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to play this draft story', 403);
      }

      const body = req.body || {};
      const playerRoleType = body.playerRoleType || 'oc';
      if (!ALLOWED_PLAYER_ROLE_TYPES.has(playerRoleType)) {
        throw new ValidationError(`Invalid playerRoleType: ${playerRoleType}`, 'playerRoleType');
      }

      let canonCastMember = null;
      if (playerRoleType === 'canon') {
        const canonCastId = String(body.canonCastId || '').trim();
        const cast = story.cast || [];
        const markedPlayable = cast.filter(member => member.isPlayableCanon);
        // Older stories without any playable marks exposed their entire cast.
        const playable = markedPlayable.length ? markedPlayable : cast;
        canonCastMember = playable.find(member => member.id === canonCastId) || null;
        if (!canonCastMember) {
          throw new ValidationError('Choose a playable canon character from this story', 'canonCastId');
        }
      }

      const canonStrictness = body.canonStrictness || 'butterfly';
      if (!ALLOWED_CANON_STRICTNESS.has(canonStrictness)) {
        throw new ValidationError(`Invalid canonStrictness: ${canonStrictness}`, 'canonStrictness');
      }

      const rawHookIndex = body.openingHookIndex === undefined ? 0 : Number(body.openingHookIndex);
      if (!Number.isInteger(rawHookIndex) || rawHookIndex < 0) {
        throw new ValidationError('openingHookIndex must be a non-negative integer', 'openingHookIndex');
      }

      const sessionOverrides = body.sessionOverrides !== undefined ? sanitizeOverrides(body.sessionOverrides) : [];
      const rawProvider = body.provider ? normalizeProviderName(body.provider) : (config.AI_PROVIDER || 'gemini');
      const provider = enforceProviderAccess(rawProvider, req.user);

      let activePersona = null;
      if (body.personaId) {
        activePersona = await this.personasRepo.findById(body.personaId, req.user.id);
      }
      if (!activePersona) {
        activePersona = await this.personasRepo.findDefault(req.user.id);
      }

      const arcs = Array.isArray(story.arcs) ? story.arcs : [];
      const startingArc = body.startingArcId
        ? arcs.find(a => a.id === body.startingArcId || a.title === body.startingArcId) || arcs[0] || null
        : arcs[0] || null;
      const hooks = Array.isArray(story.startingHooks) ? story.startingHooks : [];
      const openingHook = hooks[rawHookIndex] || hooks[0] || null;

      const desiredNames = Array.isArray(openingHook?.activeCastNames) && openingHook.activeCastNames.length > 0
        ? openingHook.activeCastNames
        : (Array.isArray(startingArc?.activeCastNames) && startingArc.activeCastNames.length > 0
          ? startingArc.activeCastNames
          : (story.cast || []).slice(0, 3).map(c => c.name));

      const castList = Array.isArray(story.cast) ? story.cast : [];
      const presentCast = castList.filter(c => desiredNames.includes(c.name) && (!canonCastMember || c.id !== canonCastMember.id));
      const finalPresent = presentCast.length > 0
        ? presentCast
        : castList.filter(c => !canonCastMember || c.id !== canonCastMember.id).slice(0, 3);

      const npcRelations = {};
      for (const member of castList) {
        if (canonCastMember && member.id === canonCastMember.id) continue;
        npcRelations[member.id] = {
          name: member.name,
          trust: 0,
          affinity: 0,
          disposition: 'Neutral'
        };
      }

      const openingText = String(
        openingHook?.openingScene ||
        startingArc?.startingScene ||
        story.worldPremise ||
        `Welcome to ${story.title}. The story begins.`
      ).trim();

      const storyConfig = {
        startingArcId: startingArc?.id || null,
        playerRoleType,
        canonCastId: canonCastMember?.id || null,
        canonStrictness,
        openingHookIndex: rawHookIndex,
        sessionOverrides
      };

      const session = new ChatSession({
        userId: req.user.id,
        characterId: null,
        mode: 'story',
        storyId: story.id,
        storyConfig,
        personaId: activePersona?.id || 'persona_default',
        title: story.title,
        provider,
        narrativeState: {
          story: {
            turnIndex: 0,
            turnsSinceLastBeat: 0,
            location: startingArc?.title || openingHook?.title || 'Opening Scene',
            timeLabel: 'Scene 1',
            arcId: startingArc?.id || null,
            arcTitle: startingArc?.title || '',
            presentCastIds: finalPresent.map(c => c.id),
            presentCastNames: finalPresent.map(c => c.name),
            activeEvents: [],
            npcRelations,
            loreCooldowns: {},
            npcCooldowns: {},
            canonDivergence: sessionOverrides.length > 0 || story.canonOverrides.length > 0 ? 15 : 0,
            tensionLevel: 20,
            triggeredMilestones: [],
            lastBeat: null
          }
        }
      });

      const openingMsg = session.addMessage(new ChatMessage({
        role: 'model',
        content: openingText,
        position: 0,
        metadata: {
          speakers: [],
          directorBeat: null
        }
      }));

      await this.sessionsRepo.save(session, null, {
        events: [{
          kind: 'initial',
          position: 0,
          messageId: openingMsg.id,
          before: session.snapshotState(),
          after: session.snapshotState()
        }]
      });

      this.repository.incrementInteractions(story.id).catch(() => {});

      return this.sendJson(res, {
        session: session.toJSON(),
        story: story.toJSON()
      }, 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to create story session');
    }
  }
}

export const storyController = new StoryController();

export const {
  getStories,
  getStory,
  createStory,
  updateStory,
  deleteStory,
  toggleLikeStory,
  discoverWikiUniverse,
  compileWikiUniverse,
  applyCanonOverrides,
  assistOriginalStory,
  createStorySession
} = storyController;
