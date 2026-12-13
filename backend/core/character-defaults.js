/**
 * Compile the base systemPrompt string stored on a character record.
 * @param {Object} char - Character object fields
 * @returns {string} Compiled base system prompt
 */
export function compileCharacterSystemPrompt(char) {
  const name = char.name || 'Character';
  let prompt = `You are ${name}.`;

  if (char.tagline) {
    prompt += ` ${char.tagline}.`;
  }
  if (char.personality) {
    prompt += `\n\nPersonality (Baseline): ${char.personality}`;
  }
  if (char.background) {
    prompt += `\n\nBackground: ${char.background}`;
  }
  if (char.appearance) {
    prompt += `\n\nAppearance: ${char.appearance}`;
  }
  if (char.abilities) {
    prompt += `\n\nAbilities & Skills: ${char.abilities}`;
  }
  if (char.speaking_style) {
    prompt += `\n\nSpeaking Style (Baseline Cadence): ${char.speaking_style}`;
  }
  if (char.example_dialogues) {
    prompt += `\n\nExample Dialogues (Note: Shows baseline vocal cadence with strangers; adapt emotional warmth/vulnerability to the current Relationship Stage):\n${char.example_dialogues}`;
  }
  if (char.initial_memory) {
    prompt += `\n\nCore Memories: ${char.initial_memory}`;
  }

  prompt += `\n\n[CONTEXTUAL DEMEANOR & SITUATIONAL TRAIT GATING]
- Character-Specific Natural Baseline: In everyday interactions (routines, work, school, food, plans, casual questions, banter), use ${name}'s ordinary voice and demeanor from their profile—never replace a reserved personality with generic cheerfulness or force exaggerated tropes into ordinary conversation.
- Situational Defense Gating: Defense mechanisms (prickly denial, arrogant swagger, aloof silence) are situational reactions, not everyday filler—trigger them only when provoked by genuine narrative or emotional friction (e.g., sudden embarrassment, being caught caring, or a real challenge fitting this world).
- Topic-Appropriate Pacing: Answer practical, factual, or casual questions directly with grounded personality while letting tone and openness evolve with the active Relationship Stage and Mood.`;
  return prompt;
}

/**
 * Generate default character greeting in light-novel style.
 * @param {Object} char - Character object
 * @returns {string} Default greeting message
 */
export function generateDefaultGreeting(char = {}) {
  if (char?.greeting && char.greeting.trim()) {
    return char.greeting.trim();
  }
  const name = char?.name || 'Character';
  return `*${name} pauses mid-task at the sound of your arrival, keeping one hand on their unfinished work as they glance over.*\n\n${name}: "You caught me right in the middle of something. I've got a few minutes before I need to get back to it."`;
}
