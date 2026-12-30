import { BaseController } from './BaseController.js';
import { UserPersona } from '../models/UserPersona.js';
import { personaRepository } from '../repositories/index.js';
import { ValidationError, NotFoundError } from '../core/errors.js';

function validateOptionalPersonaFields({ avatar, description, isDefault }) {
  if (description !== undefined && (typeof description !== 'string' || description.length > 2000)) {
    throw new ValidationError('Persona description must be a string of at most 2000 characters', 'description');
  }
  if (avatar !== undefined && (typeof avatar !== 'string' || avatar.length > 100000)) {
    throw new ValidationError('Persona avatar must be a string of at most 100000 characters', 'avatar');
  }
  if (isDefault !== undefined && typeof isDefault !== 'boolean') {
    throw new ValidationError('Persona isDefault must be a boolean', 'isDefault');
  }
}

/**
 * PersonaController Class (extends BaseController)
 * Handles HTTP requests for UserPersona CRUD and active roleplay persona selection.
 */
export class PersonaController extends BaseController {
  constructor(repository = personaRepository) {
    super();
    this.repository = repository;

    this.getPersonas = this.getPersonas.bind(this);
    this.createPersona = this.createPersona.bind(this);
    this.updatePersona = this.updatePersona.bind(this);
    this.deletePersona = this.deletePersona.bind(this);
  }

  async getPersonas(req, res) {
    try {
      const userId = req.user ? req.user.id : null;
      let personas = await this.repository.findAll(userId);
      // If user is guest and has no personas, fall back to global seeded personas
      if (personas.length === 0 && !userId) {
        personas = await this.repository.findAll(null);
      }
      return this.sendJson(res, personas.map(p => p.toJSON()));
    } catch (error) {
      return this.handleError(res, error, 'Failed to load personas');
    }
  }

  async createPersona(req, res) {
    try {
      const { name, avatar, description, isDefault } = req.body || {};
      if (!name || typeof name !== 'string' || !name.trim()) {
        throw new ValidationError('Persona name is required', 'name');
      }
      if (name.length > 100) {
        throw new ValidationError('Persona name must be 1-100 characters', 'name');
      }
      const userId = req.user ? req.user.id : null;
      if (!userId) {
        return this.sendError(res, 'Authentication required to create persona.', 401);
      }

      validateOptionalPersonaFields({ avatar, description, isDefault });
      const currentPersonas = await this.repository.findAll(userId);
      const persona = new UserPersona({
        userId,
        name: name.trim(),
        avatar,
        description: description ? description.trim() : '',
        isDefault: isDefault === true || currentPersonas.length === 0
      });
      await this.repository.save(persona, userId);
      return this.sendJson(res, persona.toJSON(), 201);
    } catch (error) {
      return this.handleError(res, error, 'Failed to create persona');
    }
  }

  async updatePersona(req, res) {
    try {
      const userId = req.user ? req.user.id : null;
      if (!userId) {
        return this.sendError(res, 'Authentication required to update persona.', 401);
      }
      const persona = await this.repository.findById(req.params.id);
      if (!persona) {
        throw new NotFoundError('Persona not found');
      }

      if (persona.userId !== userId && !req.user?.isAdmin?.()) {
        return this.sendError(res, 'You do not have permission to edit this persona.', 403);
      }

      const { name, avatar, description, isDefault } = req.body || {};
      if ([name, avatar, description, isDefault].every((value) => value === undefined)) {
        throw new ValidationError('Provide at least one persona field');
      }
      if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 100)) {
        throw new ValidationError('Persona name must be 1-100 characters', 'name');
      }
      validateOptionalPersonaFields({ avatar, description, isDefault });
      if (name !== undefined) persona.name = name.trim();
      if (avatar !== undefined && avatar.trim()) persona.avatar = avatar.trim();
      if (description !== undefined) persona.description = description.trim();
      if (isDefault === true) persona.activate();
      else persona.touch();

      await this.repository.save(persona, persona.userId);
      return this.sendJson(res, persona.toJSON());
    } catch (error) {
      return this.handleError(res, error, 'Failed to update persona');
    }
  }

  async deletePersona(req, res) {
    try {
      const userId = req.user ? req.user.id : null;
      if (!userId) {
        return this.sendError(res, 'Authentication required to delete persona.', 401);
      }

      const target = await this.repository.findById(req.params.id);
      if (!target) {
        throw new NotFoundError('Persona not found');
      }

      // Enforce ownership check (owner or admin)
      if (target.userId !== userId && !req.user?.isAdmin()) {
        return this.sendError(res, 'You do not have permission to delete this persona.', 403);
      }

      const ownerUserId = target.userId;
      const personas = await this.repository.findAll(ownerUserId);
      if (personas.length <= 1) {
        throw new ValidationError('Cannot delete the last remaining persona of this user');
      }

      await this.repository.deleteById(req.params.id);

      if (target.isDefault) {
        const remaining = await this.repository.findAll(ownerUserId);
        if (remaining.length > 0) {
          remaining[0].activate();
          await this.repository.save(remaining[0], ownerUserId);
        }
      }

      return this.sendJson(res, { success: true, deletedId: req.params.id });
    } catch (error) {
      return this.handleError(res, error, 'Failed to delete persona');
    }
  }
}

export const personaController = new PersonaController();

export const {
  getPersonas,
  createPersona,
  updatePersona,
  deletePersona
} = personaController;
