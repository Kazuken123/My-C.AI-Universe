export declare const ACTIVE_SESSION_STORAGE_KEY: string;

export function getSessionScopeKey(
  session?: { mode?: string; characterId?: string | null; storyId?: string | null } | null
): string | null;

export function getActiveSessionForCharacter(characterId?: string | null): string | null;
export function setActiveSessionForCharacter(characterId?: string | null, sessionId?: string | null): void;
export function clearActiveSessionForCharacter(characterId?: string | null, expectedSessionId?: string | null): void;

export function getActiveSessionForStory(storyId?: string | null): string | null;
export function setActiveSessionForStory(storyId?: string | null, sessionId?: string | null): void;
export function clearActiveSessionForStory(storyId?: string | null, expectedSessionId?: string | null): void;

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
>(sessions?: T[] | null): Array<T & { scopeKey: string; threadCount: number; chatCount: number }>;
