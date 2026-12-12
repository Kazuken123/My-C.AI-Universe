import test from 'node:test';
import assert from 'node:assert/strict';

test('web mode builds path based chat, character profile, and story routes with encoded ids', async () => {
  const { characterChatHref, characterProfileHref, storyChatHref, storyLobbyHref } = await import('../../lib/routes.ts');
  assert.equal(characterChatHref('kana', null, 'web'), '/chat/kana');
  assert.equal(characterChatHref('a/b c', 's1', 'web'), '/chat/a%2Fb%20c?session=s1');
  assert.equal(characterProfileHref('kana'), '/characters/kana');
  assert.equal(characterProfileHref('a/b c'), '/characters/a%2Fb%20c');
  assert.equal(storyChatHref('oshi', 's2', 'web'), '/chat/story/oshi?session=s2');
  assert.equal(storyChatHref('oshi', null, 'web'), '/chat/story/oshi');
  assert.equal(storyLobbyHref('oshi', 'web'), '/stories/oshi');
});

test('static mode builds query based chat routes and clean canonical profile/story routes for exported apps', async () => {
  const { characterChatHref, characterProfileHref, storyChatHref, storyLobbyHref, isStaticAppMode } = await import('../../lib/routes.ts');
  assert.equal(isStaticAppMode('static'), true);
  assert.equal(isStaticAppMode('web'), false);
  assert.equal(characterChatHref('kana', null, 'static'), '/chat?id=kana');
  assert.equal(characterChatHref('kana', 's1', 'static'), '/chat?id=kana&session=s1');
  assert.equal(characterProfileHref('kana'), '/characters/kana');
  assert.equal(storyChatHref('oshi', 's2', 'static'), '/chat/story?id=oshi&session=s2');
  assert.equal(storyLobbyHref('oshi', 'static'), '/stories/oshi');
});

test('route helpers trim blank ids instead of throwing', async () => {
  const { characterChatHref } = await import('../../lib/routes.ts');
  assert.equal(characterChatHref('  ', null, 'web'), '/chat/');
  assert.equal(characterChatHref(undefined, null, 'static'), '/chat?id=');
});

test('response lab shared client exposes controller factory and option labels', async () => {
  const lab = await import('../../../shared/client/response-lab-client.js');
  assert.equal(typeof lab.createResponseLabController, 'function');
  assert.equal(typeof lab.optionLabel(0), 'string');
  assert.notEqual(lab.optionLabel(0), lab.optionLabel(1));
});

test('discover transition tracks directional Characters <-> Stories switches and expires stale records', async () => {
  const {
    getDiscoverDirection,
    recordDiscoverTransition,
    peekDiscoverTransition,
    consumeDiscoverTransition,
  } = await import('../../lib/discover-transition.ts');

  assert.equal(getDiscoverDirection('characters', 'stories'), 'from-right');
  assert.equal(getDiscoverDirection('stories', 'characters'), 'from-left');
  assert.equal(getDiscoverDirection('characters', 'characters'), 'none');

  recordDiscoverTransition('characters', 'stories', 1000);
  assert.deepEqual(peekDiscoverTransition('stories', 1200), {
    from: 'characters',
    direction: 'from-right',
  });
  assert.equal(consumeDiscoverTransition('stories', 1250), 'from-right');
  assert.equal(consumeDiscoverTransition('stories', 1260), 'none');

  recordDiscoverTransition('stories', 'characters', 2000);
  assert.equal(consumeDiscoverTransition('characters', 2100), 'from-left');

  recordDiscoverTransition('characters', 'stories', 3000);
  assert.equal(consumeDiscoverTransition('stories', 5000), 'none');
});
