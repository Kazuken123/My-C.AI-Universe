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

test('all public and protected route families assign one shell role and one selected workspace section', async () => {
  const { resolveWorkspaceRoute, workspaceAriaCurrent } = await import('../../lib/routes.ts');
  const cases = [
    ['/', 'browse', 'discover', 'page', 'characters', null],
    ['/characters/', 'browse', 'discover', 'location', 'characters', null],
    ['/stories', 'browse', 'stories', 'page', 'stories', null],
    ['/stories/a%2Fb', 'browse', 'stories', 'location', null, null],
    ['/create', 'studio', 'create', 'page', null, null],
    ['/characters/create', 'studio', 'create', 'location', null, null],
    ['/stories/create', 'studio', 'create', 'location', null, null],
    ['/chat', 'reader', 'chats', 'location', null, 'character'],
    ['/chat/kana', 'reader', 'chats', 'location', null, 'character'],
    ['/chat/story', 'reader', 'chats', 'location', null, 'story'],
    ['/chat/story/oshi', 'reader', 'chats', 'location', null, 'story'],
    ['/chats', 'workbench', 'chats', 'page', null, null],
    ['/personas', 'workbench', 'personas', 'page', null, null],
    ['/profile', 'workbench', 'profile', 'page', null, null],
    ['/settings', 'workbench', 'settings', 'page', null, null],
    ['/auth', 'auth', null, undefined, null, null],
    ['/reset-password', 'auth', null, undefined, null, null],
    ['/profile-setup', 'auth', null, undefined, null, null],
    ['/response-lab', 'standalone', null, undefined, null, null],
    ['/admin', 'operations', 'admin', 'page', null, null],
    ['/_not-found', 'workbench', null, undefined, null, null],
    ['/chatty', 'workbench', null, undefined, null, null],
    ['/stories-form', 'workbench', null, undefined, null, null],
    ['/authentic', 'workbench', null, undefined, null, null],
  ];
  const allSections = ['discover', 'stories', 'create', 'chats', 'personas', 'profile', 'settings', 'admin'];
  for (const [pathname, role, section, current, discoverMode, readerMode] of cases) {
    const route = resolveWorkspaceRoute(pathname);
    assert.deepEqual(route, { role, section, current, discoverMode, readerMode }, pathname);
    assert.deepEqual(allSections.filter(item => workspaceAriaCurrent(route, item)), section ? [section] : [], pathname);
  }
});

test('static query story lobby retains browse rail but is not the catalogue page', async () => {
  const { resolveWorkspaceRoute } = await import('../../lib/routes.ts');
  assert.deepEqual(resolveWorkspaceRoute('/stories', 'oshi'), {
    role: 'browse', section: 'stories', current: 'location', discoverMode: null, readerMode: null,
  });
  assert.equal(resolveWorkspaceRoute('/stories', null).discoverMode, 'stories');
  assert.equal(resolveWorkspaceRoute('/chat', 'story').readerMode, 'character');
});

test('mobile reader keeps a route-specific return outside the busy loading skeleton', async () => {
  const { readFileSync } = await import('node:fs');
  const read = rel => readFileSync(new URL('../../' + rel, import.meta.url), 'utf8');
  const shell = read('components/layout/shell-layout.tsx');
  const css = read('styles/base.css');
  const skeleton = read('components/chat/chat-skeleton.tsx');
  assert.match(shell, /<Link href=\{route\.readerMode === 'story' \? '\/stories' : '\/'\} className="reader-fallback-return">[\s\S]*?<\/Link>[\s\S]*?\{children\}/);
  assert.match(skeleton, /className="atlas-chat-reader atlas-chat-loading" aria-busy="true"/);
  assert.match(css, /\.main-workspace\[data-workspace-role="reader"\]:has\(> \.atlas-chat-loading\) > \.reader-fallback-return\s*\{[^}]*display: inline-flex/);
  assert.match(css, /\.main-workspace\[data-workspace-role="reader"\]:has\(> \.atlas-chat-loading\) > \.atlas-chat-loading\s*\{[^}]*flex: 1 1 0%;[^}]*min-height: 0;[^}]*overflow-y: auto/);
});
