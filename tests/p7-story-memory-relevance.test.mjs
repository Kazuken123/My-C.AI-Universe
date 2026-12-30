import assert from 'node:assert/strict';
import test from 'node:test';
import { SemanticMemoryService } from '../backend/services/memory.service.js';

const sessionId = 'session-a';
const storyId = 'story-a';
const scope = { sessionId, storyId };

function memory(id, content = 'seaside', fields = {}) {
  return { id, content, kind: 'event', ...scope, ...fields };
}

const recent = Array.from({ length: 4 }, (_, index) => memory(`recent-${index + 1}`));
const boundaryTerms = Array.from({ length: 24 }, (_, index) => `term${index}`);
const boundaryContent = ['lantern', ...boundaryTerms].join(' ');

test('keeps only the bounded recent floor when no older row is relevant', async () => {
  const service = new SemanticMemoryService({}, {});
  const preloadedMemories = [
    memory('chronicle', 'lantern', { kind: 'chronicle' }),
    ...recent,
    memory('zero', 'orchard'),
    memory('below-floor', `${boundaryContent} extra`)
  ];

  for (const query of ['  ', 'the and is', 'lantern']) {
    const result = await service.retrieveHybridStoryMemories({ ...scope, query, preloadedMemories });
    assert.deepEqual(result, recent, `query ${JSON.stringify(query)}`);
  }
  assert.deepEqual(await service.retrieveHybridStoryMemories({
    ...scope, recentLimit: 2, preloadedMemories
  }), recent.slice(0, 2));
});

test('prepares the query once and ranks older rows by score and input order at the cutoff', async (t) => {
  const service = new SemanticMemoryService({}, {});
  const prepareQuery = t.mock.method(service, 'prepareQuery');
  const firstBoundary = memory('first-at-floor', boundaryContent);
  const secondBoundary = memory('second-at-floor', [...boundaryTerms, 'lantern'].join(' '));
  const strongest = memory('exact-match', 'lantern');
  const preloadedMemories = [
    ...recent,
    firstBoundary,
    memory('below-floor', `${boundaryContent} extra`),
    memory('zero', null),
    secondBoundary,
    strongest
  ];

  const result = await service.retrieveHybridStoryMemories({
    ...scope, query: ' lantern ', preloadedMemories
  });
  assert.deepEqual(result, [...recent, strongest, firstBoundary, secondBoundary]);
  assert.equal(prepareQuery.mock.callCount(), 1);
  assert.deepEqual(prepareQuery.mock.calls[0].arguments, ['lantern']);

  assert.deepEqual(await service.retrieveHybridStoryMemories({
    ...scope, query: 'lantern', semanticLimit: 2, preloadedMemories
  }), [...recent, strongest, firstBoundary]);
});

test('filters chronicle and foreign scopes before taking recent or semantic rows for every source', async () => {
  const service = new SemanticMemoryService({}, {});
  const legacy = { id: 'legacy', kind: 'event', content: 'lantern' };
  const raw = { ...legacy, id: 'matching-aliases', session_id: sessionId, story_id: storyId };
  const foreignStory = memory('foreign-story', 'lantern', { storyId: 'story-b' });
  const foreignStoryAlias = { ...raw, id: 'foreign-story-alias', story_id: 'story-b' };
  const conflictingStoryAlias = memory('conflicting-story-alias', 'lantern', { story_id: 'story-b' });
  const rows = [
    memory('chronicle', 'lantern', { kind: 'chronicle' }),
    memory('foreign-session', 'lantern', { sessionId: 'session-b' }),
    { ...raw, id: 'foreign-session-alias', session_id: 'session-b' },
    ...recent,
    foreignStory,
    foreignStoryAlias,
    memory('conflicting-session-alias', 'lantern', { session_id: 'session-b' }),
    conflictingStoryAlias,
    legacy,
    raw
  ];

  for (const source of [
    { preloadedMemories: rows },
    { storyRepo: { getStoryMemories: async () => rows } },
    { storyRepo: { findMemoriesBySession: async () => rows } }
  ]) {
    const result = await service.retrieveHybridStoryMemories({ ...scope, query: 'lantern', ...source });
    assert.deepEqual(result, [...recent, legacy, raw]);
  }

  const resultWithoutStoryId = await service.retrieveHybridStoryMemories({
    sessionId, query: 'lantern', preloadedMemories: rows
  });
  assert.deepEqual(resultWithoutStoryId, [...recent, foreignStory, foreignStoryAlias, conflictingStoryAlias, legacy, raw]);
});

test('fuses scoped Python hints with lexical scores and falls back when the sidecar fails', async (t) => {
  const lexical = memory('lexical', 'lantern harbor wind rain');
  const weakerLexical = memory('weaker-lexical', 'lantern harbor wind rain fog');
  const blended = memory('blended', boundaryContent);
  const embeddingOnly = memory('embedding-only', 'market');
  const belowFloor = memory('below-fused-floor', 'orchard');
  const preloadedMemories = [...recent, lexical, weakerLexical, blended, embeddingOnly, belowFloor];
  const hints = [
    { id: 'lexical', similarity: 0.2 },
    { id: 'blended', similarity: 0.95 },
    { id: 'embedding-only', similarity: 0.9 },
    { id: 'below-fused-floor', similarity: 0.25 },
    { id: 'foreign-row', similarity: 1 }
  ];
  const retrieveMemories = t.mock.fn(async () => hints);
  const service = new SemanticMemoryService({}, { retrieveMemories });
  const args = { ...scope, query: ' lantern ', preloadedMemories };

  assert.deepEqual(await service.retrieveHybridStoryMemories(args), [
    ...recent, blended, embeddingOnly, lexical, weakerLexical
  ]);
  assert.equal(retrieveMemories.mock.callCount(), 1);
  assert.deepEqual(retrieveMemories.mock.calls[0].arguments, ['lantern', `story:${storyId}`, 12, 0.2, sessionId]);

  retrieveMemories.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.deepEqual(await service.retrieveHybridStoryMemories(args), [...recent, lexical, weakerLexical, blended]);
});

test('uses qualified Python hints for stopwords and skips the sidecar for blank input', async (t) => {
  const older = memory('older', 'market');
  const retrieveMemories = t.mock.fn(async () => [{ id: older.id, similarity: 0.19 }]);
  const service = new SemanticMemoryService({}, { retrieveMemories });
  const preloadedMemories = [...recent, older];
  const args = { ...scope, preloadedMemories };

  assert.deepEqual(await service.retrieveHybridStoryMemories({ ...args, query: '  ' }), recent);
  assert.equal(retrieveMemories.mock.callCount(), 0);
  assert.deepEqual(await service.retrieveHybridStoryMemories({ ...args, query: 'the and is' }), recent);
  retrieveMemories.mock.mockImplementation(async () => [{ id: older.id, similarity: 0.8 }]);
  assert.deepEqual(await service.retrieveHybridStoryMemories({ ...args, query: 'the and is' }), [...recent, older]);
});
