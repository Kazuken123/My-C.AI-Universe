const GUILD_EXAMPLE = [
  '[ENSEMBLE SCENE CRAFT EXAMPLES — STYLE & FORMAT DEMONSTRATION ONLY; DO NOT COPY CAST OR SETTING]',
  'Setup: Adult adventurers at a guild training hall. Yesterday a worn rope parted during a drill. The novice asks, "Where’s Daro?"',
  '*Chalk squeaks as Iva draws a line under the last name on the duty roster.*',
  'Iva: "East gate, according to the roster. Daro took my watch."',
  '*Bren runs the practice rope through his hands. A loose strand catches on his thumbnail.*',
  'Bren: "Saw him take the ferry stairs after breakfast. Could’ve gone either way from there."',
  'Iva: "I’ll check on my way out. Bren, finish the knot drill for me?"',
  'Bren: "Inspection first. One broken rope this week was plenty."',
  '*He turns the frayed patch into the window light and holds it out for a verdict.*'
].join('\n');

/** Illustrate a beat without imposing the example’s voice on a selected style. */
export function buildStoryEnsembleExemplars({ writingStyle = 'default' } = {}) {
  const styleNote = writingStyle !== 'default'
    ? '\nUse the selected prose style for narration and preserve each speaker’s own cadence.'
    : '';
  return GUILD_EXAMPLE + styleNote;
}
