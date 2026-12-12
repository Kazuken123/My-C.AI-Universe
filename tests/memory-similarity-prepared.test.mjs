import test from 'node:test';
import assert from 'node:assert/strict';
import { SemanticMemoryService } from '../backend/services/memory.service.js';
import { ResponseLabService } from '../backend/services/response-lab.service.js';

/**
 * Reference O(|Q| * |M|) similarity implementation matching the original computeSimilarity algorithm.
 */
function referenceComputeSimilarity(service, query, memoryText) {
  const qTokens = service.tokenize(query);
  const mTokens = service.tokenize(memoryText);
  if (qTokens.length === 0 || mTokens.length === 0) return 0.1;

  const qFreq = new Map();
  const mFreq = new Map();
  for (const t of qTokens) qFreq.set(t, (qFreq.get(t) || 0) + 1);
  for (const t of mTokens) mFreq.set(t, (mFreq.get(t) || 0) + 1);

  let dotProduct = 0;
  let qNorm = 0;
  let mNorm = 0;

  for (const [term, count] of qFreq.entries()) {
    qNorm += count * count;
    if (mFreq.has(term)) {
      dotProduct += count * mFreq.get(term);
    } else {
      for (const [mTerm, mCount] of mFreq.entries()) {
        if (mTerm.startsWith(term) || term.startsWith(mTerm)) {
          dotProduct += 0.6 * count * mCount;
        }
      }
    }
  }

  for (const count of mFreq.values()) {
    mNorm += count * count;
  }

  const denom = Math.sqrt(qNorm) * Math.sqrt(mNorm);
  return denom > 0 ? Math.min(1, dotProduct / denom) : 0;
}

function assertClose(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) <= 1e-12,
    `${message}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`
  );
}

test('computeSimilarity and computeSimilarityPrepared match reference scores across edge cases', () => {
  const service = new SemanticMemoryService({}, {});
  const cases = [
    // Exact matches and repeated tokens
    ['coffee morning tea', 'coffee morning tea', 'exact match'],
    ['coffee coffee tea', 'coffee tea tea', 'repeated tokens'],
    ['dragon sword castle', 'ocean whale coral', 'disjoint tokens'],

    // Bidirectional prefix matches
    ['run fast', 'running faster', 'mTerm startsWith qTerm'],
    ['running faster', 'run fast', 'qTerm startsWith mTerm'],
    ['star starting', 'start', 'both shorter and longer query terms match mTerm'],
    ['start', 'star starting', 'mTerm has both shorter and longer terms'],

    // Mixed exact-plus-prefix terms in memory (must NOT add 0.6 prefix weight for exact match)
    ['running', 'running run', 'memory has exact match and strict prefix'],
    ['run', 'run running', 'memory has exact match and superstring'],
    ['run running runner', 'run runs runner', 'overlapping prefix family in query and memory'],
    ['run running runner runs', 'run runner running run', 'multiple overlapping exact and prefix terms with duplicates'],
    ['play playing player', 'play played playground', 'mixed stem family'],
    ['cat caterpillar catalog', 'cat catalog caterpillar cat', 'nested 3-level prefix chain'],

    // Unicode tokens (Vietnamese diacritics, CJK, accented Latin)
    ['kỷ niệm buổi chiều ở quán cà phê', 'kỷ niệm quán cà phê buổi sáng', 'Vietnamese diacritics'],
    ['thành phố hoàng hôn', 'thành phố cũ kỹ và hoàng hôn tím', 'Vietnamese exact + partial'],
    ['魔法使い 冒険', '魔法 冒険者 物語', 'CJK prefix overlap'],
    ['café résumé naïve', 'café résumés naïvely', 'accented Latin prefixes'],

    // Empty, non-string, and stop-word-only inputs
    ['', 'valid memory text', 'empty query'],
    ['valid query text', '', 'empty memory'],
    ['', '', 'both empty'],
    [null, 'valid memory text', 'null query'],
    [undefined, 'valid memory text', 'undefined query'],
    [12345, 'valid memory text', 'numeric query'],
    ['valid query text', null, 'null memory'],
    ['the and is of to', 'valid memory text', 'stop-word-only query'],
    ['valid query text', 'the and is of to', 'stop-word-only memory'],
    ['và của là tôi bạn', 'memory content here', 'Vietnamese stop-word-only query'],
    ['a b c', 'valid memory text', 'single-char tokens filtered out']
  ];

  for (const [query, memoryText, label] of cases) {
    const expected = referenceComputeSimilarity(service, query, memoryText);
    const viaWrapper = service.computeSimilarity(query, memoryText);
    const viaPrepared = service.computeSimilarityPrepared(service.prepareQuery(query), memoryText);
    assertClose(viaWrapper, expected, `wrapper (${label})`);
    assertClose(viaPrepared, expected, `prepared (${label})`);
  }
});

test('computeSimilarityPrepared matches reference across randomized prefix-heavy corpus', () => {
  const service = new SemanticMemoryService({}, {});
  const vocab = [
    'ru', 'run', 'runs', 'runn', 'running', 'runner', 'runners',
    'st', 'sta', 'star', 'start', 'starts', 'starting', 'starter',
    'mem', 'memo', 'memory', 'memories', 'memorable',
    'cà', 'càphê', 'nhớ', 'nhớnhung', 'kỷniệm',
    '茶', '茶道', '茶屋', '物語', '物語集',
    'the', 'and', 'with', 'from'
  ];

  // Deterministic PRNG (Mulberry32)
  let seed = 0x51a7c3;
  const nextInt = (max) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
  const makeSentence = (len) => Array.from({ length: len }, () => vocab[nextInt(vocab.length)]).join(' ');

  for (let q = 0; q < 25; q++) {
    const query = makeSentence(nextInt(12));
    const prepared = service.prepareQuery(query);
    for (let m = 0; m < 25; m++) {
      const memory = makeSentence(nextInt(16));
      const expected = referenceComputeSimilarity(service, query, memory);
      const actual = service.computeSimilarityPrepared(prepared, memory);
      assertClose(actual, expected, `fuzz q=${q} m=${m} ("${query}" vs "${memory}")`);
    }
  }
});

test('empty or stop-word-only prepared query returns 0.1 immediately without tokenizing memory', () => {
  const service = new SemanticMemoryService({}, {});
  let tokenizeCalls = 0;
  const origTokenize = service.tokenize.bind(service);
  service.tokenize = (text) => {
    tokenizeCalls++;
    return origTokenize(text);
  };

  const prepared = service.prepareQuery('the and is of');
  assert.equal(prepared.empty, true);
  assert.equal(tokenizeCalls, 1);

  assert.equal(service.computeSimilarityPrepared(prepared, 'important memory content'), 0.1);
  assert.equal(service.computeSimilarityPrepared(prepared, 'another memory content'), 0.1);
  assert.equal(tokenizeCalls, 1, 'memory texts must not be tokenized when prepared query is empty');
});

test('retrieveRelevantMemories tokenizes query once and preserves recency boost and tie ordering', async () => {
  const fakeMemories = Array.from({ length: 12 }, (_, idx) => ({
    id: `mem_${idx}`,
    content: idx % 3 === 0
      ? 'Shared running adventure in the northern forest'
      : `Unrelated entry number ${idx} about pottery`,
    toJSON() {
      return { id: this.id, content: this.content };
    }
  }));

  const service = new SemanticMemoryService(
    { findForContext: async () => fakeMemories },
    { retrieveMemories: async () => null }
  );

  const query = 'running northern adventure';
  let queryTokenizeCount = 0;
  const origTokenize = service.tokenize.bind(service);
  service.tokenize = (text) => {
    if (text === query) queryTokenizeCount++;
    return origTokenize(text);
  };

  const results = await service.retrieveRelevantMemories(query, 'char_1', 4, 'sess_1');
  assert.equal(queryTokenizeCount, 1, 'retrieveRelevantMemories must tokenize query only once');
  assert.equal(results.length, 4);

  // Verify exact score parity including recency boost and ordering
  const expected = fakeMemories.map((mem, idx) => {
    const sim = referenceComputeSimilarity(service, query, mem.content);
    const recencyBoost = ((idx + 1) / fakeMemories.length) * 0.12;
    return { id: mem.id, content: mem.content, similarity: Number((sim + recencyBoost).toFixed(3)) };
  }).sort((a, b) => b.similarity - a.similarity).slice(0, 4);

  assert.deepEqual(results, expected);
});

test('addMemory tokenizes cleanContent once across deduplication candidates', async () => {
  const existing = Array.from({ length: 8 }, (_, idx) => ({
    id: `mem_${idx}`,
    sessionId: 'sess_1',
    content: `Distinct memory candidate ${idx} about astronomy and constellations`
  }));

  const saved = [];
  const service = new SemanticMemoryService(
    {
      findForContext: async () => existing,
      save: async (m) => { saved.push(m); }
    },
    { addMemory: async () => null }
  );

  const newContent = 'User loves rainy afternoons and warm jazz melodies';
  let contentTokenizeCount = 0;
  const origTokenize = service.tokenize.bind(service);
  service.tokenize = (text) => {
    if (text === newContent) contentTokenizeCount++;
    return origTokenize(text);
  };

  const created = await service.addMemory(`  ${newContent}  `, 'char_1', 'conversation', 'sess_1');
  assert.ok(created);
  assert.equal(saved.length, 1);
  assert.equal(contentTokenizeCount, 1, 'addMemory must tokenize cleanContent only once');
});

test('ResponseLabService.generate tokenizes query once, scores each memory once, and preserves tie order', async () => {
  const memorySvc = new SemanticMemoryService({}, {});
  const memories = Array.from({ length: 10 }, (_, idx) => ({
    id: `m_${idx}`,
    content: idx === 2 || idx === 7
      ? 'We promised to meet at the lantern festival'
      : `Background note ${idx} with neutral details`
  }));

  const query = 'Do you remember our lantern festival promise from last autumn?';
  let queryTokenizeCount = 0;
  let prepareQueryCount = 0;
  let scoredCount = 0;

  const origTokenize = memorySvc.tokenize.bind(memorySvc);
  memorySvc.tokenize = (text) => {
    if (text === query) queryTokenizeCount++;
    return origTokenize(text);
  };
  const origPrepare = memorySvc.prepareQuery.bind(memorySvc);
  memorySvc.prepareQuery = (q) => {
    prepareQueryCount++;
    return origPrepare(q);
  };
  const origPreparedSim = memorySvc.computeSimilarityPrepared.bind(memorySvc);
  memorySvc.computeSimilarityPrepared = (pq, text) => {
    scoredCount++;
    return origPreparedSim(pq, text);
  };

  let preparedArgs = null;
  let trialState = {
    id: 'trial_1',
    revision: 1,
    message: query,
    prepared: null,
    batches: [{ id: 'batch_1', comparison: false, candidates: [] }],
    context: {
      provider: 'gemini',
      reasoningLevel: 'off',
      character: { id: 'char_1', name: 'Aoi' },
      state: { relationshipStage: 'Friend', relationshipMood: 'Calm' },
      history: [{ role: 'model', content: 'Hello there.' }],
      persona: null,
      pinnedMessages: [],
      memories,
      storySummary: '',
      setup: ''
    }
  };

  const labService = new ResponseLabService({
    repo: {
      mutate: async (_id, _uid, _rev, fn) => {
        fn(trialState);
        trialState.revision += 1;
        return trialState;
      }
    },
    memories: memorySvc,
    prepare: async (args) => {
      preparedArgs = args;
      return {
        evaluatedState: { relationshipStage: 'Friend', relationshipMood: 'Calm' },
        aiOptions: {}
      };
    },
    preferences: { forContext: async () => null },
    providers: {
      gemini: {
        modelName: 'test-model',
        generateReply: async () => JSON.stringify({ alternatives: [] })
      }
    }
  });

  await labService.generate('user_1', trialState);

  assert.equal(prepareQueryCount, 1, 'prepareQuery must be called once');
  assert.equal(queryTokenizeCount, 1, 'query must be tokenized once');
  assert.equal(scoredCount, memories.length, 'each memory must be scored once (Schwartzian transform)');
  assert.ok(preparedArgs);
  assert.equal(preparedArgs.memories.length, 4);
  // Tied top memories m_2 and m_7 must preserve original relative order
  assert.equal(preparedArgs.memories[0].id, 'm_2');
  assert.equal(preparedArgs.memories[1].id, 'm_7');
});

test('ResponseLabService.generate falls back to computeSimilarity for minimal memory mocks', async () => {
  const memories = [
    { id: 'm_low', content: 'low' },
    { id: 'm_high', content: 'high' },
    { id: 'm_mid1', content: 'mid1' },
    { id: 'm_mid2', content: 'mid2' },
    { id: 'm_zero', content: 'zero' }
  ];
  const scoreMap = { low: 0.2, high: 0.95, mid1: 0.5, mid2: 0.5, zero: 0.0 };
  let computeCalls = 0;

  // Minimal mock exposing ONLY computeSimilarity (no prepareQuery / computeSimilarityPrepared)
  const minimalMemoryMock = {
    computeSimilarity(_query, text) {
      computeCalls++;
      return scoreMap[text] ?? 0;
    }
  };

  let preparedArgs = null;
  const trialState = {
    id: 'trial_min',
    revision: 1,
    message: 'A sufficiently long message to avoid prepending history context',
    prepared: null,
    batches: [{ id: 'batch_min', comparison: false, candidates: [] }],
    context: {
      provider: 'gemini',
      reasoningLevel: 'off',
      character: { id: 'char_1', name: 'Aoi' },
      state: { relationshipStage: 'Friend', relationshipMood: 'Calm' },
      history: [{ role: 'model', content: 'Hello.' }],
      persona: null,
      pinnedMessages: [],
      memories,
      storySummary: '',
      setup: ''
    }
  };

  const labService = new ResponseLabService({
    repo: {
      mutate: async (_id, _uid, _rev, fn) => {
        fn(trialState);
        trialState.revision += 1;
        return trialState;
      }
    },
    memories: minimalMemoryMock,
    prepare: async (args) => {
      preparedArgs = args;
      return {
        evaluatedState: { relationshipStage: 'Friend', relationshipMood: 'Calm' },
        aiOptions: {}
      };
    },
    preferences: { forContext: async () => null },
    providers: {
      gemini: {
        modelName: 'test-model',
        generateReply: async () => JSON.stringify({ alternatives: [] })
      }
    }
  });

  await labService.generate('user_1', trialState);

  assert.equal(computeCalls, memories.length, 'minimal mock must still score each memory exactly once');
  assert.deepEqual(
    preparedArgs.memories.map(m => m.id),
    ['m_high', 'm_mid1', 'm_mid2', 'm_low']
  );
});
