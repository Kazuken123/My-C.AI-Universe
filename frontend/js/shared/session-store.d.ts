export declare const ACTIVE_SESSION_STORAGE_KEY: string;

export function getActiveSessionForCharacter(characterId?: string | null): string | null;
export function setActiveSessionForCharacter(characterId?: string | null, sessionId?: string | null): void;
export function clearActiveSessionForCharacter(characterId?: string | null, expectedSessionId?: string | null): void;

export function removeSessionById<T extends { id?: string }>(
  sessions?: T[] | null,
  sessionId?: string | null
): T[];

export function deduplicateSessionsByCharacter<
  T extends {
    id?: string;
    characterId?: string;
    updatedAt?: string | Date | null;
    createdAt?: string | Date | null;
  }
>(sessions?: T[] | null): Array<T & { threadCount: number; chatCount: number }>;
