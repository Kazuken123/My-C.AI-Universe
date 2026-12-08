import { config } from '../config/index.js';
import { ValidationError } from './errors.js';

export const ALLOWED_PROVIDERS = ['gemini', 'ollama', 'modal_gemma', 'colab_glm'];

export function enforceProviderAccess(provider, user = null) {
  if (provider === 'colab_glm' && user?.role !== 'admin') {
    return 'gemini';
  }
  return provider;
}

export function normalizeProvider(provider = config.AI_PROVIDER || 'gemini', allowed = ALLOWED_PROVIDERS) {
  if (typeof provider !== 'string' || !allowed.includes(provider.trim().toLowerCase())) {
    throw new ValidationError(`Provider must be one of: ${allowed.join(', ')}`, 'provider');
  }
  return provider.trim().toLowerCase();
}

export function resolveStoredProvider(storedProvider, fallback = config.AI_PROVIDER || 'gemini', allowed = ALLOWED_PROVIDERS) {
  if (typeof storedProvider === 'string' && allowed.includes(storedProvider.trim().toLowerCase())) {
    return storedProvider.trim().toLowerCase();
  }
  if (typeof fallback === 'string' && allowed.includes(fallback.trim().toLowerCase())) {
    return fallback.trim().toLowerCase();
  }
  return allowed[0];
}

export function isKanaArima(character) {
  if (!character || character.mode === 'story') return false;
  const id = String(character.id || character._id || '').trim();
  const name = String(character.name || '').toLowerCase().trim();
  return id === '1766394139616' || name.includes('kana');
}

export function hasValidModalEndpoint() {
  const endpoint = process.env.MODAL_GEMMA_ENDPOINT || process.env.MODAL_ENDPOINT_URL || process.env.MODAL_GEMMA_URL;
  if (!endpoint || typeof endpoint !== 'string') return false;
  const trimmed = endpoint.trim();
  return trimmed.length > 0 && !trimmed.includes('your-workspace');
}

export function resolveProviderForCharacter(character, requestedProvider, allowed = ALLOWED_PROVIDERS) {
  let normalizedRequested;
  if (requestedProvider !== undefined) {
    normalizedRequested = normalizeProvider(requestedProvider, allowed);
  }

  if (character?.mode !== 'story' && isKanaArima(character)) {
    if (hasValidModalEndpoint()) {
      if (normalizedRequested === 'ollama' || normalizedRequested === 'colab_glm') {
        return normalizedRequested;
      }
      return 'modal_gemma';
    }
    return (normalizedRequested && normalizedRequested !== 'modal_gemma') ? normalizedRequested : 'gemini';
  }

  if (normalizedRequested) {
    return normalizedRequested;
  }
  return 'gemini';
}
