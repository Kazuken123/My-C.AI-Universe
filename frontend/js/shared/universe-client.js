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

function isChatEndpoint(url) {
  return typeof url === 'string' && (
    url.startsWith('/api/chat') ||
    url.includes('/messages') ||
    url.includes('/rewind')
  );
}

/**
 * Shared transport-agnostic API client for Express and Next.js frontends.
 */
export class UniverseClient {
  constructor(options = {}) {
    if (typeof options === 'string') {
      options = { baseUrl: options };
    }
    this.baseUrl = options.baseUrl ?? '';
    this._getToken = options.getToken ?? getAuthToken;
    this._setToken = options.setToken ?? setAuthToken;
    this._removeToken = options.removeToken ?? removeAuthToken;
    this._syncAuthCookie = options.syncAuthCookie ?? syncAuthCookie;
    this._onRequestStart = options.onRequestStart ?? null;
    this._onRequestEnd = options.onRequestEnd ?? null;
    this._fetch = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  }

  getToken() {
    return this._getToken();
  }

  setToken(token) {
    this._setToken(token);
  }

  syncAuthCookie(token) {
    this._syncAuthCookie(token);
  }

  async request(url, options = {}) {
    const silent = options.silent === true || isChatEndpoint(url);
    if (!silent && typeof this._onRequestStart === 'function') {
      this._onRequestStart({ url, silent });
    }
    try {
      const token = options.token !== undefined ? options.token : this.getToken();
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

  // Chat Sessions & Messages
  getChatSessions(characterId = null) {
    const qs = characterId ? `?characterId=${encodeURIComponent(characterId)}` : '';
    return this.request(`/api/chats${qs}`);
  }

  createChatSession(payload) {
    return this.request('/api/chats', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getChatSession(sessionId) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}`);
  }

  deleteChatSession(sessionId) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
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

  sendChatMessage(payload) {
    return this.request('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
      silent: true,
    });
  }

  async sendChatMessageStream(payload, onToken, onDone) {
    const abortController = new AbortController();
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
      onToken,
      onDone,
      abortController,
      onTimeout: () => console.warn('[API SSE] Client 60s inactivity timeout reached'),
    });
  }

  updateChatMessage(sessionId, messageId, payload) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      silent: true,
    });
  }

  rewindChatSession(sessionId, messageId) {
    return this.request(`/api/chats/${encodeURIComponent(sessionId)}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ messageId }),
      silent: true,
    });
  }

  // Personas
  getPersonas() {
    return this.request('/api/personas');
  }

  createPersona(payload) {
    return this.request('/api/personas', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updatePersona(id, payload) {
    return this.request(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  setDefaultPersona(id) {
    return this.updatePersona(id, { isDefault: true });
  }

  deletePersona(id) {
    return this.request(`/api/personas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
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
}
