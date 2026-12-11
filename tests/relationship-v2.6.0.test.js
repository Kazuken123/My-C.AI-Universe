import assert from 'node:assert/strict';
import { relationshipService } from '../backend/services/relationship.service.js';
import { extractAndStripStateTag } from '../backend/core/llm-state-tags.js';
import { generateCharacterPrompt, buildRecencyStageNote } from '../backend/ai/prompt/characterPrompt.js';
import { Character } from '../backend/models/Character.js';
import { ChatSession, textFingerprint } from '../backend/models/ChatSession.js';

console.log('🧪 Running v2.6.0 Psychological Relationship & Closeness Engine Tests...\n');

// =========================================================================
// Test 1: Character Model & Initial Relationship Seeding
// =========================================================================
const mockCharData = {
  id: 'char_kana_test',
  name: 'Kana Arima',
  tagline: 'Child prodigy actress',
  personality: 'Sharp-tongued, proud, tsundere externally, loyal and caring internally.',
  systemPrompt: 'You are Kana Arima.',
  initial_affinity: 65,
  initial_relationship_stage: 'Crush / Infatuated',
  relationship_dynamic: 'Secretly infatuated but masks vulnerability behind flustered sarcasm'
};

const character = new Character(mockCharData);
assert.equal(character.initial_affinity, 65, 'Character initial_affinity must be 65');
assert.equal(character.initial_relationship_stage, 'Crush / Infatuated', 'Character stage must be Crush / Infatuated');
assert.equal(character.relationship_dynamic, 'Secretly infatuated but masks vulnerability behind flustered sarcasm');

const newSession = new ChatSession({
  id: 'sess_test_1',
  characterId: character.id,
  personaId: 'persona_default',
  provider: 'gemini',
  affinity: character.initial_affinity,
  trust: character.initial_affinity,
  strain: 0,
  relationshipStage: character.initial_relationship_stage,
  relationshipMood: 'Calm'
});

assert.equal(newSession.affinity, 65, 'Session must seed affinity from character');
assert.equal(newSession.trust, 65, 'Session must seed trust from character');
assert.equal(newSession.strain, 0, 'New session starts with 0 conflict strain');
assert.equal(newSession.relationshipStage, 'Crush / Infatuated', 'Session stage matches initial stage');
console.log('✅ 1. Initial Relationship Seeding: Character config properly initializes new ChatSession state');

// =========================================================================
// Test 2: Lovers' Quarrel Inertia & Stage Hysteresis via evaluateAppraisal
// =========================================================================
const devotedSession = new ChatSession({
  id: 'sess_devoted',
  characterId: character.id,
  affinity: 80,
  trust: 75,
  strain: 10,
  relationshipStage: 'Deep Love / Devoted',
  relationshipMood: 'Warm'
});

const quarrelResult = relationshipService.evaluateAppraisal({
  userText: 'Why did you keep this from me?! You always make decisions without asking me!',
  session: devotedSession,
  character,
  appraisal: {
    intent: 'lovers_quarrel',
    userEffort: 'meaningful',
    contextStakes: 'high_stakes',
    affinityDelta: -2,
    trustDelta: -1,
    strainDelta: 15,
    mood: 'Quarreling / Heated'
  }
});

assert.ok(quarrelResult.affinity >= 78, `Affinity (${quarrelResult.affinity}) must retain emotional inertia and remain >= 78`);
assert.ok(quarrelResult.strain > devotedSession.strain, `Strain (${quarrelResult.strain}) must increase during a heated dispute`);
assert.equal(quarrelResult.relationshipMood, 'Quarreling / Heated', 'Immediate mood must reflect appraisal tension');
assert.equal(quarrelResult.relationshipStage, 'Deep Love / Devoted', 'Relationship stage must NOT immediately drop during an isolated couple quarrel');
console.log('✅ 2. Lovers\' Quarrel Inertia: High affinity protected by stage hysteresis while strain accumulates');

// =========================================================================
// Test 3: Chronic Toxicity & Breaking Point (Strain >= 85 Breaches Hysteresis)
// =========================================================================
const strainedSession = new ChatSession({
  id: 'sess_strained',
  characterId: character.id,
  affinity: 60,
  trust: 50,
  strain: 68,
  relationshipStage: 'Crush / Infatuated',
  relationshipMood: 'Hurt / Heartbroken'
});

const toxicTurnResult = relationshipService.evaluateAppraisal({
  userText: 'You are completely pathetic, worthless, and I regret ever caring about you.',
  session: strainedSession,
  character,
  appraisal: {
    intent: 'hostile_or_betrayal',
    userEffort: 'meaningful',
    contextStakes: 'high_stakes',
    affinityDelta: -10,
    trustDelta: -8,
    strainDelta: 20,
    mood: 'Hurt / Heartbroken'
  }
});

assert.ok(toxicTurnResult.affinity < strainedSession.affinity, 'Affinity must drop under hostile appraisal');
assert.ok(toxicTurnResult.trust < strainedSession.trust, 'Trust must break down significantly');
assert.ok(toxicTurnResult.strain >= 85, 'Strain reaches critical breaking threshold (>= 85)');
assert.equal(toxicTurnResult.relationshipStage, 'Close Friend / Confidant', 'Extreme strain >= 85 breaches Crush hysteresis and demotes stage');
console.log('✅ 3. Breaking Point Dynamics: Chronic toxicity with strain >= 85 breaches stage hysteresis');

// =========================================================================
// Test 4: Sincere Apology & Repair Clamping (Repair Restores Safety, Not Romance)
// =========================================================================
const postFightSession = new ChatSession({
  id: 'sess_post_fight',
  characterId: character.id,
  affinity: 78,
  trust: 70,
  strain: 45,
  relationshipStage: 'Deep Love / Devoted',
  relationshipMood: 'Quarreling / Heated'
});

const apologyResult = relationshipService.evaluateAppraisal({
  userText: 'I am so sorry, Kana. I was angry and I spoke carelessly. I never meant to hurt you.',
  session: postFightSession,
  character,
  appraisal: {
    intent: 'rupture_repair',
    userEffort: 'meaningful',
    contextStakes: 'high_stakes',
    affinityDelta: 4,
    trustDelta: 4,
    strainDelta: -25,
    mood: 'Tender / Reconciled'
  }
});

assert.ok(apologyResult.strain < postFightSession.strain, `Strain (${apologyResult.strain}) must decrease after sincere apology`);
assert.ok(apologyResult.trust > postFightSession.trust, 'Trust must recover after sincere repair');
assert.equal(apologyResult.affinity, postFightSession.affinity, 'rupture_repair clamps positive affinity delta to 0 so conflict cannot farm romance');
assert.equal(apologyResult.relationshipMood, 'Tender / Reconciled', 'Mood reflects post-conflict reconciliation');
console.log('✅ 4. Apology & Repair Clamping: Sincere reconciliation discharges strain and restores trust without inflating affinity');

// =========================================================================
// Test 5: Dynamic Character Prompt Relationship Block Injection
// =========================================================================
const testPrompt = generateCharacterPrompt(character, {
  persona: { name: 'Aqua' },
  relationship: {
    affinity: 82,
    trust: 78,
    strain: 15,
    relationshipStage: 'Deep Love / Devoted',
    relationshipMood: 'Warm'
  }
});

assert.ok(testPrompt.includes('[ACTIVE RELATIONSHIP STAGE MANDATE — OVERRIDES BASELINE DISTANCE]'), 'System prompt must include stage mandate block');
assert.ok(testPrompt.includes('Deep Love / Devoted'), 'System prompt must reflect active relationship stage');
assert.ok(testPrompt.includes('+82/100'), 'System prompt must state affinity score');
assert.ok(testPrompt.includes('Warm'), 'System prompt must state active mood');
assert.ok(testPrompt.includes('Secretly infatuated but masks vulnerability behind flustered sarcasm'), 'System prompt must include author dynamic');
assert.ok(testPrompt.includes('High Emotional Inertia (Dual-Layer Realism)'), 'System prompt must enforce dual-layer realism');
assert.ok(testPrompt.includes('[[REL_STATE:'), 'System prompt must include mandatory REL_STATE tag instruction');
console.log('✅ 5. System Prompt Injection: Relationship stage mandate & hidden appraisal tag fully formatted and injected');

// =========================================================================
// Test 6: Persona Vulnerability & Stage Resolution
// =========================================================================
const tsundereChar = {
  personality: 'Tsundere externally, soft inside'
};
const yandereChar = {
  personality: 'Possessive yandere who refuses to let anyone come between them'
};

const tsundereStage = relationshipService.resolveStage(65, tsundereChar);
const yandereStage = relationshipService.resolveStage(95, yandereChar);
const nemesisStage = relationshipService.resolveStage(-85, character);

assert.equal(tsundereStage, 'Crush / Infatuated', 'Affinity 65 maps to Crush / Infatuated');
assert.equal(yandereStage, 'Obsessed / Possessive', 'Affinity 95 with yandere traits maps to Obsessed / Possessive');
assert.equal(nemesisStage, 'Hatred / Nemesis', 'Affinity -85 maps to Hatred / Nemesis');
console.log('✅ 6. Persona Adaptation & Stage Resolution: Stages correctly adapt to affinity and traits');

// =========================================================================
// Test 7: Cold Rejection vs. Supportive Reassurance via evaluateAppraisal
// =========================================================================
const devotedPair = new ChatSession({
  id: 'sess_pair',
  characterId: character.id,
  affinity: 75,
  trust: 70,
  strain: 10,
  relationshipStage: 'Deep Love / Devoted',
  relationshipMood: 'Warm'
});

const rejectionResult = relationshipService.evaluateAppraisal({
  userText: "I don't love you anymore. We are done.",
  session: devotedPair,
  character,
  appraisal: {
    intent: 'hostile_or_betrayal',
    userEffort: 'meaningful',
    contextStakes: 'high_stakes',
    affinityDelta: -5,
    trustDelta: -6,
    strainDelta: 20,
    mood: 'Hurt / Heartbroken'
  }
});

assert.ok(rejectionResult.affinity < devotedPair.affinity, 'Affinity must decrease on cold rejection');
assert.equal(rejectionResult.relationshipMood, 'Hurt / Heartbroken', 'Cold rejection must produce Hurt / Heartbroken mood');
assert.ok(rejectionResult.strain > devotedPair.strain, 'Cold rejection must increase conflict strain');
assert.equal(rejectionResult.relationshipStage, 'Deep Love / Devoted', 'Stage hysteresis holds Deep Love at affinity 70 when strain < 85');

const insecureSession = new ChatSession({
  id: 'sess_insecure',
  characterId: character.id,
  affinity: 50,
  trust: 50,
  strain: 30,
  relationshipStage: 'Close Friend / Confidant',
  relationshipMood: 'Guarded'
});

const reassuranceResult = relationshipService.evaluateAppraisal({
  userText: "You are not worthless, Kana. Don't blame yourself for what happened.",
  session: insecureSession,
  character,
  appraisal: {
    intent: 'affection_or_support',
    userEffort: 'meaningful',
    contextStakes: 'shared_moment',
    affinityDelta: 2,
    trustDelta: 3,
    strainDelta: -10,
    mood: 'Warm'
  }
});

assert.ok(reassuranceResult.strain < insecureSession.strain, 'Reassurance must decrease strain');
assert.ok(reassuranceResult.trust > insecureSession.trust, 'Reassurance must increase trust');
assert.ok(reassuranceResult.affinity >= insecureSession.affinity, 'Reassurance must not penalize affinity');
assert.equal(reassuranceResult.relationshipMood, 'Warm', 'Reassurance should bring Warm mood');
console.log('✅ 7. Appraisal Polarity: Cold rejection and supportive reassurance produce distinct scoring outcomes');

// =========================================================================
// Test 8: Negative Inertia & Repeated-Action Anti-Farming Guard
// =========================================================================
const nemesisSession = new ChatSession({
  id: 'sess_nemesis',
  characterId: character.id,
  affinity: -85,
  trust: -80,
  strain: 40,
  relationshipStage: 'Hatred / Nemesis',
  relationshipMood: 'Hostile / Bitter'
});

const sweetWordsToNemesisResult = relationshipService.evaluateAppraisal({
  userText: 'I love you so much, please forgive me!',
  session: nemesisSession,
  character,
  appraisal: {
    intent: 'affection_or_support',
    userEffort: 'low',
    contextStakes: 'mundane',
    affinityDelta: 2,
    trustDelta: 1,
    strainDelta: -4,
    mood: 'Suspicious / Guarded'
  }
});

assert.equal(sweetWordsToNemesisResult.relationshipMood, 'Suspicious / Guarded', 'Nemesis reacts with Suspicious / Guarded mood');
assert.ok(sweetWordsToNemesisResult.affinity <= -80, 'Affinity must not jump dramatically from a single turn');
assert.equal(sweetWordsToNemesisResult.relationshipStage, 'Hatred / Nemesis', 'Stage must remain Hatred / Nemesis');

const repeatedText = 'You are amazing and I brought you warm tea today.';
const repeatedSession = new ChatSession({
  id: 'sess_repeated',
  characterId: character.id,
  affinity: 40,
  trust: 40,
  strain: 0,
  relationshipStage: 'Close Friend / Confidant',
  relationshipMood: 'Warm',
  narrativeState: { recentActions: [textFingerprint(repeatedText)] }
});
const repeatedResult = relationshipService.evaluateAppraisal({
  userText: repeatedText,
  session: repeatedSession,
  character,
  appraisal: {
    intent: 'affection_or_support',
    userEffort: 'meaningful',
    contextStakes: 'shared_moment',
    affinityDelta: 3,
    trustDelta: 3,
    strainDelta: -2,
    mood: 'Warm'
  }
});
assert.equal(repeatedResult.affinity, 40, 'Repeated action fingerprint must block positive affinity farming');
assert.equal(repeatedResult.trust, 40, 'Repeated action fingerprint must block positive trust farming');
console.log('✅ 8. Negative Inertia & Anti-Farming: Nemesis stays guarded and repeated actions cannot farm closeness');

// =========================================================================
// Test 9: Null Appraisal Guard & Vulnerable Persona Fear/Warmth Transitions
// =========================================================================
const neutralSession = new ChatSession({
  id: 'sess_neutral',
  characterId: character.id,
  affinity: 10,
  trust: 10,
  strain: 10,
  relationshipStage: 'Stranger / Neutral',
  relationshipMood: 'Calm'
});

const missingAppraisalResult = relationshipService.evaluateAppraisal({
  userText: 'Hello there.',
  session: neutralSession,
  character,
  appraisal: null
});
assert.equal(missingAppraisalResult.affinity, 10, 'Missing appraisal preserves affinity');
assert.equal(missingAppraisalResult.trust, 10, 'Missing appraisal preserves trust');
assert.equal(missingAppraisalResult.strain, 10, 'Missing appraisal preserves strain');
assert.equal(missingAppraisalResult.relationshipMood, 'Calm', 'Missing appraisal preserves mood');

const fearReactionResult = relationshipService.evaluateAppraisal({
  userText: '*steps forward in the dark hallway silently without speaking*',
  session: neutralSession,
  character,
  appraisal: {
    intent: 'hostile_or_betrayal',
    userEffort: 'low',
    contextStakes: 'shared_moment',
    affinityDelta: 0,
    trustDelta: -4,
    strainDelta: 12,
    mood: 'Afraid'
  }
});

assert.equal(fearReactionResult.relationshipMood, 'Afraid', 'Fearful appraisal shifts mood to Afraid');
assert.ok(fearReactionResult.strain > neutralSession.strain, 'Fearful appraisal increases strain');

const warmthReactionResult = relationshipService.evaluateAppraisal({
  userText: '*hands her a hot can of coffee from the vending machine*',
  session: neutralSession,
  character,
  appraisal: {
    intent: 'affection_or_support',
    userEffort: 'meaningful',
    contextStakes: 'shared_moment',
    affinityDelta: 2,
    trustDelta: 2,
    strainDelta: -6,
    mood: 'Warm'
  }
});

assert.equal(warmthReactionResult.relationshipMood, 'Warm', 'Warm appraisal shifts mood to Warm');
assert.ok(warmthReactionResult.strain <= neutralSession.strain, 'Warm appraisal cools down strain');
console.log('✅ 9. Null Appraisal & Mood Transitions: Missing appraisal is a no-op and fear/warmth appraisals apply cleanly');

// =========================================================================
// Test 10: Friendly Sparring & Combat Training via evaluateAppraisal
// =========================================================================
const comradeSession = new ChatSession({
  id: 'sess_spar',
  characterId: character.id,
  affinity: 48,
  trust: 50,
  strain: 10,
  relationshipStage: 'Close Friend / Confidant',
  relationshipMood: 'Warm'
});

const sparResult = relationshipService.evaluateAppraisal({
  userText: "Don't hold back! I'm going to crush you in this sparring match!",
  session: comradeSession,
  character,
  appraisal: {
    intent: 'spar_or_play',
    userEffort: 'meaningful',
    contextStakes: 'shared_moment',
    affinityDelta: 2,
    trustDelta: 3,
    strainDelta: -6,
    mood: 'Playful / Competitive'
  }
});

assert.ok(sparResult.affinity >= comradeSession.affinity, 'Friendly sparring must not penalize affinity');
assert.ok(sparResult.trust > comradeSession.trust, 'Sparring builds mutual trust and respect');
assert.ok(sparResult.strain < comradeSession.strain, 'Sparring cools down strain');
assert.equal(sparResult.relationshipMood, 'Playful / Competitive', 'Sparring shifts mood to Playful / Competitive');
assert.equal(sparResult.relationshipStage, 'Close Friend / Confidant', 'Comrades remain Close Friends during training');
console.log('✅ 10. Sparring & Combat Training: spar_or_play builds trust and camaraderie without hostility');

// =========================================================================
// Test 11: Stage Hysteresis (Anti-Demotion Buffer for Lovers)
// =========================================================================
const loverQuarrelSession = new ChatSession({
  id: 'sess_quarrel_hysteresis',
  characterId: character.id,
  affinity: 78,
  trust: 75,
  strain: 15,
  relationshipStage: 'Deep Love / Devoted',
  relationshipMood: 'Warm'
});

// A sharp quarrel where affinity dips to 73 (below 75 threshold)
const postQuarrelState = relationshipService.resolveStage({
  affinity: 72,
  trust: 68,
  strain: 48,
  mood: 'Quarreling / Heated',
  character,
  currentStage: loverQuarrelSession.relationshipStage
});

assert.equal(postQuarrelState, 'Deep Love / Devoted', 'Stage Hysteresis must protect Lovers from demoting to Crush during arguments');
console.log('✅ 11. Stage Hysteresis: Established Lovers maintain Deep Love stage even when affinity dips during quarrels');

// =========================================================================
// Test 12: Rupture-and-Repair Clamping (High-Strain Repair Restores Trust Only)
// =========================================================================
const severeRuptureSession = new ChatSession({
  id: 'sess_rupture',
  characterId: character.id,
  affinity: 65,
  trust: 55,
  strain: 52, // High strain from big fight
  relationshipStage: 'Crush / Infatuated',
  relationshipMood: 'Hurt / Heartbroken'
});

const repairResult = relationshipService.evaluateAppraisal({
  userText: 'Kana, I am truly sorry. I was wrong, and I hate seeing you hurt like this. Please forgive me.',
  session: severeRuptureSession,
  character,
  appraisal: {
    intent: 'rupture_repair',
    userEffort: 'milestone',
    contextStakes: 'high_stakes',
    affinityDelta: 5,
    trustDelta: 5,
    strainDelta: -30,
    mood: 'Tender / Reconciled'
  }
});

assert.ok(repairResult.strain < 25, 'High strain must be substantially discharged after sincere repair');
assert.ok(repairResult.trust >= severeRuptureSession.trust + 5, 'Repair restores trust and clamps within bounded trust gain');
assert.equal(repairResult.affinity, severeRuptureSession.affinity, 'rupture_repair must clamp positive affinity delta to 0');
assert.equal(repairResult.relationshipMood, 'Tender / Reconciled', 'Post-conflict reconciliation sets mood to Tender / Reconciled');
console.log('✅ 12. Rupture-and-Repair Clamping: Making up after high strain restores safety and trust without affinity inflation');

// =========================================================================
// Test 13: Hidden REL_STATE Extraction and Text Stripping
// =========================================================================
const rawModelOutput = `*Kana looks down, her cheeks flushing bright red as she tugs nervously at her hem.*

Kana Arima: "I-It's not like I waited for you or anything, idiot..."

[[REL_STATE: {"intent": "affection_or_support", "affinityDelta": 2, "trustDelta": 3, "strainDelta": -5, "mood": "Flustered"}]]`;

const { cleanText, llmState } = extractAndStripStateTag(rawModelOutput);
assert.ok(!cleanText.includes('[[REL_STATE'), 'Clean text must have [[REL_STATE tag completely stripped');
assert.ok(cleanText.includes('Kana Arima: "I-It\'s not like I waited for you'), 'Clean text retains complete roleplay content');
assert.equal(llmState.intent, 'affection_or_support', 'Extracted intent matches parsed JSON');
assert.equal(llmState.affinityDelta, 2, 'Extracted affinityDelta matches parsed JSON');
assert.equal(llmState.trustDelta, 3, 'Extracted trustDelta matches parsed JSON');
assert.equal(llmState.mood, 'Flustered', 'Extracted mood matches parsed JSON');
console.log('✅ 13. State Tag Extraction: [[REL_STATE]] parsed with high fidelity and cleanly stripped from dialogue');

// =========================================================================
// Test 14: Anti-Recency Bias Seam Directive (Depth 0)
// =========================================================================
const crushRelState = {
  affinity: 69,
  trust: 50,
  strain: 0,
  stage: 'Crush / Infatuated',
  mood: 'Tender / Reconciled'
};

const recencyNote = buildRecencyStageNote(crushRelState, character, 'Aqua');
assert.ok(recencyNote.includes('Crush / Infatuated'), 'Recency note must specify active relationship stage');
assert.ok(recencyNote.includes('SPOKEN DIALOGUE'), 'Recency note must mandate spoken dialogue shift');
assert.ok(recencyNote.includes('drop all cold distance'), 'Recency note explicitly bans baseline coldness in spoken lines');

const neutralRelState = { affinity: 0, trust: 0, strain: 0, stage: 'Stranger / Neutral', mood: 'Calm' };
assert.equal(buildRecencyStageNote(neutralRelState, character, 'Aqua'), '', 'Neutral calm state requires no recency override');
console.log('✅ 14. Anti-Recency Seam Injection: Depth-0 stage directive generated cleanly and overrides baseline distance');

console.log('\n✨ All v2.6.3 Psychological Relationship Engine unit tests passed successfully!');
