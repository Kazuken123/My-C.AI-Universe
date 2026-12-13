import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UniverseClient } from '../../../shared/client/universe-client.js';

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(baseDir, '../..');

function readFrontend(relPath) {
  return readFileSync(path.join(frontendRoot, relPath), 'utf8');
}

test('ChatView.initWorkspace dispatches getChatSession(initialSessionId) inside the initial Promise.all', () => {
  const src = readFrontend('components/chat/chat-view.tsx');
  const initBlock = src.slice(src.indexOf('const initWorkspace = useCallback'), src.indexOf('const invalidateSessionRequest'));
  assert.match(
    initBlock,
    /Promise\.all\(\[\s*api\.getCharacter\(characterId\),\s*api\.getPersonas\(\)[\s\S]*?initialSessionId\s*\?\s*api\.getChatSession\(initialSessionId\)\s*:\s*api\.getChatSessions\(characterId\),/m,
    'ChatView.initWorkspace must start api.getChatSession(initialSessionId) in the first Promise.all wave'
  );
  assert.match(initBlock, /request !== sessionRequest\.current/, 'ChatView must preserve stale-request cancellation guards');
  assert.match(initBlock, /activateSession\(next, defaultPersonaId\)/, 'ChatView must preserve activateSession call');
});

test('StoryChatView.initWorkspace parallelizes initialSessionId fetch and filters sessionless opens by storyId', () => {
  const src = readFrontend('components/story/story-chat-view.tsx');
  const initBlock = src.slice(src.indexOf('const initWorkspace = useCallback'), src.indexOf('const handleSendText'));
  assert.match(
    initBlock,
    /Promise\.all\(\[\s*api\.getStory\(storyId\),\s*api\.getPersonas\(\)[\s\S]*?initialSessionId\s*\?\s*api\.getChatSession\(initialSessionId\)\s*:\s*api\.getChatSessions\(\{\s*storyId\s*\}\),/m,
    'StoryChatView.initWorkspace must parallelize getChatSession(initialSessionId) and pass { storyId } when sessionless'
  );
  assert.match(initBlock, /req !== sessionRequestRef\.current/, 'StoryChatView must preserve stale-request cancellation guards');
  assert.match(initBlock, /setActiveSessionForStory\(storyId, nextSession\.id\)/, 'StoryChatView must preserve active session storage');
});

test('Sidebar removes pathname as refetch trigger and subscribes to api.onCacheInvalidate', () => {
  const src = readFrontend('components/layout/sidebar.tsx');
  const effectStart = src.indexOf('useEffect(() => {');
  const effectEnd = src.indexOf('const trimmedFilter =', effectStart);
  const effectBlock = src.slice(effectStart, effectEnd);

  assert.match(effectBlock, /api\.onCacheInvalidate\(/, 'Sidebar must subscribe to api.onCacheInvalidate');
  assert.match(effectBlock, /\}, \[userId, profileVersion\]\);/, 'Sidebar effect must depend on [userId, profileVersion], not pathname');
  assert.doesNotMatch(effectBlock, /\[user,\s*pathname/, 'Sidebar must not refetch unconditionally on pathname changes');
});

test('Navigation across /, /chats, /personas, character chat, and story chat produces zero duplicate concurrent requests', async () => {
  const requests = [];
  const client = new UniverseClient({
    baseUrl: 'http://localhost:3000',
    getToken: () => 'tok_nav',
    fetchImpl: async (url) => {
      requests.push(url);
      await new Promise((r) => setTimeout(r, 5));
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => {
          if (url.includes('/api/personas')) return [{ id: 'p1', name: 'Traveler', isDefault: true }];
          if (url.includes('/api/chats?')) return [{ id: 's_story_1', mode: 'story', storyId: 'story_1' }];
          if (url.endsWith('/api/chats')) return [{ id: 's_char_1', characterId: 'char_1' }];
          if (url.includes('/api/character/')) return { id: 'char_1', name: 'Kana' };
          if (url.includes('/api/stories/')) return { story: { id: 'story_1', title: 'World' } };
          return { id: 's_1', characterId: 'char_1', messages: [] };
        },
        text: async () => '',
      };
    },
  });

  // 1. Cold load on /chats: Sidebar + SavedChatsList both request getChatSessions() concurrently
  await Promise.all([
    client.getChatSessions(),
    client.getPersonas(),
    client.getChatSessions(),
  ]);
  assert.deepEqual(requests, [
    'http://localhost:3000/api/chats',
    'http://localhost:3000/api/personas',
  ]);

  // 2. Navigate to /personas: Sidebar does not refetch; PersonasPage uses warm cache (0 extra requests)
  requests.length = 0;
  await client.getPersonas();
  assert.deepEqual(requests, []);

  // 3. Navigate to /chat/char_1?session=s_char_1: 1 parallel wave with only 2 requests
  requests.length = 0;
  await Promise.all([
    client.getCharacter('char_1'),
    client.getPersonas(),
    client.getChatSession('s_char_1'),
  ]);
  assert.deepEqual(requests, [
    'http://localhost:3000/api/character/char_1',
    'http://localhost:3000/api/chats/s_char_1',
  ]);

  // 4. Navigate to /chat/story/story_1?session=s_story_1: 1 parallel wave with only 2 requests
  requests.length = 0;
  await Promise.all([
    client.getStory('story_1'),
    client.getPersonas(),
    client.getChatSession('s_story_1'),
  ]);
  assert.deepEqual(requests, [
    'http://localhost:3000/api/stories/story_1',
    'http://localhost:3000/api/chats/s_story_1',
  ]);

  // 5. Sessionless story open queries only GET /api/chats?storyId=story_1
  requests.length = 0;
  await Promise.all([
    client.getStory('story_1'),
    client.getPersonas(),
    client.getChatSessions({ storyId: 'story_1' }),
  ]);
  assert.deepEqual(requests, [
    'http://localhost:3000/api/stories/story_1',
    'http://localhost:3000/api/chats?storyId=story_1',
  ]);
});
