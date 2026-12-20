import {
  getAuthToken,
  setAuthToken,
  removeAuthToken,
  syncAuthCookie,
} from './auth-token.js';
import { consumeSseStream } from './sse-stream.js';

export class ApiError extends Error {
  constructor(message, status = 500, code, field, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || status;
    this.field = field;
    this.data = data;
    Object.setPrototypeOf(this, ApiError.prototype);
  }

  static fromResponse(data, status = 500, fallbackMessage = `HTTP ${status}: Request failed`) {
    if (typeof data === 'object' && data !== null && 'error' in data) {
      const rawError = data.error;
      if (typeof rawError === 'object' && rawError !== null) {
        const message = typeof rawError.message === 'string' && rawError.message.trim()
          ? rawError.message
          : fallbackMessage;
        const code = typeof rawError.code === 'number' ? rawError.code : status;
        const field = typeof rawError.field === 'string' ? rawError.field : undefined;
        return new ApiError(message, status, code, field, data);
      }
      if (typeof rawError === 'string' && rawError.trim()) {
        return new ApiError(rawError, status, status, undefined, data);
      }
    }
    if (typeof data === 'string' && data.trim()) {
      return new ApiError(data, status, status, undefined, data);
    }
    return new ApiError(fallbackMessage, status, status, undefined, data);
  }
}

const DEFAULT_CACHE_TTL_MS = 30000;

function isChatEndpoint(url) {
  return typeof url === 'string' && (
    url.startsWith('/api/chat') ||
    url.includes('/messages') ||
    url.includes('/rewind')
  );
}

function getCacheResource(url) {
  if (typeof url !== 'string') return null;
  const queryIdx = url.indexOf('?');
  const pathname = queryIdx >= 0 ? url.slice(0, queryIdx) : url;
  if (pathname === '/api/chats') return 'chats';
  if (pathname === '/api/personas') return 'personas';
  return null;
}

function cloneCachedData(data) {
  if (data === null || typeof data !== 'object') return data;
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(data);
  }
  return data;
}

/**
 * Shared transport-agnostic API client for Web and Mobile/Desktop App builds.
 */
export class UniverseClient {
  constructor(options = {}) {
    if (typeof options === 'string') {
      options = { baseUrl: options };
    }
    this.baseUrl = String(options.baseUrl ?? '').trim().replace(/\/+$/, '');
    this._getToken = options.getToken ?? getAuthToken;
    this._setToken = options.setToken ?? setAuthToken;
    this._removeToken = options.removeToken ?? removeAuthToken;
    this._syncAuthCookie = options.syncAuthCookie ?? syncAuthCookie;
    this._onRequestStart = options.onRequestStart ?? null;
    this._onRequestEnd = options.onRequestEnd ?? null;
    this._fetch = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this._cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
      ? options.cacheTtlMs
      : DEFAULT_CACHE_TTL_MS;
    this._now = typeof options.now === 'function' ? options.now : () => Date.now();
    this._responseCache = new Map();
    this._inFlightGets = new Map();
    this._resourceGeneration = { chats: 0, personas: 0 };
    this._lastSeenToken = undefined;
    this._cacheListeners = new Set();
  }

  getToken() {
    return this._getToken();
  }

  setToken(token) {
    this._setToken(token);
    const normalized = token || '';
    if (this._lastSeenToken !== normalized) {
      this.clearCache();
      this._lastSeenToken = normalized;
    }
  }

  syncAuthCookie(token) {
    this._syncAuthCookie(token);
  }

  clearCache() {
    this._responseCache.clear();
    this._inFlightGets.clear();
    this._resourceGeneration.chats += 1;
    this._resourceGeneration.personas += 1;
  }

  invalidateCache(resource) {
    if (!resource) {
      this.clearCache();
      return;
    }
    if (resource in this._resourceGeneration) {
      this._resourceGeneration[resource] += 1;
    }
    for (const [key, entry] of this._responseCache.entries()) {
      if (entry.resource === resource) {
        this._responseCache.delete(key);
      }
    }
    for (const [key, entry] of this._inFlightGets.entries()) {
      if (entry.resource === resource) {
        this._inFlightGets.delete(key);
      }
    }
    for (const listener of this._cacheListeners) {
      try {
        listener(resource);
      } catch {
        // Ignore subscriber errors so mutations never fail
      }
    }
  }

  onCacheInvalidate(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    this._cacheListeners.add(listener);
    return () => {
      this._cacheListeners.delete(listener);
    };
  }

  async _executeRequest(url, options, token) {
    const silent = options.silent === true || isChatEndpoint(url);
    if (!silent && typeof this._onRequestStart === 'function') {
      this._onRequestStart({ url, silent });
    }
    try {
      const headers = {
        ...(token ? { Authorization: `Bearer ${token}`, 'x-auth-token': token } : {}),
        ...(options.headers || {}),
      };

      const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
      if (!isFormData && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }

      const response = await this._fetch(`${this.baseUrl}${url}`, {
        ...options,
        headers,
      });

      const contentType = response.headers?.get?.('content-type') || '';
      const isJson = contentType.includes('application/json') || !contentType;
      const data = isJson
        ? await response.json().catch(() => ({}))
        : await response.text().catch(() => '');

      if (!response.ok) {
        throw ApiError.fromResponse(data, response.status);
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const message = err instanceof Error ? err.message : 'Network request failed';
      throw new ApiError(message, 500);
    } finally {
      if (!silent && typeof this._onRequestEnd === 'function') {
        this._onRequestEnd({ url, silent });
      }
    }
  }

  async request(url, options = {}) {
    const token = options.token !== undefined ? options.token : this.getToken();
    const normalizedToken = token || '';
    if (options.token === undefined) {
      if (this._lastSeenToken !== undefined && this._lastSeenToken !== normalizedToken) {
        this.clearCache();
      }
      this._lastSeenToken = normalizedToken;
    }

    const method = String(options.method || 'GET').toUpperCase();
    const cacheResource = method === 'GET' && !options.signal && !options.bypassCache
      ? getCacheResource(url)
      : null;

    if (cacheResource) {
      const cacheKey = `${normalizedToken}::${url}`;
      const cached = this._responseCache.get(cacheKey);
      if (cached) {
        if (cached.expiresAt > this._now()) {
          return cloneCachedData(cached.data);
        }
        this._responseCache.delete(cacheKey);
      }

      const inFlight = this._inFlightGets.get(cacheKey);
      if (inFlight) {
        return cloneCachedData(await inFlight.promise);
      }

      const startGeneration = this._resourceGeneration[cacheResource] ?? 0;
      const fetchPromise = this._executeRequest(url, options, token);
      const entry = { promise: fetchPromise, resource: cacheResource };
      this._inFlightGets.set(cacheKey, entry);

      try {
        const data = await fetchPromise;
        if (
          this._cacheTtlMs > 0 &&
          (this._resourceGeneration[cacheResource] ?? 0) === startGeneration &&
          (options.token !== undefined || this._lastSeenToken === normalizedToken)
        ) {
          this._responseCache.set(cacheKey, {
            data: cloneCachedData(data),
            expiresAt: this._now() + this._cacheTtlMs,
            resource: cacheResource,
          });
        }
        return cloneCachedData(data);
      } finally {
        if (this._inFlightGets.get(cacheKey) === entry) {
          this._inFlightGets.delete(cacheKey);
        }
      }
    }

    return this._executeRequest(url, options, token);
  }

  // Authentication
  async register(payload) {
    const res = await this.request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res?.token) this.setToken(res.token);
    return res;
  }

  async login(payload) {
    const res = await this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res?.token) this.setToken(res.token);
    return res;
  }

  async socialAuth(payload) {
    const res = await this.request('/api/auth/social', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res?.token) this.setToken(res.token);
    return res;
  }

  getAuthConfig(options = {}) {
    return this.request('/api/auth/config', {
      ...options,
      method: 'GET',
      silent: true,
    });
  }

  socialLogin(payload) {
    return this.socialAuth(payload);
  }

  forgotPassword(payloadOrEmail) {
    const body = typeof payloadOrEmail === 'string' ? { email: payloadOrEmail } : payloadOrEmail;
    return this.request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  verifyResetCode(payload) {
    return this.request('/api/auth/verify-code', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  resetPassword(payload) {
    return this.request('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getMe(token) {
    return this.request('/api/auth/me', { method: 'GET', token });
  }

  updateProfile(payload) {
    return this.request('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  updatePreferences(preferences) {
    return this.request('/api/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify({ preferences }),
    });
  }

  uploadAvatar(imageData) {
    return this.request('/api/auth/upload-avatar', {
      method: 'POST',
      body: JSON.stringify({ image: imageData }),
    });
  }

  async getCurrentUser() {
    const token = this.getToken();
    if (!token) return null;
    try {
      const data = await this.getMe();
      if (data?.user) {
        this.syncAuthCookie(token);
        return data.user;
      }
      return null;
    } catch {
      return null;
    }
  }

  async logout() {
    try {
      return await this.request('/api/auth/logout', { method: 'POST' });
    } catch {
      return {};
    } finally {
      this._removeToken();
      this.clearCache();
      this._lastSeenToken = '';
    }
  }

  // Health
  getHealth(options = {}) {
    return this.request('/api/health', { silent: true, ...options });
  }

  getPing() {
    return this.request('/api/system/ping', { silent: true });
  }

  // Characters
  getCharacters(params = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.sort) qs.set('sort', params.sort);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.view) qs.set('view', params.view);
    const queryStr = qs.toString();
    return this.request(`/api/characters${queryStr ? `?${queryStr}` : ''}`);
  }

  getCharacter(id) {
    return this.request(`/api/character/${encodeURIComponent(id)}`);
  }

  createCharacter(payload) {
    return this.request('/api/character', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateCharacter(id, payload) {
    return this.request(`/api/character/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  deleteCharacter(id) {
    return this.request(`/api/character/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  toggleLike(id) {
    return this.request(`/api/character/${encodeURIComponent(id)}/like`, {
      method: 'POST',
    });
  }

  parseWikiPreview(url) {
    return this.request('/api/character/parse-wiki', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  }

  parseWiki(url) {
    return this.parseWikiPreview(url);
  }

  generateCharacterAI(concept) {
    return this.request('/api/character/generate', {
      method: 'POST',
      body: JSON.stringify({ concept }),
    });
  }

  generateCharacter(concept) {
    return this.generateCharacterAI(concept);
  }

  generateCharacterImage(payload) {
    return this.request('/api/character/generate-image', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  }

  generateCharacterExpressions(payload) {
    return this.request('/api/character/generate-expressions', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  }

  // Stories (Wiki Universe & Original Story Mode)
  getStories(params = {}) {
    const qs = new URLSearchParams();
    if (params.origin && String(params.origin).toLowerCase() !== 'all') {
      qs.set('origin', params.origin);
    }
    const q = params.q ?? params.search;
    if (q) qs.set('q', q);
    if (params.mine) qs.set('mine', 'true');
    if (params.sort) qs.set('sort', params.sort);
    const queryStr = qs.toString();
    return this.request(`/api/stories${queryStr ? `?${queryStr}` : ''}`);
  }

  getStory(id) {
    return this.request(`/api/stories/${encodeURIComponent(id)}`);
  }

  createStory(payload) {
    return this.request('/api/stories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateStory(id, payload) {
    return this.request(`/api/stories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  deleteStory(id) {
    return this.request(`/api/stories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  toggleStoryLike(id, options = {}) {
    return this.request(`/api/stories/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      silent: true,
      ...options,
    });
  }

  discoverWikiUniverse(urlOrPayload) {
    const body = typeof urlOrPayload === 'string' ? { url: urlOrPayload } : (urlOrPayload || {});
    return this.request('/api/stories/wiki/discover', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async compileWikiUniverseStream(payload, onProgressOrCallbacks, onDone, options = {}) {
    const isCbObj = Boolean(onProgressOrCallbacks && typeof onProgressOrCallbacks === 'object');
    const cbOpts = isCbObj ? onProgressOrCallbacks : (options || {});
    const onProgress = isCbObj ? cbOpts.onProgress : onProgressOrCallbacks;
    const finalOnDone = isCbObj ? (cbOpts.onDone ?? onDone) : onDone;
    const abortController = cbOpts.abortController || new AbortController();
    const token = this.getToken();
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}`, 'x-auth-token': token } : {}),
    };

    const response = await this._fetch(`${this.baseUrl}/api/stories/wiki/compile`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw ApiError.fromResponse(data, response.status, `HTTP ${response.status}: Wiki compile stream failed`);
    }

    await consumeSseStream(response, {
      onProgress,
      onDone: finalOnDone,
      onError: cbOpts.onError,
      onEvent: cbOpts.onEvent,
      requireDone: cbOpts.requireDone ?? true,
      incompleteStreamMessage: cbOpts.incompleteStreamMessage || 'Wiki compile stream ended before completion',
      inactivityTimeoutMs: cbOpts.inactivityTimeoutMs ?? 120000,
      abortController,
      onTimeout: cbOpts.onTimeout ?? (() => console.warn('[API SSE] Wiki compile inactivity timeout reached')),
    });
  }

  applyWikiCanonOverrides(payload) {
    return this.request('/api/stories/wiki/apply-overrides', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  assistOriginalStory(stepOrPayload, contextArg = {}) {
    const body = typeof stepOrPayload === 'string'
      ? { step: stepOrPayload, context: contextArg || {} }
      : (stepOrPayload || {});
    return this.request('/api/stories/assist', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async createStorySession(storyIdOrPayload, payload = {}) {
    let storyId = storyIdOrPayload;
    let body = payload;
    if (storyIdOrPayload && typeof storyIdOrPayload === 'object') {
      const { storyId: extractedId, ...rest } = storyIdOrPayload;
      storyId = extractedId;
      body = rest;
    }
    const res = await this.request(`/api/stories/${encodeURIComponent(storyId)}/sessions`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    });
    this.invalidateCache('chats');
    return res;
  }

  getStoryMemories(sessionId) {
    return this.request(`/api/memories?sessionId=${encodeURIComponent(sessionId)}`);
  }

  // Chat Sessions & Messages
  getChatSessions(characterIdOrOptions = null) {
    const qs = new URLSearchParams();
    if (typeof characterIdOrOptions === 'string' && characterIdOrOptions) {
      qs.set('characterId', characterIdOrOptions);
    } else if (characterIdOrOptions && typeof characterIdOrOptions === 'object') {
      if (characterIdOrOptions.characterId) {
        qs.set('characterId', String(characterIdOrOptions.characterId));
      }
      if (characterIdOrOptions.storyId) {
        qs.set('storyId', String(characterIdOrOptions.storyId));
      }
    }
    const queryStr = qs.toString();
    return this.request(`/api/chats${queryStr ? `?${queryStr}` : ''}`);
  }

  async createChatSession(payload) {
    const res = await this.request('/api/chats', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.invalidateCache('chats');
    return res;
  }

  getChatSession(sessionId, { signal } = {}) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}`, { signal });
  }

  async deleteChatSession(sessionId) {
    const res = await this.request(`/api/chats/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    this.invalidateCache('chats');
    return res;
  }

  updateSessionRelationship(sessionId, payload) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/relationship`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  updateSessionVoice(sessionId, payload) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/voice`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      silent: true,
    });
  }

  updateStoryConfig(sessionId, payload) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/story-config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      silent: true,
    });
  }

  searchVoiceModels(params = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.language) qs.set('language', params.language);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    const queryStr = qs.toString();
    return this.request(`/api/voice/models${queryStr ? `?${queryStr}` : ''}`, {
      silent: true,
    });
  }

  createCustomVoice(payload) {
    return this.request('/api/voice/models/custom', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async synthesizeMessageVoice(payload) {
    const token = this.getToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}`, 'x-auth-token': token } : {}),
    };

    const response = await this._fetch(`${this.baseUrl}/api/voice/synthesize`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({ error: `Voice synthesis failed (${response.status})` }));
      throw ApiError.fromResponse(data, response.status, `Voice synthesis failed (${response.status})`);
    }

    return await response.blob();
  }

  async sendChatMessage(payload) {
    const res = await this.request('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
      silent: true,
    });
    this.invalidateCache('chats');
    return res;
  }

  async sendChatMessageStream(payload, onTokenOrCallbacks, onDone, extraCallbacks = {}) {
    const isCbObj = Boolean(onTokenOrCallbacks && typeof onTokenOrCallbacks === 'object');
    const cb = isCbObj
      ? onTokenOrCallbacks
      : {
          ...(extraCallbacks || {}),
          onToken: onTokenOrCallbacks,
          onDone: onDone ?? extraCallbacks?.onDone,
        };

    const abortController = cb.abortController || new AbortController();
    const token = this.getToken();
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}`, 'x-auth-token': token } : {}),
    };

    const response = await this._fetch(`${this.baseUrl}/api/chat?stream=true`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw ApiError.fromResponse(data, response.status, `HTTP ${response.status}: Chat stream failed`);
    }

    await consumeSseStream(response, {
      onDirector: cb.onDirector,
      onProgress: cb.onProgress,
      onEvent: cb.onEvent,
      onToken: cb.onToken,
      onDone: cb.onDone,
      onError: cb.onError,
      inactivityTimeoutMs: cb.inactivityTimeoutMs,
      abortController,
      onTimeout: cb.onTimeout ?? (() => console.warn('[API SSE] Client 60s inactivity timeout reached')),
    });
    this.invalidateCache('chats');
  }

  sendStoryTurnStream(payload, callbacks = {}, onDoneArg) {
    if (typeof callbacks === 'function') {
      return this.sendChatMessageStream(payload, callbacks, onDoneArg);
    }
    return this.sendChatMessageStream(payload, callbacks);
  }

  updateChatMessage(sessionId, messageId, payload) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      silent: true,
    });
  }

  async rewindChatSession(sessionId, messageId) {
    const res = await this.request(`/api/chats/${encodeURIComponent(sessionId)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
      silent: true,
    });
    this.invalidateCache('chats');
    return res;
  }

  // Personas
  getPersonas() {
    return this.request('/api/personas');
  }

  async createPersona(payload) {
    const res = await this.request('/api/personas', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.invalidateCache('personas');
    return res;
  }

  async updatePersona(id, payload) {
    const res = await this.request(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    this.invalidateCache('personas');
    return res;
  }

  setDefaultPersona(id) {
    return this.updatePersona(id, { isDefault: true });
  }

  async deletePersona(id) {
    const res = await this.request(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    this.invalidateCache('personas');
    return res;
  }

  // Long-Term Memories
  getMemories(characterId, sessionId = null) {
    const qs = new URLSearchParams();
    if (characterId) qs.set('characterId', characterId);
    if (sessionId) qs.set('sessionId', sessionId);
    const query = qs.toString();
    return this.request(`/api/memories${query ? `?${query}` : ''}`);
  }

  addMemory(characterId, content) {
    return this.request('/api/memories', {
      method: 'POST',
      body: JSON.stringify({ characterId, content, source: 'manual' }),
    });
  }

  deleteMemory(id) {
    return this.request(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // Administrative Operations
  getAdminOperations() {
    return this.request('/api/admin/operations', { silent: true });
  }

  probeAdminServices() {
    return this.request('/api/admin/probes', { method: 'POST' });
  }

  getAdminLogs({ level = 'all', search = '', limit = 100 } = {}) {
    const query = new URLSearchParams({ level, search, limit: String(limit) });
    return this.request(`/api/admin/logs?${query}`, { silent: true });
  }

  clearAdminLogs() {
    return this.request('/api/admin/logs', { method: 'DELETE' });
  }

  getAdminStories() {
    return this.request('/api/admin/stories', { silent: true });
  }

  updateStoryVisibility(id, visibility) {
    return this.request(`/api/admin/stories/${encodeURIComponent(id)}/visibility`, {
      method: 'PUT', body: JSON.stringify({ visibility })
    });
  }

  deleteAdminStory(id) {
    return this.request(`/api/admin/stories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  getQuarantinedMemories() {
    return this.request('/api/admin/memories/quarantined', { silent: true });
  }

  updateMemoryVisibility(id, visibility) {
    return this.request(`/api/admin/memories/${encodeURIComponent(id)}/visibility`, {
      method: 'PUT', body: JSON.stringify({ visibility })
    });
  }

  deleteAdminMemory(id) {
    return this.request(`/api/admin/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  deleteRuntimeSetting(key) {
    return this.request(`/api/admin/runtime-settings/${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  purgeExpiredPasswordResets() {
    return this.request('/api/admin/maintenance/purge-resets', { method: 'POST' });
  }

  expireStaleResponseLabTrials() {
    return this.request('/api/admin/maintenance/expire-lab-trials', { method: 'POST' });
  }

  getAdminOverview(options = {}) {
    return this.request('/api/admin/overview', options);
  }

  getAdminUsers() {
    return this.request('/api/admin/users');
  }

  updateUserRole(userId, role) {
    return this.request(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  }

  deleteAdminUser(userId) {
    return this.request(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
  }

  getAdminCharacters() {
    return this.request('/api/admin/characters');
  }

  deleteAdminCharacter(characterId) {
    return this.request(`/api/admin/characters/${encodeURIComponent(characterId)}`, {
      method: 'DELETE',
    });
  }

  getAdminRateLimits(options = {}) {
    return this.request('/api/admin/rate-limits', options);
  }

  unblockClient(key, limiter = 'all') {
    return this.request('/api/admin/rate-limits/unblock', {
      method: 'POST',
      body: JSON.stringify({ key, limiter }),
    });
  }

  getColabGlmStatus(options = {}) {
    const force = Boolean(options?.force);
    const { force: _f, ...reqOptions } = options || {};
    return this.request(`/api/admin/glm-endpoint${force ? '?force=true' : ''}`, reqOptions);
  }

  updateColabGlmEndpoint(payload) {
    return this.request('/api/admin/glm-endpoint', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  clearColabGlmEndpoint() {
    return this.request('/api/admin/glm-endpoint', {
      method: 'DELETE',
    });
  }
}
