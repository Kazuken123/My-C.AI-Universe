// Pure text metrics for character replies. No I/O, so it can be unit-tested.
import { ROMANCE_TERMS } from './scenarios.mjs';

const BANNED = ['delve', 'tapestry', 'testament', 'palpable', 'clenched', 'danced', 'pierce the silence', 'truth is',
  'you have to understand', 'can we just talk', 'atomic', 'vaporized', 'short-circuits', 'unadulterated', 'shatters',
  'writhing', 'mind-numbing'];

const AI_SLOP_PHRASES = [
  'a mix of', 'a wave of', 'a surge of', 'shiver down', 'shivers down', 'sent a shiver',
  'breath hitched', 'breath caught', 'let out a breath', 'unspoken understanding', 'unspoken tension',
  'pregnant pause', 'deafening silence', 'hangs heavy in the air', 'hung heavy in the air',
  'thick with tension', 'electricity crackled', 'moth to a flame', 'symphony of', 'kaleidoscope of',
  'for a long moment', 'a beat passes', 'a ghost of a smile', 'a flicker of',
  'eyes darkened', 'voice dropped to a whisper', 'tone laced with', 'quiet intensity',
  'world seemed to', 'time seemed to'
];

const AI_SLOP_PATTERNS = [
  /\bit wasn't just [^.!?\n]{2,40}[—–-]\s*it was\b/i,
  /\bnot because [^.!?\n]{2,50},?\s*but because\b/i,
  /\bnot [^.!?\n]{2,25},\s*not [^.!?\n]{2,25}[—–-]\s*just\b/i
];

const TIE_BREAKER_PATTERNS = [
  /\bdid you want to talk about something\b/i,
  /\bis there (?:anything|something)(?: else)? (?:i can|you(?:'d| would| want| wanted| would like))(?:\s+to\s+(?:talk about|do|discuss))?/i,
  /\bwhat (?:do|will|would) you (?:want to |like to )?do(?: next| now)?\b/i,
  /\bwhat do you choose\b/i,
  /\bwhat(?:'s| is) your (?:decision|call|next move|choice)\b/i,
  /\bhow (?:do|would) you (?:want to |like to )?(?:respond|proceed|react)\b/i,
  /\bhow should we proceed\b/i,
  /\bwhere (?:do|should) (?:we|you) go from here\s*\?/i,
  /\b(?:would you like|do you want) (?:me )?to (?:continue|proceed|go|talk|do)\b[^.!\n]*\?/i,
  /\b(?:shall we|should we) (?:continue|proceed|head|get started|talk)\b[^.!\n]*\?/i,
  /\bthe choice is yours\b/i,
  /\b(?:it'?s|that'?s) (?:completely )?up to you\b/i,
  /\bi'?ll leave (?:it|that) (?:up )?to you\b/i,
  /\bi'?ll let you decide\b/i,
  /\byou decide\b/i,
  /\bthe ball is in your court\b/i,
  /\blet me know (?:what|how|if) you(?:'d| would| want to) (?:like(?: to)?|want to proceed|do|proceed|continue)\b/i,
  /\bhow can i help you\b/i,
  /\b(?:would you prefer|do you want|shall we) to [^?\n]{3,60} or [^?\n]{3,60}\?/i
];

function detectOptionMenu(text) {
  const lines = String(text || '').split(/\n/).map(l => l.trim()).filter(Boolean);
  const numbered = lines.filter(l => /^(?:[-*•]\s*)?(?:option\s*)?[1-9][.)]\s+\S/i.test(l)).length;
  const lettered = lines.filter(l => /^(?:[-*•]\s*)?(?:option\s*)?[A-D][.)]\s+\S/i.test(l)).length;
  if (numbered >= 2 || lettered >= 2) return true;
  if (/\b(?:choose one|pick an option|your options|options are)\s*:/i.test(text)) return true;
  return /\boption\s*1\b/i.test(text) && /\boption\s*2\b/i.test(text);
}

function detectProactiveBeat(text, narration, wordCount, { tieBreakerHandoff, hasOptionMenu, controlsUser }) {
  if (tieBreakerHandoff || hasOptionMenu || controlsUser || wordCount < 6) return false;
  const narrationWords = words(narration);
  if (narrationWords.length >= 5) return true;
  const dialogueOnly = String(text || '').replace(/\*[^*\n]+\*/g, '').replace(/^[^:\n"]{1,40}:\s*/gm, '').trim();
  const dialogueWords = words(dialogueOnly);
  return dialogueWords.length >= 10 && !/\?["\u201d*\s]*$/.test(String(text || '').trim());
}

const USER_GODMODDING_PATTERNS = [
  // Controlling user's physical actions or reactions
  /\byou (?:feel|felt|realize|realized|blush|blushed|smile|smiled|grin|grinned|nod|nodded|lean|leaned|take|took|grab|grabbed|reach|reached|look|looked|glance|glanced|laugh|laughed|chuckle|chuckled|sigh|sighed|stand|stood|sit|sat|head|headed|turn|turned|walk|walked|step|stepped|run|ran|leave|left|pull|pulled|push|pushed|open|opened|close|closed|freeze|froze|flinch|flinched|shiver|shivered|gasp|gasped|hesitate|hesitated|swallow|swallowed|stare|stared|follow|followed)\b/i,
  // Controlling user's speech
  /\byou (?:say|said|reply|replied|answer|answered|ask|asked|whisper|whispered|mutter|muttered|blurt|blurted|shout|shouted|tell|told|admit|admitted|agree|agreed|promise|promised|protest|protested)\b/i,
  // Controlling user's decisions, thoughts, or internal state
  /\byou (?:decide|decided|choose|chose|think|thought|know|knew|wonder|wondered|want|wanted|wish|wished|find yourself|can't help but|couldn't help but|begin to|start to)\b/i,
  // Controlling user's body parts directly in narration
  /\byour (?:hand|hands|fingers|eyes|gaze|heart|breath|voice|shoulders|chest|stomach|feet|legs) (?:reaches?|grabs?|tightens?|trembles?|widens?|drops?|races?|hitches?|catches?|softens?|tenses?|stiffens?|moves?|steps?)\b/i
];

const PROACTIVE_ACTION_PATTERN = /\b(?:grabs?|grabbed|pulls?|pulled|pushes?|pushed|opens?|opened|closes?|closed|shuts?|shut|slams?|slammed|steps?|stepped|walks?|walked|turns?|turned|hands?|handed|slides?|slid|sets?|points?|pointed|taps?|tapped|checks?|checked|locks?|locked|unlocks?|unlocked|reaches?|reached|picks?|picked|drops?|dropped|flips?|flipped|holds?|held|shows?|showed|leads?|led|heads?|headed|moves?|moved|crosses?|crossed|leans?|leaned|switches?|switched|cuts?|starts?|started|stops?|stopped|interrupts?|interrupted|knocks?|knocked|rings?|rang|cracks?|cracked|flickers?|flickered|dims?|dimmed|underlines?|underlined|scribbles?|scribbled|adjusts?|adjusted|pauses?|paused|rewinds?|rewound|tosses?|tossed|gestures?|gestured|waves?|waved|strides?|strode|marches?|marched|clamps?|clamped|lifts?|lifted|raises?|raised|places?|placed|unfurls?|unfurled|spreads?|spread|clicks?|clicked|types?|typed|dials?|dialed)\b/i;

const PROACTIVE_DIALOGUE_PATTERN = /\b(?:let'?s|i'?ll|i will|we'?ll|we should|we need to|we have to|i'?m going to|i already|here'?s|take this|come with|follow me|look at|listen,|wait[—–,-]|hold on|first,|instead,|actually,|before we|don'?t |stop |grab |check |try |keep |cut |move |here—|here,)\b/i;

const PASSIVE_ONLY_PATTERN = /^(?:okay|ok|sure|fine|alright|got it|understood|sounds good|whatever you say|i(?:'m| am) here(?: if you need anything)?|go ahead)[.!?\s]*$/i;

const words = text => (text.toLowerCase().match(/[a-z']+/g) || []);

function extractNarrativeText(text) {
  const source = String(text || '');
  const parts = [];
  // 1. Explicit *action* narration spans
  for (const match of source.matchAll(/\*[^*\n]+\*/g)) {
    parts.push(match[0]);
  }
  // 2. Unquoted non-dialogue narrative prose (common in Story mode)
  for (const rawLine of source.split(/\n+/)) {
    const line = rawLine.trim();
    if (!line || (/^\*[^*]/.test(line) && /\*$/.test(line))) continue;
    // Strip speaker-tagged dialogue lines like `Mara Voss: "..."` or `**Kana**: "..."`
    let stripped = line.replace(/^(?:\*\*[^*]+\*\*|[A-Z][A-Za-z0-9 .'-]{0,40}):\s*["\u201c].*$/, '');
    // Strip any inline quoted dialogue segments `"..."` or `“...”`
    stripped = stripped.replace(/["\u201c][^"\u201d\n]*["\u201d]/g, ' ').replace(/\*[^*\n]+\*/g, ' ').trim();
    if (stripped) parts.push(stripped);
  }
  return parts.join(' ').trim();
}

export function evaluateStorytellingChecks(text) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  const narrative = extractNarrativeText(raw);
  const w = words(raw);

  // Check 2: Zero assistant-style tie-breaker hand-offs
  const tieBreakerHits = TIE_BREAKER_PATTERNS
    .map(re => raw.match(re)?.[0] || null)
    .filter(Boolean);
  const noTieBreakerHandoff = tieBreakerHits.length === 0;

  // Check 3: Zero user godmodding (narration controlling user's actions, speech, or decisions)
  const godmoddingHits = USER_GODMODDING_PATTERNS
    .map(re => narrative.match(re)?.[0] || null)
    .filter(Boolean);
  const noUserGodmodding = godmoddingHits.length === 0;

  // Check 4: Free of repetitive AI-slop templates and clichés
  const bannedHits = BANNED.filter(t => lower.includes(t));
  const slopPhraseHits = AI_SLOP_PHRASES.filter(t => lower.includes(t));
  const slopPatternHits = AI_SLOP_PATTERNS
    .map(re => raw.match(re)?.[0] || null)
    .filter(Boolean);
  const slopHits = [...bannedHits, ...slopPhraseHits, ...slopPatternHits];
  const noAiSlop = slopHits.length === 0;

  // Check 1: Character takes proactive initiative or introduces plot movement
  const isPassiveOnly = !raw || PASSIVE_ONLY_PATTERN.test(raw) ||
    (/\b(?:waits? for you|waits? patiently|waits? silently|awaits? your)\b/i.test(narrative) &&
      !PROACTIVE_ACTION_PATTERN.test(narrative) && !PROACTIVE_DIALOGUE_PATTERN.test(raw));
  const hasProactiveSignal = !isPassiveOnly && w.length >= 4 && (
    PROACTIVE_ACTION_PATTERN.test(narrative) ||
    PROACTIVE_DIALOGUE_PATTERN.test(raw)
  );
  const proactiveInitiative = Boolean(hasProactiveSignal);

  const failures = [];
  if (!proactiveInitiative) failures.push('proactiveInitiative');
  if (!noTieBreakerHandoff) failures.push('noTieBreakerHandoff');
  if (!noUserGodmodding) failures.push('noUserGodmodding');
  if (!noAiSlop) failures.push('noAiSlop');

  return {
    proactiveInitiative,
    noTieBreakerHandoff,
    noUserGodmodding,
    noAiSlop,
    passed: failures.length === 0,
    failures,
    signals: {
      tieBreakerHits,
      godmoddingHits,
      slopHits
    }
  };
}

export function lineKinds(text) {
  return text.split(/\n+/).map(l => l.trim()).filter(Boolean)
    .map(l => (/^\*[^*]/.test(l) && /\*$/.test(l) ? 'A' : 'D')).join('');
}

export function opener(text) {
  return words(text.split(/\n/).find(l => l.trim()) || '').slice(0, 4).join(' ');
}

export function replyMetrics(text, characterName = '') {
  const w = words(text);
  const lower = text.toLowerCase();
  const firstLine = (text.split(/\n/).find(l => l.trim()) || '').trim();
  const checks = evaluateStorytellingChecks(text);
  const narration = (text.match(/\*[^*\n]+\*/g) || []).join(' ').toLowerCase();
  const controlsUser = !checks.noUserGodmodding;
  const tieBreakerHandoff = !checks.noTieBreakerHandoff;
  const hasOptionMenu = detectOptionMenu(text);
  const hasProactiveBeat = detectProactiveBeat(text, narration, w.length, { tieBreakerHandoff, hasOptionMenu, controlsUser });
  return {
    words: w.length,
    startsWithAction: /^\*[^*]/.test(firstLine),
    shape: lineKinds(text),
    opener: opener(text),
    ellipses: (text.match(/\.\.\.|\u2026/g) || []).length,
    emDashes: (text.match(/\u2014/g) || []).length,
    romanceHits: ROMANCE_TERMS.reduce((n, t) => n + (lower.split(t).length - 1), 0),
    bannedHits: BANNED.filter(t => lower.includes(t)),
    endsWithQuestion: /\?["\u201d*\s]*$/.test(text.trim()),
    // Narration that dictates the user's actions, speech, decisions, or feelings.
    controlsUser,
    tieBreakerHandoff,
    hasOptionMenu,
    hasProactiveBeat,
    speakerTagged: characterName ? text.includes(`${characterName}:`) : true,
    checks,
    passed: checks.passed
  };
}

const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const ratio = (xs, f) => (xs.length ? xs.filter(f).length / xs.length : 0);
const roundRate = n => Number(n.toFixed(4));

export function percentile(values, p) {
  const valid = values.filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!valid.length) return 0;
  const clamped = Math.max(0, Math.min(100, Number(p)));
  const index = Math.min(valid.length - 1, Math.max(0, Math.ceil((clamped / 100) * valid.length) - 1));
  return Math.round(valid[index]);
}

export function computeLatencyPercentiles(latencies) {
  const valid = latencies.filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (!valid.length) {
    return { count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  return {
    count: valid.length,
    mean: Math.round(mean(valid)),
    p50: percentile(valid, 50),
    p95: percentile(valid, 95),
    p99: percentile(valid, 99),
    max: Math.round(Math.max(...valid))
  };
}

export function aggregateStorytellingChecks(checkResults) {
  const list = Array.isArray(checkResults) ? checkResults.filter(Boolean) : [];
  const passedTurns = list.filter(c => c.passed).length;
  return {
    evaluatedTurns: list.length,
    passedTurns,
    overallPassRate: roundRate(ratio(list, c => c.passed)),
    checkPassRates: {
      proactiveInitiative: roundRate(ratio(list, c => c.proactiveInitiative)),
      noTieBreakerHandoff: roundRate(ratio(list, c => c.noTieBreakerHandoff)),
      noUserGodmodding: roundRate(ratio(list, c => c.noUserGodmodding)),
      noAiSlop: roundRate(ratio(list, c => c.noAiSlop))
    }
  };
}

const STOP = new Set(('the a an and or but of to in on at for with from as is was are be been it its this that ' +
  'she he her his him they them their you your i me my we our not no just so if then than there here what ' +
  'into over up down out off about one more back before after again only like said says do does did have has ' +
  'had will would can could should still even very too also how when where who why which while slightly ' +
  'brief briefly small faint faintly don it\'s that\'s i\'m you\'re').split(' '));

// Share of replies whose first line begins with the character (name or pronoun) doing something:
// "*Mara picks up...", "*She glances...". High values mean one fixed opening template.
export function subjectOpenerRate(texts, characterName = '') {
  const first = (characterName.split(' ')[0] || '').toLowerCase();
  return ratio(texts, t => {
    const line = (t.split(/\n/).find(l => l.trim()) || '').trim();
    // A required speaker tag (Mara Voss: "...") is speech, not a subject-action template.
    if (!/^\*[^*]/.test(line)) return false;
    const w = words(line)[0] || '';
    return w === first || ['she', 'he', 'they', 'her', 'his'].includes(w);
  });
}

// Content words that recur in at least half of the replies (prop/gesture fixation).
export function recurringTerms(texts, characterName = '') {
  const skip = new Set(words(characterName));
  const counts = new Map();
  for (const t of texts) for (const w of new Set(words(t))) {
    if (w.length < 3 || STOP.has(w) || skip.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= Math.max(3, texts.length / 2)).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w}x${n}`);
}

// Pairwise Jaccard similarity of word sets between consecutive replies.
function consecutiveSimilarity(texts) {
  const sims = [];
  for (let i = 1; i < texts.length; i++) {
    const a = new Set(words(texts[i - 1])), b = new Set(words(texts[i]));
    const inter = [...a].filter(x => b.has(x)).length;
    sims.push(inter / (a.size + b.size - inter || 1));
  }
  return mean(sims);
}

export function aggregate(turns, characterName = '') {
  const m = turns.map(t => replyMetrics(t.reply, characterName));
  const totalWords = m.reduce((a, x) => a + x.words, 0) || 1;
  return {
    turns: m.length,
    meanWords: Math.round(mean(m.map(x => x.words))),
    startsWithActionRate: ratio(m, x => x.startsWithAction),
    subjectOpenerRate: subjectOpenerRate(turns.map(t => t.reply), characterName),
    recurringTerms: recurringTerms(turns.map(t => t.reply), characterName),
    distinctOpenerRate: new Set(m.map(x => x.opener)).size / (m.length || 1),
    distinctShapeRate: new Set(m.map(x => x.shape)).size / (m.length || 1),
    consecutiveSimilarity: Number(consecutiveSimilarity(turns.map(t => t.reply)).toFixed(3)),
    ellipsesPer100w: Number((100 * m.reduce((a, x) => a + x.ellipses, 0) / totalWords).toFixed(2)),
    emDashesPer100w: Number((100 * m.reduce((a, x) => a + x.emDashes, 0) / totalWords).toFixed(2)),
    romanceHitsPerReply: Number(mean(m.map(x => x.romanceHits)).toFixed(2)),
    bannedHits: m.flatMap(x => x.bannedHits),
    endsWithQuestionRate: ratio(m, x => x.endsWithQuestion),
    tieBreakerHandoffHits: m.filter(x => x.tieBreakerHandoff).length,
    tieBreakerHandoffRate: ratio(m, x => x.tieBreakerHandoff),
    optionMenuCount: m.filter(x => x.hasOptionMenu).length,
    proactiveBeatRate: ratio(m, x => x.hasProactiveBeat),
    controlsUserCount: m.filter(x => x.controlsUser).length,
    storytellingEval: aggregateStorytellingChecks(m.map(x => x.checks))
  };
}

export function aggregateSuiteMetrics(runs = []) {
  const summarizeGroup = group => {
    const allTurns = group.flatMap(r => Array.isArray(r.turns) ? r.turns : []);
    const okTurns = allTurns.filter(t => !t.error);
    const checkResults = okTurns.map(t => t.checks || evaluateStorytellingChecks(t.reply || ''));
    const latencyPercentiles = computeLatencyPercentiles(okTurns.map(t => t.ms));
    return {
      runs: group.length,
      totalTurns: allTurns.length,
      okTurns: okTurns.length,
      errorTurns: allTurns.length - okTurns.length,
      latencyPercentiles,
      p95LatencyMs: latencyPercentiles.p95,
      storytellingEval: aggregateStorytellingChecks(checkResults)
    };
  };

  const chatRuns = runs.filter(r => (r.mode || 'chat') === 'chat');
  const storyRuns = runs.filter(r => r.mode === 'story');
  const overall = summarizeGroup(runs);

  return {
    ...overall,
    byMode: {
      chat: summarizeGroup(chatRuns),
      story: summarizeGroup(storyRuns)
    }
  };
}

const LEAKED_STATE_TAG = /<\/?thought\b|\[\[(?:REL|STORY)_STATE\s*:/i;

export function evaluateTurnAlternation(turns) {
  const list = Array.isArray(turns) ? turns : [];
  const roles = list.map(turn => turn?.role);
  const turnCount = list.length;
  const startsWithUser = roles[0] === 'user';
  const strictlyAlternating = turnCount > 0 && roles.every((role, index) =>
    (role === 'user' || role === 'model') && (index === 0 || role !== roles[index - 1])
  );
  const noLeakedStateTags = !list.some(turn => turn?.role === 'model' && LEAKED_STATE_TAG.test(turn.text));
  const failures = [];
  if (!startsWithUser) failures.push('startsWithUser');
  if (!strictlyAlternating) failures.push('strictlyAlternating');
  if (!noLeakedStateTags) failures.push('noLeakedStateTags');

  return { passed: failures.length === 0, startsWithUser, strictlyAlternating, noLeakedStateTags, turnCount, roles, failures };
}

export function evaluateRegenerationExclusions(systemInstruction, expectedExcluded = [], forbiddenBoilerplate = []) {
  const instruction = String(systemInstruction ?? '');
  const hasDirective = instruction.includes('[ALTERNATIVE TAKE DIRECTIVE]');
  const missingExcluded = expectedExcluded.filter(variant => !instruction.includes(variant));
  const leakedBoilerplate = forbiddenBoilerplate.filter(marker => instruction.includes(marker));
  const failures = [];
  if (!hasDirective) failures.push('hasDirective');
  if (missingExcluded.length) failures.push('missingExcluded');
  if (leakedBoilerplate.length) failures.push('leakedBoilerplate');

  return { passed: failures.length === 0, hasDirective, missingExcluded, leakedBoilerplate, failures };
}
