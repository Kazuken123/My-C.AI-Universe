import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { load, mountRoot } from './p3-story-ledger.fixture.mjs';

test('Saved expands existing exact routes, promotes on delete, and isolates pending accounts', async t => {
  const { root, host } = mountRoot(t);
  globalThis.React = React;
  const confirmations = [];
  let confirmDelete = true;
  globalThis.confirm = message => { confirmations.push(message); return confirmDelete; };
  let active = JSON.stringify({ atlas: 'old', 'story:atlas': 'play' });
  globalThis.localStorage = { getItem: () => active, setItem: (_, value) => { active = value; } };
  const requests = [];
  const deleted = [];
  let deletion = null;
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
      deleteChatSession: async id => { deleted.push(id); if (deletion) await deletion.promise; },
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
  const deleteButton = card => card.all.find(n => n.getAttribute('aria-label')?.startsWith('Delete chat'));
  const selectedDelete = deleteButton(character);
  selectedDelete.focus();
  confirmDelete = false;
  await click(selectedDelete);
  assert.equal(deleted.length, 0);
  assert.match(confirmations.at(-1), /old.*other storylines will remain/);
  assert.equal(document.activeElement, selectedDelete);
  confirmDelete = true;
  deletion = Promise.withResolvers();
  await click(selectedDelete);
  assert.deepEqual(deleted, ['old']);
  assert.equal(selectedDelete.getAttribute('aria-disabled'), 'true');
  assert.equal(deleteButton(story).getAttribute('aria-disabled'), 'true');
  assert.match(character.textContent, /Deleting this storyline/);
  const confirmationCount = confirmations.length;
  await click(deleteButton(story));
  assert.equal(confirmations.length, confirmationCount);
  assert.deepEqual(deleted, ['old']);
  await act(async () => deletion.reject(new Error('synthetic delete failure')));
  const retry = character.all.find(n => n.tagName === 'BUTTON' && n.textContent === 'Retry delete');
  assert.ok(retry);
  assert.match(character.textContent, /Could not delete this storyline/);
  assert.doesNotMatch(story.textContent, /Could not delete this storyline/);
  assert.equal(document.activeElement, selectedDelete);
  assert.equal(selectedDelete.getAttribute('aria-disabled'), 'false');
  assert.equal(deleteButton(story).getAttribute('aria-disabled'), 'false');
  assert.deepEqual(links(character).slice(2), [characterChatHref('atlas', 'new'), resume]);
  deletion = null;
  await click(retry);
  assert.deepEqual(deleted, ['old', 'old']);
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
  assert.deepEqual(links(host), ['/', '/stories']);
  auth.user = { id: 'two' };
  await render();
  assert.equal(articles().length, 0);
  auth.user = { id: 'three' };
  await render();
  await act(async () => requests[2].resolve([]));
  await act(async () => requests[1].resolve(rows));
  assert.match(host.textContent, /No saved chats/);
  // A late successful deletion from an unmounted account cannot mutate the new account's state or preference.
  auth.user = { id: 'four' };
  await render();
  active = JSON.stringify({ atlas: 'old' });
  await act(async () => requests[3].resolve(rows));
  deletion = Promise.withResolvers();
  await click(deleteButton(articles()[0]));
  auth.user = { id: 'five' };
  await render();
  await act(async () => requests[4].resolve(rows));
  await act(async () => deletion.resolve());
  assert.equal(JSON.parse(active).atlas, 'old');
  assert.equal(links(articles()[0])[1], resume);
  assert.equal(requests.length, 5);
});
