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

test('Scene Spark create route helper emits canonical fixed marker in web and static modes', async () => {
  const { SCENE_SPARK_FROM, sceneSparkCreateHref, sceneSparkAuthHref } = await import('../../lib/routes.ts');
  assert.equal(SCENE_SPARK_FROM, 'scene-spark');
  assert.equal(sceneSparkCreateHref(), '/create?from=scene-spark');
  assert.equal(sceneSparkCreateHref('web'), '/create?from=scene-spark');
  assert.equal(sceneSparkCreateHref('static'), '/create?from=scene-spark');
  assert.equal(sceneSparkAuthHref(), '/auth?mode=signin&return=%2Fcreate%3Ffrom%3Dscene-spark');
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

test('character category tabs expose 9 crawlable hrefs and resolve query params cleanly', async () => {
  const { CHARACTER_CATEGORY_TABS, resolveCharacterCategory } = await import(
    '../../lib/catalog-filters.ts'
  );
  assert.equal(CHARACTER_CATEGORY_TABS.length, 9);
  assert.equal(CHARACTER_CATEGORY_TABS[0].href, '/');
  assert.equal(CHARACTER_CATEGORY_TABS[1].href, '/?category=anime');
  assert.equal(
    CHARACTER_CATEGORY_TABS.find((t) => t.label === 'Slice of Life')?.href,
    '/?category=slice-of-life'
  );
  assert.equal(resolveCharacterCategory(null), 'All Canon');
  assert.equal(resolveCharacterCategory(''), 'All Canon');
  assert.equal(resolveCharacterCategory('anime'), 'Anime');
  assert.equal(resolveCharacterCategory('SLICE-OF-LIFE'), 'Slice of Life');
  assert.equal(resolveCharacterCategory('Slice of Life'), 'Slice of Life');
  assert.equal(resolveCharacterCategory('helper'), 'Mentor');
  assert.equal(resolveCharacterCategory('unknown-slug'), 'All Canon');
});

test('story origin tabs expose 3 public crawlable hrefs and resolve query params cleanly', async () => {
  const { STORY_ORIGIN_TABS, resolveStoryOriginFilter } = await import(
    '../../lib/catalog-filters.ts'
  );
  assert.deepEqual(
    STORY_ORIGIN_TABS.map((t) => t.href),
    ['/stories', '/stories?origin=wiki', '/stories?origin=original']
  );
  assert.equal(resolveStoryOriginFilter(null), 'all');
  assert.equal(resolveStoryOriginFilter('wiki'), 'wiki');
  assert.equal(resolveStoryOriginFilter('ORIGINAL'), 'original');
  assert.equal(resolveStoryOriginFilter('mine'), 'all');
  assert.equal(resolveStoryOriginFilter('other'), 'all');
});
