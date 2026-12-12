export type AppRouterMode = 'web' | 'static';

export function isStaticAppMode(mode = process.env.NEXT_PUBLIC_APP_ROUTER_MODE): boolean {
  return mode === 'static';
}

export function characterChatHref(
  characterId: string,
  sessionId?: string | null,
  mode?: string
): string {
  const cleanId = String(characterId || '').trim();
  const params = new URLSearchParams();
  if (isStaticAppMode(mode)) {
    params.set('id', cleanId);
    if (sessionId) params.set('session', sessionId);
    return `/chat?${params.toString()}`;
  }
  if (sessionId) params.set('session', sessionId);
  const query = params.toString();
  return `/chat/${encodeURIComponent(cleanId)}${query ? `?${query}` : ''}`;
}

export function storyChatHref(
  storyId: string,
  sessionId?: string | null,
  mode?: string
): string {
  const cleanId = String(storyId || '').trim();
  const params = new URLSearchParams();
  if (isStaticAppMode(mode)) {
    params.set('id', cleanId);
    if (sessionId) params.set('session', sessionId);
    return `/chat/story?${params.toString()}`;
  }
  if (sessionId) params.set('session', sessionId);
  const query = params.toString();
  return `/chat/story/${encodeURIComponent(cleanId)}${query ? `?${query}` : ''}`;
}

export function characterProfileHref(characterId: string): string {
  const cleanId = String(characterId || '').trim();
  return `/characters/${encodeURIComponent(cleanId)}`;
}

export function storyLobbyHref(storyId: string, _mode?: string): string {
  const cleanId = String(storyId || '').trim();
  return `/stories/${encodeURIComponent(cleanId)}`;
}
