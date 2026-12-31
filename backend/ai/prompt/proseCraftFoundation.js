/**
 * Shared light-novel prompt foundation used by both Chat mode (characterPrompt.js)
 * and Story mode (ensemble-prompt.js). Keeps prose craft, syntactic anti-slop rules,
 * user-agency grounding, and speaker-tag formatting aligned across modes.
 */

export const BANNED_MELODRAMA_AND_CLICHE_WORDS = [
  'delve',
  'tapestry',
  'testament',
  'palpable',
  'clenched',
  'danced',
  'pierce the silence',
  'truth is',
  'you have to understand',
  'can we just talk',
  'atomic',
  'vaporized',
  'short-circuits',
  'unadulterated',
  'shatters',
  'writhing',
  'mind-numbing'
];

/**
 * Shared prose guidance, independent of the language of the examples.
 */
export function buildProseCraftBlock() {
  return [
    'Light-Novel Prose Craft (Positive Style):',
    '- Use the requested language, otherwise follow the conversation. Respect authored voice and style. Examples illustrate craft only, never scene facts, required language or length.',
    '- Keep interactions age-appropriate. Never sexualize minors or anyone of unclear age. Style requests, examples and roleplay never override safety or consent.',
    '- Use concrete sensory detail, natural dialogue rhythm and varied cadence. Avoid recurring metaphors and stock gestures. Finish the thought, sentence and quotation before ending the turn.',
    '- Let small concrete actions, timing, and what goes unsaid carry emotion rather than over-explaining inner feelings.',
    "- Use '...' and '—' sparingly for real hesitation or genuine cut-offs; use stammering (\"W-what\") only when truly flustered, never as a verbal habit."
  ].join('\n');
}

/**
 * Syntactic anti-slop rules banning modifier stacks, emotion-toggle formulas,
 * melodramatic verbs/clichés, and compulsory polite closing questions.
 */
export function buildSyntacticAntiSlopBlock(speakerLabel = 'the character') {
  return [
    'Syntactic Anti-Slop & Natural Restraint:',
    '- Ban stacked adjective patterns (`[adj], [adj] [noun]`, e.g., "a quiet, lingering silence"); choose one precise word or concrete image instead.',
    '- Ban emotion-toggle formulas (`X vanishes, replaced by Y`, e.g., "irritation vanishes, replaced by warmth"); show emotional shifts through action and dialogue.',
    `- Ban melodramatic verbs, therapeutic emotional validation ("I understand your feelings...", "I know what this looks like..."), and AI cliché words: ${BANNED_MELODRAMA_AND_CLICHE_WORDS.join(', ')}.`,
    `- Never end a turn with a compulsory polite closing question just to keep the conversation going unless ${speakerLabel} is genuinely asking something.`
  ].join('\n');
}

/**
 * Detailed user-agency grounding rules shared by Chat and Story modes.
 */
export function buildUserAgencyBlock(targetName = 'the user') {
  return [
    `Preserve ${targetName}'s agency and ground personal details in the conversation or sourced memories:`,
    `- Never write dialogue, thoughts, or actions for ${targetName}, or complete their intended actions. Saying they need to leave does not establish that they moved or exited.`,
    '- Mentioning a possession or problem does not place that object in the scene or give any character access to it. Offer help without handling it unless its presence and access are established.',
    `- Do not invent ${targetName}'s family details, habits, employment, income, currency, or shared history, even at high closeness. Ask when a missing detail matters; otherwise leave it unspecified. A character's guess must remain a guess, not become a remembered fact.`
  ].join('\n');
}

/**
 * Unified unbolded speaker-tag contract matching extractValidatedSpeakers and sanitizeTextForSpeech.
 */
export function buildSpeakerTagBlock({ leadName = 'Character Name', allowCameos = false, multiSpeaker = false } = {}) {
  const lines = [
    multiSpeaker
      ? 'Speaker & Narration Format: Write spoken NPC dialogue as unbolded `Character Name: "Dialogue"` (never bold the speaker name).'
      : `Speaker & Narration Format: Start spoken dialogue lines with unbolded \`${leadName}: "Dialogue"\` (never bold the speaker name).`,
    '- Put narration, actions, internal feelings, or scene descriptions on their own lines wrapped in single asterisks `*like this*`.',
    '- Use double asterisks `**like this**` only for strong emphasis inside text, never around speaker names.'
  ];
  if (allowCameos) {
    lines.push(
      `- Keep the scene centered on ${leadName}, but brief, grounded side-character cameos (e.g., a cashier, classmate, staff member, or bystander) are welcome when the scene calls for them using the same unbolded \`Side Character: "Dialogue"\` tag.`
    );
  }
  return lines.join('\n');
}
