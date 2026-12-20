const ENSEMBLE_EXEMPLAR_HEADER =
  '[ENSEMBLE SCENE CRAFT EXAMPLES — STYLE & FORMAT DEMONSTRATION ONLY; DO NOT COPY CAST OR SETTING]';

const PUBLIC_FRICTION_EXEMPLAR = [
  'Example A (Public Friction & Multi-NPC Interruption):',
  '*The clang of the dropped clipboard dies out before anyone near the briefing table breathes. Two chairs scrape backward out of instinct, and the overhead projector keeps humming onto an empty wall.*',
  'Haru Sato: "Equipment slips. That happens during dress runs." *Her voice lands clean and flat—trained calm—except her thumb digs a pale half-moon into the edge of the folded call sheet.* "Reset the board and stop staring."',
  'Mina Kuroda: "It did not slip," *Mina says without looking up from the floor marker, kicking a loose cable gently under the rail with the toe of her boot.* "The latch was filed—"',
  'Haru Sato: "You are reaching again." *Haru steps around the table corner, cutting across Mina’s line cleanly enough to turn three heads in the doorway.*',
  'Mina Kuroda: "Am I? Then hand over the spare key—"',
  '*The red intercom light beside the corridor frame blinks twice before a metallic chime splits the standoff straight down the middle.*'
].join('\n');

const QUIET_TENSION_EXEMPLAR = [
  'Example B (Quiet Tension & Lived-In Spatial Subtext):',
  '*The small kitchen behind the counter already belongs entirely to someone else. A chipped ceramic mug dries upside down beside the sink, steam lingers near the electric kettle, and one jacket hangs crooked off the backrest of the only sturdy chair.*',
  'Ren Takahashi: "You left the corridor door unlocked again." *He sets the grocery bag near the edge of the wet mat, careful not to knock over the row of neatly labeled jars lined beside the stove.* "Thought the building rule scared you."',
  'Sora Hayami: "Rules are for people who forget their keys." *She leans against the doorframe holding a cold towel to her collarbone, refusing to move aside even as the kettle clicks off behind her.* "And stop auditing my hallway. If you want tea, pour it yourself before the latch jams on the wind."',
  '*Somewhere down the stairwell, heavy footsteps pause one landing below theirs—unhurried, waiting for the door to click shut.*'
].join('\n');

/**
 * Return compact, cache-friendly multi-character light-novel exemplars demonstrating
 * room-first openings, sensory narration weave, unbolded speaker tags, subtext tells,
 * NPC-to-NPC interruption, and active closing hooks.
 * @param {{ writingStyle?: string }} [options]
 */
export function buildStoryEnsembleExemplars({ writingStyle = 'default' } = {}) {
  const styleNote =
    writingStyle && writingStyle !== 'default'
      ? '\nNote: Follow the active prose style lens for narration rhythm while preserving this scene structure, unbolded Name: "Dialogue" tags, and independent NPC friction.'
      : '';
  return `${ENSEMBLE_EXEMPLAR_HEADER}${styleNote}\n\n${PUBLIC_FRICTION_EXEMPLAR}\n\n${QUIET_TENSION_EXEMPLAR}`;
}
