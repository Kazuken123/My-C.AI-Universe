import { BaseController } from './BaseController.js';
import { Character } from '../models/Character.js';
import { characterRepository } from '../repositories/index.js';
import { wikiScraperService } from '../services/wiki.service.js';
import { memoryService } from '../services/memory.service.js';
import { geminiProvider } from '../ai/providers/index.js';
import { imageGenerationService } from '../services/image-generation.service.js';
import { seoHtmlService } from '../services/seo-html.service.js';
import { ValidationError, NotFoundError } from '../core/errors.js';
import { isSafeImageRef } from '../../shared/domain/image-ref.js';

/**
 * CharacterController Class (extends BaseController)
 * Handles HTTP requests for Character CRUD, Likes, Wiki Extraction, and AI Character Generation.
 */
export class CharacterController extends BaseController {
  constructor(
    repository = characterRepository,
    wikiService = wikiScraperService,
    memService = memoryService,
    aiGenerator = geminiProvider,
    imageGenerator = imageGenerationService
  ) {
    super();
    this.repository = repository;
    this.wikiService = wikiService;
    this.memoryService = memService;
    this.aiGenerator = aiGenerator;
    this.imageGenerator = imageGenerator;

    // Bind route handlers to instance
    this.createCharacter = this.createCharacter.bind(this);
    this.getCharacters = this.getCharacters.bind(this);
    this.getCharacter = this.getCharacter.bind(this);
    this.updateCharacter = this.updateCharacter.bind(this);
    this.deleteCharacter = this.deleteCharacter.bind(this);
    this.toggleLikeCharacter = this.toggleLikeCharacter.bind(this);
    this.parseWikiPreview = this.parseWikiPreview.bind(this);
    this.generateCharacterAI = this.generateCharacterAI.bind(this);
    this.generateCharacterImage = this.generateCharacterImage.bind(this);
    this.generateCharacterExpressions = this.generateCharacterExpressions.bind(this);
  }

  async createCharacter(req, res) {
    try {
      const { name, wiki, tagline, avatar } = req.body || {};
      if ((!name || typeof name !== 'string' || !name.trim()) && !wiki) {
        throw new ValidationError('Character name or Wiki URL is required', 'name');
      }
      if (name && name.length > 100) {
        throw new ValidationError('Character name must not exceed 100 characters', 'name');
      }
      if (tagline && tagline.length > 300) {
        throw new ValidationError('Character tagline must not exceed 300 characters', 'tagline');
      }
      if (wiki && typeof wiki === 'string' && wiki.trim()) {
        if (!/^https?:\/\//i.test(wiki.trim())) {
          throw new ValidationError('Wiki URL must start with http:// or https://', 'wiki');
        }
      }
      if (avatar && typeof avatar === 'string' && !isSafeImageRef(avatar.trim())) {
        throw new ValidationError('Invalid avatar image format', 'avatar');
      }
      const expressions = req.body?.expressions !== undefined
        ? Character.sanitizeExpressions(req.body.expressions, { strict: true })
        : {};

      if (!req.user || !req.user.id) {
        return this.sendError(res, 'Authentication required to create a character', 401);
      }

      let wikiData = {};
      if (wiki && wiki.trim()) {
        wikiData = await this.wikiService.parse(wiki.trim());
      }

      let creatorHandle = '';
      if (req.user && req.user.username) {
        creatorHandle = `@${req.user.username}`;
      } else {
        creatorHandle = '@community';
      }

      // Explicitly construct character without mass-assigning req.body
      const character = new Character({
        id: crypto.randomUUID(),
        creator: creatorHandle,
        ownerUserId: req.user.id,
        name: (name && name.trim()) || wikiData.name || 'Unnamed Character',
        tagline: (tagline && tagline.trim()) || wikiData.tagline || 'AI Roleplay Character',
        avatar: (avatar && avatar.trim()) || wikiData.avatar || '',
        expressions,
        greeting: (req.body.greeting && req.body.greeting.trim()) || wikiData.greeting || '',
        personality: (req.body.personality && req.body.personality.trim()) || wikiData.personality || '',
        appearance: (req.body.appearance && req.body.appearance.trim()) || wikiData.appearance || '',
        abilities: (req.body.abilities && req.body.abilities.trim()) || wikiData.abilities || '',
        background: (req.body.background && req.body.background.trim()) || wikiData.background || '',
        speaking_style: (req.body.speaking_style && req.body.speaking_style.trim()) || (req.body.speakingStyle && req.body.speakingStyle.trim()) || wikiData.speaking_style || '',
        example_dialogues: (req.body.example_dialogues && req.body.example_dialogues.trim()) || (req.body.exampleDialogues && req.body.exampleDialogues.trim()) || '',
        initial_memory: (req.body.initial_memory && req.body.initial_memory.trim()) || (req.body.initialMemory && req.body.initialMemory.trim()) || wikiData.initial_memory || '',
        initial_affinity: req.body.initial_affinity ?? req.body.initialAffinity,
        initial_relationship_stage: req.body.initial_relationship_stage || req.body.initialRelationshipStage,
        relationship_dynamic: (req.body.relationship_dynamic && req.body.relationship_dynamic.trim()) || (req.body.relationshipDynamic && req.body.relationshipDynamic.trim()) || '',
        voiceProvider: req.body.voice_provider ?? req.body.voiceProvider,
        voiceId: req.body.voice_id ?? req.body.voiceId,
        voiceName: req.body.voice_name ?? req.body.voiceName,
        categories: Array.isArray(req.body.categories) && req.body.categories.length > 0 ? req.body.categories : ['Roleplay', 'Original'],
        wiki: (wiki && wiki.trim()) || '',
        wikiUrl: wikiData.wikiUrl || (wiki && wiki.trim()) || '',
        interactions: 0,
        likes: 0,
        isLiked: false
      });

      character.validate();
      character.recompilePrompt();
      await this.repository.save(character);

      if (character.initial_memory) {
        await this.memoryService.addMemory(character.initial_memory, character.id, 'wiki');
      }

      seoHtmlService.invalidateCharacter(character.id);
      return this.sendJson(res, character.toJSON(), 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to create character');
    }
  }

  async getCharacters(req, res) {
    try {
      const { search, category, sort, limit, offset, view } = req.query;
      const normalizedView = view === 'full' ? 'full' : 'summary';
      const characters = await this.repository.findAllFiltered({
        search,
        category,
        sort,
        limit,
        offset,
        view: normalizedView
      });
      if (normalizedView === 'full') {
        return this.sendJson(res, characters.map(c => (typeof c.toJSON === 'function' ? c.toJSON() : c)));
      }
      return this.sendJson(res, characters);
    } catch (error) {
      return this.handleError(res, error, 'Failed to load characters');
    }
  }

  async getCharacter(req, res) {
    try {
      const character = await this.repository.findById(req.params.id);
      if (!character) {
        throw new NotFoundError('Character not found');
      }
      return this.sendJson(res, character.toJSON());
    } catch (error) {
      return this.handleError(res, error, 'Failed to load character');
    }
  }

  async updateCharacter(req, res) {
    try {
      const character = await this.repository.findById(req.params.id);
      if (!character) {
        throw new NotFoundError('Character not found');
      }

      // Enforce centralized domain authorization check
      if (!character.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to edit this character.', 403);
      }

      const updatableFields = [
        'name', 'tagline', 'avatar', 'greeting', 'personality',
        'appearance', 'abilities', 'background', 'speaking_style',
        'example_dialogues', 'initial_memory', 'wiki', 'categories',
        'initial_affinity', 'initialAffinity',
        'initial_relationship_stage', 'initialRelationshipStage',
        'relationship_dynamic', 'relationshipDynamic',
        'voice_provider', 'voiceProvider',
        'voice_id', 'voiceId',
        'voice_name', 'voiceName',
        'expressions'
      ];

      for (const field of updatableFields) {
        if (req.body[field] !== undefined) {
          if (field === 'expressions') {
            character.expressions = Character.sanitizeExpressions(req.body.expressions, { strict: true });
          } else if (field === 'categories' && Array.isArray(req.body[field])) {
            character.categories = req.body[field].map(c => String(c).slice(0, 50));
          } else if (field === 'initial_affinity' || field === 'initialAffinity') {
            character.initialAffinity = Math.max(-100, Math.min(100, Number(req.body[field]) || 0));
          } else if (typeof req.body[field] === 'string') {
            const val = req.body[field].trim();
            if (field === 'wiki' && val && !/^https?:\/\//i.test(val)) {
              throw new ValidationError('Wiki URL must start with http:// or https://', 'wiki');
            }
            if (field === 'avatar' && val && !isSafeImageRef(val)) {
              throw new ValidationError('Invalid avatar image format', 'avatar');
            }
            character[field] = val;
          }
        }
      }

      character.validate();
      character.recompilePrompt();
      await this.repository.save(character);
      seoHtmlService.invalidateCharacter(character.id);

      return this.sendJson(res, character.toJSON());
    } catch (error) {
      return this.handleError(res, error, 'Failed to update character');
    }
  }

  async deleteCharacter(req, res) {
    try {
      const character = await this.repository.findById(req.params.id);
      if (!character) {
        throw new NotFoundError('Character not found');
      }

      // Enforce centralized domain authorization check
      if (!character.canModify(req.user)) {
        return this.sendError(res, 'You do not have permission to delete this character.', 403);
      }

      await this.repository.deleteById(req.params.id);
      seoHtmlService.invalidateCharacter(req.params.id);
      return this.sendJson(res, { success: true, deletedId: req.params.id });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete character');
    }
  }

  async toggleLikeCharacter(req, res) {
    try {
      if (!req.user?.id) {
        return this.sendError(res, 'Authentication required to like a character', 401);
      }
      const result = await this.repository.toggleLikeAtomic(req.params.id);
      if (!result) {
        throw new NotFoundError('Character not found');
      }
      seoHtmlService.invalidateCharacter(req.params.id);
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to like character');
    }
  }

  async parseWikiPreview(req, res) {
    try {
      const { url } = req.body || {};
      if (!url) {
        throw new ValidationError('Wiki URL is required', 'url');
      }
      // Run domain and protocol SSRF validation first (throws ValidationError / 400 on bad URLs)
      this.wikiService.validateUrl(url);

      if (!req.user || !req.user.id) {
        return this.sendError(res, 'Authentication required to extract wiki lore', 401);
      }

      const extracted = await this.wikiService.parse(url);
      return this.sendJson(res, {
        ...extracted,
        character: extracted
      });
    } catch (error) {
      return this.handleError(res, error, 'Failed to parse Wiki URL');
    }
  }

  async generateCharacterAI(req, res) {
    try {
      const { concept } = req.body || {};
      if (!concept || typeof concept !== 'string' || concept.trim().length < 3) {
        throw new ValidationError('Please provide a character concept (at least 3 characters)', 'concept');
      }
      if (concept.length > 2000) {
        throw new ValidationError('Concept prompt must not exceed 2000 characters', 'concept');
      }
      if (!req.user || !req.user.id) {
        return this.sendError(res, 'Authentication required to synthesize AI characters', 401);
      }
      const generated = await this.aiGenerator.generateCharacterProfile(concept.trim());
      generated.avatar = Character.buildDefaultAvatar(generated.name || concept);
      return this.sendJson(res, generated);
    } catch (error) {
      return this.handleError(res, error, 'Failed to generate character with AI');
    }
  }

  async #authorizeCharacterImageTarget(req, res) {
    const rawCharacterId = req.body?.characterId;
    if (rawCharacterId === undefined || rawCharacterId === null) {
      return { allowed: true, characterId: undefined };
    }
    if (typeof rawCharacterId !== 'string') {
      throw new ValidationError('Invalid characterId: must be a string', 'characterId');
    }
    const characterId = rawCharacterId.trim();
    if (!characterId) {
      return { allowed: true, characterId: undefined };
    }

    const character = await this.repository.findById(characterId);
    if (!character) {
      throw new NotFoundError('Character not found');
    }
    if (!character.canModify(req.user)) {
      this.sendError(res, 'You do not have permission to generate images for this character.', 403);
      return { allowed: false, characterId };
    }
    return { allowed: true, characterId };
  }

  async generateCharacterImage(req, res) {
    try {
      if (!req.user || !req.user.id) {
        return this.sendError(res, 'Authentication required to generate AI images', 401);
      }
      const target = await this.#authorizeCharacterImageTarget(req, res);
      if (!target.allowed) return;

      const payload = { ...(req.body || {}) };
      if (target.characterId) {
        payload.characterId = target.characterId;
      } else {
        delete payload.characterId;
      }

      const result = await this.imageGenerator.generateCharacterPortrait(payload);
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to generate character portrait');
    }
  }

  async generateCharacterExpressions(req, res) {
    try {
      if (!req.user || !req.user.id) {
        return this.sendError(res, 'Authentication required to generate character expressions', 401);
      }
      const target = await this.#authorizeCharacterImageTarget(req, res);
      if (!target.allowed) return;

      const payload = { ...(req.body || {}) };
      if (target.characterId) {
        payload.characterId = target.characterId;
      } else {
        delete payload.characterId;
      }

      const result = await this.imageGenerator.generateCharacterExpressionSet(payload);
      return this.sendJson(res, result);
    } catch (error) {
      return this.handleError(res, error, 'Failed to generate character expressions');
    }
  }
}

export const characterController = new CharacterController();

export const {
  createCharacter,
  getCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter,
  toggleLikeCharacter,
  parseWikiPreview,
  generateCharacterAI,
  generateCharacterImage,
  generateCharacterExpressions
} = characterController;
