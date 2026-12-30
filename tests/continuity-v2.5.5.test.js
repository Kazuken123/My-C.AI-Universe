import assert from 'node:assert/strict';
import { generateCharacterPrompt } from '../backend/ai/prompt/characterPrompt.js';

// Load the production gateway with the backend test configuration.
process.env.NODE_ENV = 'test';
const { buildNormalizedTurns, buildSystemInstruction } = await import('../backend/ai/ai-gateway.js');

console.log('🧪 Running v2.5.5 Dynamic Character Continuity & Alternation Tests...\n');

// Test 1: Prompt structure with dynamic evolution & anti-melodrama
const sampleChar = {
  name: 'Kana Arima',
  tagline: 'Young Actress',
  personality: 'Sharp-tongued and tsundere externally, loyal and caring internally.',
  systemPrompt: 'You are Kana Arima.'
};

const standardPrompt = generateCharacterPrompt(sampleChar, {
  persona: { name: 'Producer' }
});

assert.ok(standardPrompt.includes('Dynamic Character Evolution & Contextual Adaptation (CRITICAL)'), 'Prompt must include dynamic evolution rule');
assert.ok(standardPrompt.includes('Turn-to-Turn Logical Continuity (Anti-Contradiction Rule)'), 'Prompt must include turn-to-turn anti-contradiction rule');
assert.ok(standardPrompt.includes('atomic, vaporized, short-circuits, unadulterated, shatters'), 'Prompt must forbid melodramatic buzzwords');
console.log('✅ 1. generateCharacterPrompt: Dynamic evolution, continuity and anti-melodrama rules verified');

// Test 2: Alternative take directive when regenerating
const regenOptions = {
  persona: { name: 'Producer' },
  isRegenerate: true,
  excludeVariants: ['Hah?! What are you even saying?!', 'I was not waiting for you!']
};
for (const prompt of [generateCharacterPrompt(sampleChar, regenOptions), buildSystemInstruction(sampleChar, regenOptions)]) {
  assert.ok(prompt.includes('[ALTERNATIVE TAKE DIRECTIVE]'), 'Regen prompt must include ALTERNATIVE TAKE DIRECTIVE');
  for (const variant of regenOptions.excludeVariants) {
    assert.ok(prompt.includes(variant), 'Regen prompt must list each excluded variant');
  }
}
console.log('✅ 2. Regeneration: Character prompt and gateway system instruction exclude prior takes');

// Test 3: Production turn normalization and scene start
// Scenario A: First message is model greeting -> must prepend [Scene Start]
const historyWithGreetingFirst = [
  { role: 'model', content: 'Kana: "Hello there."' }
];
const contentsA = buildNormalizedTurns({ character: sampleChar, memory: historyWithGreetingFirst, userMsg: 'Hello Kana' });
assert.equal(contentsA[0].role, 'user', 'First turn must be user');
assert.equal(contentsA[0].text, '[Scene Start]');
assert.equal(contentsA[1].role, 'model');
assert.equal(contentsA[2].role, 'user');
assert.equal(contentsA[2].text, 'Hello Kana');
console.log('✅ 3. Contents Alternation: First model greeting prepended with [Scene Start]');

// Scenario B: Scene Continuation creates consecutive model turns -> must merge
const historyWithContinuation = [
  { role: 'user', content: 'What are you doing?' },
  { role: 'model', content: '<thought>Private reasoning.</thought>Part 1 of monologue.' },
  { role: 'model', content: 'Part 2 of monologue from Continue Scene.\n[[REL_STATE:{"intent":"neutral"}]]' }
];
const contentsB = buildNormalizedTurns({ character: sampleChar, memory: historyWithContinuation, userMsg: 'Continue' });
assert.equal(contentsB.length, 3, 'Consecutive model turns must be merged into 1');
assert.equal(contentsB[0].role, 'user');
assert.equal(contentsB[1].role, 'model');
assert.equal(contentsB[1].text, 'Part 1 of monologue.\n\nPart 2 of monologue from Continue Scene.');
assert.equal(contentsB[2].role, 'user');
console.log('✅ 4. Contents Alternation: Consecutive model messages cleanly merged with \\n\\n');

// Test 4: Memory Query enrichment for short user responses
function computeQueryForMemory(effectiveHistory, message, lastMessage, characterName) {
  const lastHistoryText = effectiveHistory.length > 0
    ? effectiveHistory[effectiveHistory.length - 1].content || ''
    : '';
  const rawQueryText = (message || lastMessage || '').trim();
  return (rawQueryText.length > 0 && rawQueryText.length < 30 && lastHistoryText)
    ? `${lastHistoryText.slice(-200)} ${rawQueryText}`
    : (rawQueryText || lastHistoryText.slice(-200) || characterName);
}

const mockHistory = [
  { role: 'model', content: 'I am rehearsing the dance moves for the upcoming B-Komachi concert at the Tokyo Dome.' }
];

const shortUserQuery = computeQueryForMemory(mockHistory, 'Really?', '', 'Kana Arima');
assert.ok(shortUserQuery.includes('Tokyo Dome'), 'Short query must include preceding context');
assert.ok(shortUserQuery.endsWith('Really?'), 'Short query must append user text');

const longUserQuery = computeQueryForMemory(mockHistory, 'Tell me more about your favorite bell pepper snacks and recipes', '', 'Kana Arima');
assert.equal(longUserQuery, 'Tell me more about your favorite bell pepper snacks and recipes');
console.log('✅ 5. Memory Query: Context-aware query enrichment verified for short prompts');

console.log('\n✨ All v2.5.5 continuity and turn-alternation unit tests passed successfully!');
