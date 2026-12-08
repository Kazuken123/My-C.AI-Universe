export const ACTIVE_SESSION_STORAGE_KEY = 'cai_active_session_by_char';

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  if (typeof localStorage !== 'undefined') {
    return localStorage;
  }
  return null;
}

/**
 * Returns the deduplication and storage active-session scope key for a chat session.
 * Character sessions use `characterId`; Story sessions use `'story:' + storyId`.
 * @param {{ mode?: string, characterId?: string | null, storyId?: string | null } | null | undefined} session
 * @returns {string | null}
 */
export function getSessionScopeKey(session) {
  if (!session || typeof session !== 'object') return null;
  if (session.mode === 'story' || (!session.characterId && session.storyId)) {
    return session.storyId ? `story:${session.storyId}` : null;
  }
  return session.characterId || null;
}

export function getActiveSessionForCharacter(characterId, storage = null) {
  const store = resolveStorage(storage);
  if (!characterId || !store) return null;
  try {
    const raw = store.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map && typeof map === 'object' ? (map[characterId] || null) : null;
  } catch {
    return null;
  }
}

export function setActiveSessionForCharacter(characterId, sessionId, storage = null) {
  const store = resolveStorage(storage);
  if (!characterId || !sessionId || !store) return;
  try {
    const raw = store.getItem(ACTIVE_SESSION_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[characterId] = sessionId;
    store.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage error
  }
}

export function clearActiveSessionForCharacter(characterId, expectedSessionId, storage = null) {
  const store = resolveStorage(storage);
  if (!characterId || !store) return;
  try {
    const raw = store.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw);
    if (!map || typeof map !== 'object' || !(characterId in map)) return;
    if (expectedSessionId && map[characterId] !== expectedSessionId) return;
    delete map[characterId];
    store.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage error
  }
}

export function getActiveSessionForStory(storyId, storage = null) {
  if (!storyId) return null;
  return getActiveSessionForCharacter(`story:${storyId}`, storage);
}

export function setActiveSessionForStory(storyId, sessionId, storage = null) {
  if (!storyId || !sessionId) return;
  setActiveSessionForCharacter(`story:${storyId}`, sessionId, storage);
}

export function clearActiveSessionForStory(storyId, expectedSessionId, storage = null) {
  if (!storyId) return;
  clearActiveSessionForCharacter(`story:${storyId}`, expectedSessionId, storage);
}

export function createSessionStore(storage = null) {
  return {
    getActiveSessionForCharacter: (id) => getActiveSessionForCharacter(id, storage),
    setActiveSessionForCharacter: (id, sessionId) => setActiveSessionForCharacter(id, sessionId, storage),
    clearActiveSessionForCharacter: (id, expectedId) => clearActiveSessionForCharacter(id, expectedId, storage),
    getActiveSessionForStory: (id) => getActiveSessionForStory(id, storage),
    setActiveSessionForStory: (id, sessionId) => setActiveSessionForStory(id, sessionId, storage),
    clearActiveSessionForStory: (id, expectedId) => clearActiveSessionForStory(id, expectedId, storage),
    deduplicateSessionsByCharacter: (sessions) => deduplicateSessionsByCharacter(sessions, storage)
  };
}

export function removeSessionById(sessions, sessionId) {
  if (!Array.isArray(sessions)) return [];
  if (!sessionId) return [...sessions];
  return sessions.filter((s) => s && s.id !== sessionId);
}

function sessionTimestamp(s) {
  const t = Date.parse(String(s?.updatedAt || s?.createdAt || ''));
  return Number.isFinite(t) ? t : 0;
}

export function deduplicateSessionsByCharacter(sessions = [], storage = null) {
  if (!Array.isArray(sessions)) return [];
  const groups = new Map();
  for (const s of sessions) {
    const scopeKey = getSessionScopeKey(s);
    if (!scopeKey) continue;
    if (!groups.has(scopeKey)) groups.set(scopeKey, []);
    groups.get(scopeKey).push(s);
  }
  const result = [];
  for (const [scopeKey, list] of groups) {
    const activeId = getActiveSessionForCharacter(scopeKey, storage);
    let chosen = activeId ? list.find((s) => s.id === activeId) : null;
    if (!chosen) {
      chosen = list.reduce((best, s) => (sessionTimestamp(s) > sessionTimestamp(best) ? s : best), list[0]);
    }
    result.push({ ...chosen, scopeKey, threadCount: list.length, chatCount: list.length });
  }
  return result.sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
}
