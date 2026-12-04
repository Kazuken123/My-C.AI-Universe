export const CHARACTER_EXPRESSION_KEYS = [
  'neutral',
  'happy',
  'blushing',
  'angry',
  'sad',
  'surprised'
];

export const CHARACTER_EXPRESSIONS = [
  {
    key: 'neutral',
    label: 'Neutral',
    icon: 'ph-smiley-blank',
    promptCue: 'calm relaxed neutral expression, natural poised gaze'
  },
  {
    key: 'happy',
    label: 'Happy',
    icon: 'ph-smiley',
    promptCue: 'warm genuine smile, bright expressive eyes, upbeat expression'
  },
  {
    key: 'blushing',
    label: 'Blushing',
    icon: 'ph-heart',
    promptCue: 'soft rosy blush on cheeks, shy flustered glance, warm bashful expression'
  },
  {
    key: 'angry',
    label: 'Angry',
    icon: 'ph-smiley-angry',
    promptCue: 'furrowed brows, sharp intense glare, annoyed clenched expression'
  },
  {
    key: 'sad',
    label: 'Sad',
    icon: 'ph-smiley-sad',
    promptCue: 'downcast glistening eyes, gentle sorrowful expression, melancholic gaze'
  },
  {
    key: 'surprised',
    label: 'Surprised',
    icon: 'ph-smiley-nervous',
    promptCue: 'wide startled eyes, raised eyebrows, surprised expression'
  }
];

const MOOD_TO_EXPRESSION_MAP = {
  Calm: 'neutral',
  Thoughtful: 'neutral',
  Guarded: 'neutral',
  Stern: 'neutral',
  Warm: 'happy',
  Joyful: 'happy',
  'Playful / Competitive': 'happy',
  'Tender / Reconciled': 'happy',
  'Softening / Reconciling': 'happy',
  Protective: 'happy',
  Flustered: 'blushing',
  Possessive: 'blushing',
  'Quarreling / Heated': 'angry',
  Hostile: 'angry',
  'Hurt / Heartbroken': 'sad',
  Melancholic: 'sad',
  Disappointed: 'sad',
  Submissive: 'sad',
  Afraid: 'surprised'
};

/**
 * Map a canonical relationship mood label to one of the 6 expression portrait keys.
 * @param {string} mood
 * @returns {'neutral'|'happy'|'blushing'|'angry'|'sad'|'surprised'}
 */
export function mapMoodToExpression(mood) {
  const normalized = String(mood || '').trim();
  if (!normalized) return 'neutral';
  if (Object.hasOwn(MOOD_TO_EXPRESSION_MAP, normalized)) {
    return MOOD_TO_EXPRESSION_MAP[normalized];
  }
  const lower = normalized.toLowerCase();
  if (lower.includes('fluster') || lower.includes('blush') || lower.includes('possess')) return 'blushing';
  if (lower.includes('angry') || lower.includes('hostil') || lower.includes('quarrel') || lower.includes('heat')) return 'angry';
  if (lower.includes('sad') || lower.includes('hurt') || lower.includes('melanchol') || lower.includes('disappoint') || lower.includes('submiss')) return 'sad';
  if (lower.includes('afraid') || lower.includes('surpris') || lower.includes('shock')) return 'surprised';
  if (lower.includes('warm') || lower.includes('joy') || lower.includes('playful') || lower.includes('tender') || lower.includes('soft') || lower.includes('protect')) return 'happy';
  return 'neutral';
}

/**
 * Resolve the best portrait URL for a character given their current mood.
 * Falls back gracefully: expression[key] -> expression.neutral -> character.avatar.
 * @param {{ avatar?: string, expressions?: Record<string, string> }|null|undefined} character
 * @param {string} [mood]
 * @returns {string}
 */
export function resolveCharacterExpressionAvatar(character, mood = 'Calm') {
  if (!character) return '';
  const expressions = character.expressions && typeof character.expressions === 'object'
    ? character.expressions
    : {};
  const key = mapMoodToExpression(mood);
  return String(expressions[key] || expressions.neutral || character.avatar || '').trim();
}
