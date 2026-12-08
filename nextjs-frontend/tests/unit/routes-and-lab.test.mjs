import test from 'node:test';
import assert from 'node:assert/strict';

test('web mode builds path based chat and story routes with encoded ids', async () => {
  const { characterChatHref, storyChatHref, storyLobbyHref } = await import('../../lib/routes.ts');
  assert.equal(characterChatHref('kana', null, 'web'), '/chat/kana');
  assert.equal(characterChatHref('a/b c', 's1', 'web'), '/chat/a%2Fb%20c?session=s1');
  assert.equal(storyChatHref('oshi', 's2', 'web'), '/chat/story/oshi?session=s2');
  assert.equal(storyChatHref('oshi', null, 'web'), '/chat/story/oshi');
  assert.equal(storyLobbyHref('oshi', 'web'), '/stories/oshi');
});

test('static mode builds query based routes for exported apps', async () => {
  const { characterChatHref, storyChatHref, storyLobbyHref, isStaticAppMode } = await import('../../lib/routes.ts');
  assert.equal(isStaticAppMode('static'), true);
  assert.equal(isStaticAppMode('web'), false);
  assert.equal(characterChatHref('kana', null, 'static'), '/chat?id=kana');
  assert.equal(characterChatHref('kana', 's1', 'static'), '/chat?id=kana&session=s1');
  assert.equal(storyChatHref('oshi', 's2', 'static'), '/chat/story?id=oshi&session=s2');
  assert.equal(storyLobbyHref('oshi', 'static'), '/stories?id=oshi');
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
