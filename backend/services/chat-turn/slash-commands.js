import { ForbiddenError, ValidationError } from '../../core/errors.js';

/**
 * Intercept and execute `/update field: value` character editing command when present.
 * Returns `{ response, characterUpdated }` if handled, or `null` for normal chat turns.
 */
export async function tryHandleCharacterSlashCommand({ character, user, message, charsRepo }) {
  if (!message || !message.trim().startsWith('/update ')) {
    return null;
  }

  if (!character.canModify(user)) {
    throw new ForbiddenError('Only the character creator or an admin can modify this character via /update');
  }

  const updateCmd = message.trim().substring(8).trim();
  const colonIdx = updateCmd.indexOf(':');
  if (!updateCmd || colonIdx === -1) {
    throw new ValidationError('Invalid update command. Use format: /update field: value');
  }

  const field = updateCmd.substring(0, colonIdx).trim();
  const value = updateCmd.substring(colonIdx + 1).trim();
  const feedback = character.applyFieldUpdate(field, value);
  await charsRepo.save(character);
  return { response: feedback, characterUpdated: character.toJSON() };
}
