export const ACTIVE_SESSION_STORAGE_KEY = 'cai_active_session_by_char';

/**
 * Returns the deduplication and localStorage active-session scope key for a chat session.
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

/**
 * @param {string | null | undefined} storyId
 * @returns {string | null}
 */
export function getActiveSessionForStory(storyId) {
  if (!storyId) return null;
  return getActiveSessionForCharacter(`story:${storyId}`);
}

/**
 * @param {string | null | undefined} storyId
 * @param {string | null | undefined} sessionId
 */
export function setActiveSessionForStory(storyId, sessionId) {
  if (!storyId || !sessionId) return;
  setActiveSessionForCharacter(`story:${storyId}`, sessionId);
}

/**
 * @param {string | null | undefined} storyId
 * @param {string | null | undefined} [expectedSessionId]
 */
export function clearActiveSessionForStory(storyId, expectedSessionId) {
  if (!storyId) return;
  clearActiveSessionForCharacter(`story:${storyId}`, expectedSessionId);
}

/**
 * @param {string | null | undefined} characterId
 * @returns {string | null}
 */
export function getActiveSessionForCharacter(characterId) {
  if (!characterId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map && typeof map === 'object' ? (map[characterId] || null) : null;
  } catch {
    return null;
  }
}

/**
 * @param {string | null | undefined} characterId
 * @param {string | null | undefined} sessionId
 */
export function setActiveSessionForCharacter(characterId, sessionId) {
  if (!characterId || !sessionId || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[characterId] = sessionId;
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage error
  }
}

/**
 * Clear the remembered active session for a character. When `expectedSessionId` is provided,
 * the entry is only cleared if it still points at that session (avoids clobbering a newer choice).
 * @param {string | null | undefined} characterId
 * @param {string | null | undefined} [expectedSessionId]
 */
export function clearActiveSessionForCharacter(characterId, expectedSessionId) {
  if (!characterId || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw);
    if (!map || typeof map !== 'object' || !(characterId in map)) return;
    if (expectedSessionId && map[characterId] !== expectedSessionId) return;
    delete map[characterId];
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage error
  }
}

/**
 * @template {{ id?: string }} T
 * @param {T[] | null | undefined} sessions
 * @param {string | null | undefined} sessionId
 * @returns {T[]}
 */
export function removeSessionById(sessions, sessionId) {
  if (!Array.isArray(sessions)) return [];
  if (!sessionId) return [...sessions];
  return sessions.filter((s) => s && s.id !== sessionId);
}

function sessionTimestamp(s) {
  const t = Date.parse(String(s?.updatedAt || s?.createdAt || ''));
  return Number.isFinite(t) ? t : 0;
}

/**
 * Deduplicate chat sessions by scope key (characterId for 1:1 chats, `'story:' + storyId` for story sessions).
 * For each scope keeps exactly one session: the remembered active session if it is present in the input,
 * otherwise the newest session by `updatedAt || createdAt` (input order does not matter).
 * Adds `scopeKey`, `threadCount`, and `chatCount`.
 * Output is sorted newest-first by the chosen session's timestamp.
 * @template {{ id?: string, characterId?: string | null, storyId?: string | null, mode?: string, updatedAt?: string | Date | null, createdAt?: string | Date | null }} T
 * @param {T[] | null | undefined} sessions
 * @returns {Array<T & { scopeKey: string, threadCount: number, chatCount: number }>}
 */
export function deduplicateSessionsByCharacter(sessions = []) {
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
    const activeId = getActiveSessionForCharacter(scopeKey);
    let chosen = activeId ? list.find((s) => s.id === activeId) : null;
    if (!chosen) {
      chosen = list.reduce((best, s) => (sessionTimestamp(s) > sessionTimestamp(best) ? s : best), list[0]);
    }
    result.push({ ...chosen, scopeKey, threadCount: list.length, chatCount: list.length });
  }
  return result.sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
}
