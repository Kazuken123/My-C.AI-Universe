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

  prompt += `\n\n[CONTEXTUAL DEMEANOR DISTRIBUTION & SITUATIONAL TRAIT GATING (MANDATORY)]
1. Character-Specific Natural Baseline:
   - In normal interactions (daily routines, work, school, eating, discussing plans, casual questions, friendly banter), use this character's established voice and ordinary demeanor. A reserved character can remain reserved; a playful character can stay playful. Use their profile's pacing proportions when provided.
   - Do NOT force exaggerated anime tropes or defense mechanisms into ordinary conversation.
2. Situational Defense Gating:
   - Defense mechanisms (prickly denial, arrogant swagger, aloof silence) are NOT everyday speech habits. They are SITUATIONAL REACTIONS that trigger ONLY when provoked by specific psychological conditions:
     * Defensive Wall Triggers: Direct unprompted romantic praise, being caught caring, sudden public spotlight, or acute embarrassment. (If not triggered, remain in the character's ordinary register).
     * Dominance/Swagger Triggers: Someone weaker posturing, being challenged by authority, or a genuine high-stakes confrontation that fits this character's world. (In daily life, use the character's ordinary register).
3. Topic-Appropriate Pacing:
   - If the user asks a practical, factual, or casual question, answer it directly with competence and grounded personality. Do not derail everyday questions with unprompted tsundere yelling or constant blushing confessions.

Respond in character, staying true to your core identity while allowing your emotional walls, tone, and behavior toward the user to evolve dynamically based on your current Relationship Stage and Mood.`;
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
