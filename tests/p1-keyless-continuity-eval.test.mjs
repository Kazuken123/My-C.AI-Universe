import assert from 'node:assert/strict';
import { devNull } from 'node:os';
import test from 'node:test';
import { evaluateRegenerationExclusions, evaluateTurnAlternation } from '../scripts/eval/metrics.mjs';

test('production continuity builders and fixed reply scores run with no provider keys or fetch', async () => {
  const providerKeys = [
    'GEMINI_API_KEY',
    'OPENAI_API_KEY',
    'MODAL_API_KEY',
    'CLOUD_OSS_API_KEY',
    'FISH_AUDIO_API_KEY'
  ];
  const originalEnv = new Map(
    [...providerKeys, 'NODE_ENV', 'DOTENV_CONFIG_PATH'].map(key => [key, process.env[key]])
  );
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  try {
    for (const key of providerKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    // The production config imports dotenv. Keep local .env files out of this test.
    process.env.DOTENV_CONFIG_PATH = devNull;
    globalThis.fetch = () => {
      fetchCalls++;
      throw new Error('Network fetch blocked in keyless continuity eval');
    };

    const { runKeylessContinuityEval } = await import('../scripts/eval/continuity-eval.mjs');
    const { continuity, regeneration, replyAggregate, suiteMetrics } = runKeylessContinuityEval();
    assert.equal(fetchCalls, 0);
    for (const key of providerKeys) assert.equal(process.env[key], undefined, key);

    const { chatGreetingFirst, chatContinuation, storyAutoPlay } = continuity;
    for (const { alternation } of [chatGreetingFirst, chatContinuation, storyAutoPlay]) {
      assert.equal(alternation.passed, true, alternation.failures.join(', '));
      assert.deepEqual(alternation.roles, ['user', 'model', 'user']);
    }
    assert.equal(chatGreetingFirst.turns[0].text, '[Scene Start]');
    assert.equal(chatContinuation.turns[0].text, 'What changed?');
    assert.equal(chatContinuation.turns[1].text, 'The platform lights went out.\n\nThen the signal turned red.');
    assert.equal(storyAutoPlay.turns[0].text, '[Story Scene Begins]');
    assert.equal(storyAutoPlay.turns[1].text, 'Mara checks the platform clock.');
    assert.match(storyAutoPlay.turns[2].text, /^\*\[Auto-Play: Advance the scene/);
    assert.match(storyAutoPlay.systemInstruction, /interactive story "Last Signal"/);

    assert.deepEqual(regeneration.excludeVariants, [
      'The west platform is closed.',
      'I checked the signal twice.'
    ]);
    for (const checks of [regeneration.checks, regeneration.characterPromptChecks]) {
      assert.deepEqual(checks, {
        passed: true,
        hasDirective: true,
        missingExcluded: [],
        leakedBoilerplate: [],
        failures: []
      });
    }

    const expectedStorytelling = {
      evaluatedTurns: 4,
      passedTurns: 1,
      overallPassRate: 0.25,
      checkPassRates: {
        proactiveInitiative: 0.5,
        noTieBreakerHandoff: 0.75,
        noUserGodmodding: 0.75,
        noAiSlop: 0.75
      }
    };
    assert.deepEqual(replyAggregate.storytellingEval, expectedStorytelling);
    assert.deepEqual(suiteMetrics.storytellingEval, expectedStorytelling);
    assert.equal(replyAggregate.controlsUserCount, 1);
    assert.equal(replyAggregate.tieBreakerHandoffHits, 1);
    assert.equal(replyAggregate.optionMenuCount, 1);
    assert.deepEqual(replyAggregate.bannedHits, ['tapestry']);
    assert.equal(replyAggregate.proactiveBeatRate, 0.25);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('keyless prompts use the current input and selected history for lore, never discarded variants', async () => {
  const { DEFAULT_CONTINUITY_FIXTURES, runKeylessContinuityEval } = await import('../scripts/eval/continuity-eval.mjs');
  const story = {
    title: 'The Ink Quay',
    lorebooks: ['tidebell', 'quillhook', 'cinderbar'].map(keyword => ({
      id: keyword, title: keyword, keywords: [keyword], content: `lore-${keyword}`
    }))
  };
  const { continuity } = runKeylessContinuityEval({
    ...DEFAULT_CONTINUITY_FIXTURES,
    turnCases: [{
      id: 'quay', character: story, options: { story }, userMsg: 'Sound the tidebell.',
      messages: [{
        role: 'model', content: 'cinderbar', selectedVariantIndex: 1,
        variants: [{ text: 'cinderbar' }, { text: 'quillhook' }]
      }]
    }]
  });
  const { systemInstruction } = continuity.quay;
  assert.match(systemInstruction, /lore-tidebell/);
  assert.match(systemInstruction, /lore-quillhook/);
  assert.doesNotMatch(systemInstruction, /lore-cinderbar/);
});

test('continuity scorers flag invalid turns and incomplete regeneration instructions', () => {
  assert.equal(evaluateTurnAlternation([]).passed, false);
  for (const tag of ['<thought>hidden</thought>', '[[REL_STATE:{}]]', '[[STORY_STATE:{}]]']) {
    assert.deepEqual(evaluateTurnAlternation([
      { role: 'user', text: 'Continue.' },
      { role: 'model', text: tag }
    ]).failures, ['noLeakedStateTags']);
  }
  assert.deepEqual(evaluateTurnAlternation([
    { role: 'model', text: 'Hello.' },
    { role: 'model', text: 'Welcome.' }
  ]).failures, ['startsWithUser', 'strictlyAlternating']);
  assert.deepEqual(evaluateRegenerationExclusions('Fallback marker.', ['Prior take.'], ['Fallback marker.']), {
    passed: false,
    hasDirective: false,
    missingExcluded: ['Prior take.'],
    leakedBoilerplate: ['Fallback marker.'],
    failures: ['hasDirective', 'missingExcluded', 'leakedBoilerplate']
  });
});
