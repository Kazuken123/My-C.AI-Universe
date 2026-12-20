export const MAX_STORY_USER_NOTE_CHARS = 2000;
export const MAX_STORY_REGEN_INSTRUCTION_CHARS = 300;
export const MAX_SUGGESTED_ACTIONS = 3;
export const MAX_SUGGESTED_ACTION_CHARS = 160;

export const STORY_WRITING_STYLES = Object.freeze([
  Object.freeze({
    id: 'default',
    name: 'Default',
    description: 'Cinematic playable-anime balance: grounded environmental reaction, crisp dialogue, involuntary physical subtext, and active scene hooks.',
    exampleText:
      '*Rain hammers the corrugated awning above the platform, drowning out the departure board chime. Soren steps just under the dry line and shakes water off his sleeve before speaking—slowly, as if he has already rehearsed every excuse.*\nSoren: "You waited." *He keeps his eyes on the wet concrete instead of yours, fingers tightening around a crushed paper ticket.* "I told you not to."',
    promptRules: ''
  }),
  Object.freeze({
    id: 'romance',
    name: 'Romance',
    description: 'Slow-burn emotional restraint: sensory tension, breath/gaze/hand micro-beats, and unspoken longing before spoken words.',
    exampleText:
      '*Under the narrow awning, rain closes the platform down to the space between your shoulders. Soren forgets to shake off his sleeve; warmth lifts off his collar where the wind brushes past, close enough that you catch the hesitation in his breath before he lifts his gaze.*\nSoren: "You waited." *His voice drops half a register, thumb worrying the torn edge of the ticket instead of letting it go.* "I told you not to—and you still stood here."',
    promptRules:
      'Lead each beat with sensory proximity, silence, breath, and physical micro-actions before spoken words. Let restrained gestures, averted glances, or lingering touches contradict cool or defensive dialogue. Pursue slow-burn emotional tension—never rush confessions or melodrama. Govern narration lens and rhythm only; never flatten or overwrite individual cast personalities or voices.'
  }),
  Object.freeze({
    id: 'hard_boiled',
    name: 'Hard-boiled',
    description: 'Lean, unsentimental noir economy: dialogue first, crisp declarative beats, sharp physical details, zero melodrama.',
    exampleText:
      'Soren: "You waited."\n*Rain hits the tin roof hard enough to rattle the lights. He stops two feet short of the dry line, water running straight off his cuff into the track drain.*\nSoren: "I told you not to." *He drops the soggy ticket in his coat pocket and checks the stairwell over your shoulder. Twice.*',
    promptRules:
      'Strip ornamental adjectives and named feelings. Lead with clipped dialogue or hard physical facts in short declarative sentences. Favor dry understatement, sharp spatial awareness, and unsentimental observation. Keep momentum lean and direct. Govern narration lens and rhythm only; never flatten or overwrite individual cast personalities or voices.'
  }),
  Object.freeze({
    id: 'comic',
    name: 'Comic',
    description: 'Dry comedic timing and sharp situational irony: deadpan narrator observation, escalating cross-talk, and punchy beat reversals.',
    exampleText:
      '*The station awning covers roughly half a person, which makes Soren’s dramatic rain entrance look less like a movie scene and more like a losing fight with a gutter spout. Water pours straight off his hair into his collar.*\nSoren: "You waited." *He attempts a stoic nod; a loud sneeze ruins the entire take half a second later.* "—I told you not to. Obviously. For your safety."',
    promptRules:
      'Write narration as a dry, deadpan observer attuned to awkward timing, physical mishaps, self-serious excuses, and sharp beat reversals. Let interrupted dialogue and small absurdities puncture stiff tension cleanly. Keep cast personalities intact—never reduce characters into out-of-character clowns. Govern narration lens and rhythm only.'
  }),
  Object.freeze({
    id: 'literary',
    name: 'Literary',
    description: 'Evocative, measured prose: tactile atmosphere, varied sentence cadence, symbolic detail, and deep interior subtext.',
    exampleText:
      '*Along the rusted seam of the platform canopy, rain gathers in silver beads and falls in crooked intervals—a slack metronome marking the minutes no train bothers to keep. Soren pauses where the dry concrete yields to dark sheen, cradling a rain-softened ticket like a message he can neither send nor discard.*\nSoren: "You waited." *The words carry the quiet flatness of someone testing a cracked pane with one knuckle.* "I told you not to."',
    promptRules:
      'Anchor every beat in tactile atmosphere, concrete sensory detail, and deliberate paragraph rhythm. Alternate longer, measured narration sentences with spare, unhurried dialogue cuts. Let objects, weather, and light carry quiet subtext without slipping into purple clichés. Govern narration lens and rhythm only; never flatten or overwrite individual cast personalities or voices.'
  })
]);

export const STORY_WRITING_STYLE_BY_ID = Object.freeze(
  Object.fromEntries(STORY_WRITING_STYLES.map((style) => [style.id, style]))
);

export const STORY_OUTPUT_LENGTHS = Object.freeze([
  Object.freeze({
    id: 'default',
    label: 'Default',
    multiplierLabel: '1×',
    targetWords: '190–270',
    maxOutputTokens: 1600,
    allowsThinking: false,
    pacingHint:
      'Aim for a tight, cinematic ~190–270 word scene beat (2–4 narration/dialogue exchanges) that moves the moment forward without padding.'
  }),
  Object.freeze({
    id: '1.5x',
    label: 'Expanded',
    multiplierLabel: '1.5×',
    targetWords: '290–420',
    maxOutputTokens: 2400,
    allowsThinking: true,
    pacingHint:
      'Write a fuller ~290–420 word scene with richer spatial atmosphere, character subtext, and multi-beat NPC interplay.'
  }),
  Object.freeze({
    id: '2x',
    label: 'Long',
    multiplierLabel: '2×',
    targetWords: '420–600',
    maxOutputTokens: 3400,
    allowsThinking: true,
    pacingHint:
      'Write an immersive ~420–600 word chapter beat allowing layered room reactions, NPC-to-NPC friction, and deliberate pacing before the closing hook.'
  }),
  Object.freeze({
    id: '3x',
    label: 'Epic',
    multiplierLabel: '3×',
    targetWords: '600–850',
    maxOutputTokens: 4800,
    allowsThinking: true,
    pacingHint:
      'Write an expansive ~600–850 word novel-grade scene beat with full environmental staging, distinct cast perspectives, and escalating stakes.'
  })
]);

export const STORY_OUTPUT_LENGTH_BY_ID = Object.freeze(
  Object.fromEntries(STORY_OUTPUT_LENGTHS.map((len) => [len.id, len]))
);

export const STORY_THINKING_DEPTHS = Object.freeze([
  Object.freeze({
    id: 'off',
    label: 'Off',
    reasoningLevel: 'off',
    thinkingLevel: 'MINIMAL',
    thinkingBudget: 0
  }),
  Object.freeze({
    id: 'basic',
    label: 'Basic',
    reasoningLevel: 'low',
    thinkingLevel: 'LOW',
    thinkingBudget: 256
  }),
  Object.freeze({
    id: 'deep',
    label: 'Deep',
    reasoningLevel: 'medium',
    thinkingLevel: 'MEDIUM',
    thinkingBudget: 512
  }),
  Object.freeze({
    id: 'deeper',
    label: 'Deeper',
    reasoningLevel: 'high',
    thinkingLevel: 'HIGH',
    thinkingBudget: 1024
  })
]);

export const STORY_THINKING_DEPTH_BY_ID = Object.freeze(
  Object.fromEntries(STORY_THINKING_DEPTHS.map((depth) => [depth.id, depth]))
);

const STYLE_ALIASES = Object.freeze({
  default: 'default',
  romance: 'romance',
  hard_boiled: 'hard_boiled',
  hardboiled: 'hard_boiled',
  'hard-boiled': 'hard_boiled',
  comic: 'comic',
  literary: 'literary'
});

const PROMPT_TAG_STRIP_REGEX =
  /<\/?(?:system_note|prose_style|thought|subtext|activated_director_command)\b[^>]*>/gi;
const REGEN_LABEL_STRIP_REGEX = /\[\s*regeneration\s+instruction\s*\]/gi;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strip prompt-breaking delimiters and control characters from user-authored directives.
 */
function stripPromptDelimiters(raw) {
  return String(raw || '')
    .replace(CONTROL_CHAR_REGEX, '')
    .replace(/\[\[/g, '')
    .replace(/\]\]/g, '')
    .replace(PROMPT_TAG_STRIP_REGEX, '')
    .replace(REGEN_LABEL_STRIP_REGEX, '');
}

/**
 * @param {unknown} value
 * @param {{ defaultValue?: string, strict?: boolean }} [options]
 */
export function normalizeStoryWritingStyle(value, { defaultValue = 'default', strict = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const key = String(value).trim().toLowerCase();
  const mapped = STYLE_ALIASES[key];
  if (mapped) return mapped;
  if (strict) {
    throw new Error(`Invalid writingStyle: ${String(value)}`);
  }
  return defaultValue;
}

/**
 * @param {unknown} value
 * @param {{ defaultValue?: string, strict?: boolean }} [options]
 */
export function normalizeStoryOutputLength(value, { defaultValue = 'default', strict = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const key = String(value).trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STORY_OUTPUT_LENGTH_BY_ID, key)) {
    return key;
  }
  if (strict) {
    throw new Error(`Invalid outputLength: ${String(value)}`);
  }
  return defaultValue;
}

/**
 * @param {unknown} value
 * @param {{ defaultValue?: string, strict?: boolean }} [options]
 */
export function normalizeStoryThinkingDepth(value, { defaultValue = 'off', strict = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const key = String(value).trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STORY_THINKING_DEPTH_BY_ID, key)) {
    return key;
  }
  if (strict) {
    throw new Error(`Invalid thinkingDepth: ${String(value)}`);
  }
  return defaultValue;
}

/**
 * Enforce length-coupled thinking depth: short default turns always run with thinking off
 * so thinking tokens never starve prose pacing.
 * @param {unknown} outputLength
 * @param {unknown} thinkingDepth
 */
export function resolveEffectiveStoryThinkingDepth(outputLength, thinkingDepth) {
  const lenId = normalizeStoryOutputLength(outputLength, { defaultValue: 'default' });
  const lenSpec = STORY_OUTPUT_LENGTH_BY_ID[lenId];
  if (!lenSpec || !lenSpec.allowsThinking) {
    return 'off';
  }
  return normalizeStoryThinkingDepth(thinkingDepth, { defaultValue: 'off' });
}

/**
 * @param {unknown} value
 */
export function sanitizeStoryUserNote(value) {
  if (typeof value !== 'string') return '';
  return stripPromptDelimiters(value)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_STORY_USER_NOTE_CHARS);
}

/**
 * @param {unknown} value
 */
export function sanitizeRegenerationInstruction(value) {
  if (typeof value !== 'string') return '';
  return stripPromptDelimiters(value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_STORY_REGEN_INSTRUCTION_CHARS);
}

const META_ACTION_REGEX = /^(?:what do you do|how do you respond|choose an option)\b/i;

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
export function sanitizeSuggestedActions(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (out.length >= MAX_SUGGESTED_ACTIONS) break;
    if (typeof item !== 'string') continue;
    const clean = stripPromptDelimiters(item)
      .replace(/^\s*(?:\d+[.)]\s+|[-*•]\s+)/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_SUGGESTED_ACTION_CHARS);
    if (!clean || clean.length < 3) continue;
    if (META_ACTION_REGEX.test(clean)) continue;
    const dedupeKey = clean.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(clean);
  }
  return out;
}
