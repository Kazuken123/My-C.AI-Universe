import { UserPersona } from '../../models/UserPersona.js';

/**
 * Create and persist a default starter persona for a user account.
 *
 * @param {Object} personaRepo
 * @param {Object} user
 * @param {{ fallbackName?: string }} [options]
 * @returns {Promise<UserPersona>}
 */
export async function createStarterPersona(personaRepo, user, { fallbackName = 'Adventurer' } = {}) {
  const starterPersona = new UserPersona({
    userId: user.id,
    name: user.displayName || fallbackName,
    avatar: '🌟',
    description: `Default roleplay identity for @${user.username}. Customize or create more in Personas!`,
    isDefault: true
  });
  await personaRepo.save(starterPersona, user.id);
  return starterPersona;
}
