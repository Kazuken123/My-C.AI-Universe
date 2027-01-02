import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { load, mountRoot } from './p3-story-ledger.fixture.mjs';

test('Saved expands existing exact routes, promotes on delete, and isolates pending accounts', async t => {
  const { root, host } = mountRoot(t);
  globalThis.React = React;
  globalThis.confirm = () => true;
  let active = JSON.stringify({ atlas: 'old', 'story:atlas': 'play' });
  globalThis.localStorage = { getItem: () => active, setItem: (_, value) => { active = value; } };
  const requests = [];
  const deleted = [];
  const auth = { user: { id: 'one' } };
  const mocks = {
    'next/link': React.forwardRef(function MockLink({ href, children, prefetch: _prefetch, ...rest }, ref) {
      return React.createElement('a', { href, ref, ...rest }, children);
    }),
    'lucide-react': { Trash2: () => null, ArrowRight: () => null, ChevronDown: () => null },
    '@/context/auth-context': { useAuth: () => auth },
    '@/lib/api': { api: {
      getChatSessions() {
        const deferred = Promise.withResolvers();
        requests.push(deferred);
        return deferred.promise;
      },
      deleteChatSession: async id => { deleted.push(id); },
    } },
    '@/lib/character-utils': { resolveAvatarUrl: () => '/favicon.svg' },
    '@/lib/chat-utils': load('lib/chat-utils.ts', {}),
    '@/lib/routes': load('lib/routes.ts', {}),
    './saved-chats-skeleton': { SavedChatsSkeleton: () => 'Loading' },
  };
  const { SavedChatsList } = load('components/chat/saved-chats-list.tsx', mocks);
  const render = () => act(async () => root.render(React.createElement(SavedChatsList)));
  const articles = () => host.all.filter(n => n.tagName === 'ARTICLE');
  const toggle = card => card.all.find(n => n.getAttribute('aria-controls'));
  const links = card => card.all.filter(n => n.tagName === 'A').map(n => n.getAttribute('href'));
  const click = node => act(async () => node.fire('click'));
  const rows = ['new', 'old', 'play', 'other'].map((id, index) => ({
    id, characterId: 'atlas', title: id, updatedAt: '2026-01-0' + (5 - index),
    ...(index >= 2 ? { mode: 'story', storyId: 'atlas' } : {}),
  }));
  await render();
  await act(async () => requests[0].resolve(rows));
  const [character, story] = articles();
  const { characterChatHref, storyChatHref } = mocks['@/lib/routes'];
  const resume = characterChatHref('atlas', 'old');
  assert.deepEqual(links(character), [resume, resume]);
  await click(toggle(character));
  await click(toggle(story));
  assert.equal(toggle(character).getAttribute('aria-expanded'), 'true');
  assert.deepEqual(links(character).slice(2), [characterChatHref('atlas', 'new'), resume]);
  assert.deepEqual(links(story).slice(2), ['play', 'other'].map(id => storyChatHref('atlas', id)));
  assert.equal(JSON.parse(active).atlas, 'old');
  await click(character.all.find(n => n.getAttribute('aria-label')?.startsWith('Delete chat')));
  assert.deepEqual(deleted, ['old']);
  assert.equal(links(articles()[0])[1], characterChatHref('atlas', 'new'));
  assert.equal(document.activeElement.tagName, 'A');
  assert.equal(document.activeElement.getAttribute('href'), characterChatHref('atlas', 'new'));
  assert.equal(toggle(articles()[0]), undefined);
  assert.equal(toggle(story).getAttribute('aria-expanded'), 'true');
  assert.equal(requests.length, 1);
  // Deleting the last thread in the first card moves focus to the next card's Resume link.
  await click(articles()[0].all.find(n => n.getAttribute('aria-label')?.startsWith('Delete chat')));
  assert.equal(document.activeElement.tagName, 'A');
  assert.equal(document.activeElement.getAttribute('href'), storyChatHref('atlas', 'play'));
  // Deleting remaining story threads moves focus to the promoted Resume link, then the empty-state heading.
  await click(articles()[0].all.find(n => n.getAttribute('aria-label')?.startsWith('Delete chat')));
  assert.equal(document.activeElement.tagName, 'A');
  assert.equal(document.activeElement.getAttribute('href'), storyChatHref('atlas', 'other'));
  await click(articles()[0].all.find(n => n.getAttribute('aria-label')?.startsWith('Delete chat')));
  assert.equal(document.activeElement.tagName, 'H2');
  assert.match(document.activeElement.textContent, /No saved chats/);
  auth.user = { id: 'two' };
  await render();
  assert.equal(articles().length, 0);
  auth.user = { id: 'three' };
  await render();
  await act(async () => requests[2].resolve([]));
  await act(async () => requests[1].resolve(rows));
  assert.match(host.textContent, /No saved chats/);
});
