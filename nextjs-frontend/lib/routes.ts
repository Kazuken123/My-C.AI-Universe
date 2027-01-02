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

export function storyLobbyHref(storyId: string, mode?: string): string {
  const cleanId = String(storyId || '').trim();
  if (isStaticAppMode(mode)) {
    return `/stories?${new URLSearchParams({ id: cleanId }).toString()}`;
  }
  return `/stories/${encodeURIComponent(cleanId)}`;
}

export const SCENE_SPARK_FROM = 'scene-spark' as const;

export function sceneSparkCreateHref(_mode?: string): string {
  return `/create?from=${SCENE_SPARK_FROM}`;
}

export function sceneSparkAuthHref(): string {
  return `/auth?mode=signin&return=${encodeURIComponent(sceneSparkCreateHref())}`;
}

export type WorkspaceRole = 'browse' | 'workbench' | 'studio' | 'reader' | 'auth' | 'operations' | 'standalone';
export type WorkspaceSection = 'discover' | 'stories' | 'create' | 'chats' | 'personas' | 'profile' | 'settings' | 'admin' | null;
export type WorkspaceRoute = {
  role: WorkspaceRole;
  section: WorkspaceSection;
  current: 'page' | 'location' | undefined;
  discoverMode: 'characters' | 'stories' | null;
  readerMode: 'character' | 'story' | null;
};

export function normalizeWorkspacePath(pathname: string | null | undefined): string {
  return String(pathname || '/').replace(/\/+$/, '') || '/';
}

function routeSection(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '/');
}

/** Shell geometry and navigation derive from the URL, never from loaded content. */
export function resolveWorkspaceRoute(pathname: string | null | undefined, storyLobbyId?: string | null): WorkspaceRoute {
  const path = normalizeWorkspacePath(pathname);
  const result = (
    role: WorkspaceRole, section: WorkspaceSection = null,
    current: WorkspaceRoute['current'] = undefined,
    discoverMode: WorkspaceRoute['discoverMode'] = null,
    readerMode: WorkspaceRoute['readerMode'] = null,
  ): WorkspaceRoute => ({ role, section, current, discoverMode, readerMode });

  if (['/auth', '/reset-password', '/profile-setup'].some(prefix => routeSection(path, prefix))) {
    return result('auth');
  }
  if (routeSection(path, '/response-lab')) return result('standalone');
  if (routeSection(path, '/admin')) return result('operations', 'admin', path === '/admin' ? 'page' : 'location');
  if (routeSection(path, '/chat/story')) return result('reader', 'chats', 'location', null, 'story');
  if (routeSection(path, '/chat')) return result('reader', 'chats', 'location', null, 'character');
  if (path === '/create' || path === '/characters/create' || path === '/stories/create') {
    return result('studio', 'create', path === '/create' ? 'page' : 'location');
  }
  if (path === '/' || path === '/characters') {
    return result('browse', 'discover', path === '/' ? 'page' : 'location', 'characters');
  }
  // A static-export Story Lobby shares /stories with the catalogue.
  // Its outer shell uses the same rail; only the loaded inner layout changes.
  if (path === '/stories') {
    return storyLobbyId ? result('browse', 'stories', 'location') : result('browse', 'stories', 'page', 'stories');
  }
  if (routeSection(path, '/stories')) return result('browse', 'stories', 'location');
  if (routeSection(path, '/chats')) return result('workbench', 'chats', path === '/chats' ? 'page' : 'location');
  if (routeSection(path, '/personas')) return result('workbench', 'personas', path === '/personas' ? 'page' : 'location');
  if (routeSection(path, '/profile')) return result('workbench', 'profile', path === '/profile' ? 'page' : 'location');
  if (routeSection(path, '/settings')) return result('workbench', 'settings', path === '/settings' ? 'page' : 'location');
  return result('workbench');
}

export function workspaceAriaCurrent(route: WorkspaceRoute, section: WorkspaceSection): WorkspaceRoute['current'] {
  return route.section === section ? route.current : undefined;
}
