export function playableStoryCast<T extends { isPlayableCanon?: boolean }>(cast: T[]): T[];
export function storySignInUrl(lobbyUrl: string, selectedCastId?: string | null): string;
