export declare const ACTIVE_SESSION_STORAGE_KEY: string;

export interface SessionStorageAdapter {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function getSessionScopeKey(
  session?: { mode?: string; characterId?: string | null; storyId?: string | null } | null
): string | null;

export function getActiveSessionForCharacter(characterId?: string | null, storage?: SessionStorageAdapter | null): string | null;
export function setActiveSessionForCharacter(characterId?: string | null, sessionId?: string | null, storage?: SessionStorageAdapter | null): void;
export function clearActiveSessionForCharacter(characterId?: string | null, expectedSessionId?: string | null, storage?: SessionStorageAdapter | null): void;

export function getActiveSessionForStory(storyId?: string | null, storage?: SessionStorageAdapter | null): string | null;
export function setActiveSessionForStory(storyId?: string | null, sessionId?: string | null, storage?: SessionStorageAdapter | null): void;
export function clearActiveSessionForStory(storyId?: string | null, expectedSessionId?: string | null, storage?: SessionStorageAdapter | null): void;

export function createSessionStore(storage?: SessionStorageAdapter | null): {
  getActiveSessionForCharacter: (id?: string | null) => string | null;
  setActiveSessionForCharacter: (id?: string | null, sessionId?: string | null) => void;
  clearActiveSessionForCharacter: (id?: string | null, expectedId?: string | null) => void;
  getActiveSessionForStory: (id?: string | null) => string | null;
  setActiveSessionForStory: (id?: string | null, sessionId?: string | null) => void;
  clearActiveSessionForStory: (id?: string | null, expectedId?: string | null) => void;
  deduplicateSessionsByCharacter: typeof deduplicateSessionsByCharacter;
};

export function removeSessionById<T extends { id?: string }>(
  sessions?: T[] | null,
  sessionId?: string | null
): T[];

export function deduplicateSessionsByCharacter<
  T extends {
    id?: string;
    characterId?: string | null;
    storyId?: string | null;
    mode?: string;
    updatedAt?: string | Date | null;
    createdAt?: string | Date | null;
  }
>(sessions?: T[] | null, storage?: SessionStorageAdapter | null): Array<T & { scopeKey: string; threadCount: number; chatCount: number }>;
