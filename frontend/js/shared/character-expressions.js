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

const EXPRESSION_CUES = [
  {
    key: 'blushing',
    re: /\b(blush(?:es|ed|ing)?|fluster(?:ed)?|rosy\s+cheeks?|crimson|sheepish(?:ly)?|shy(?:ly)?|embarrass(?:ed|ing)|stammer(?:s|ed|ing)?|avert(?:s|ed)?\s+(?:her|his|their)\s+(?:eyes|gaze)|rub(?:s|bed)?\s+(?:the\s+back\s+of\s+)?(?:her|his|their)\s+neck|b-?baka)\b|đỏ\s*mặt|ngượng|bối\s*rối|thẹn|e\s*thẹn|lúng\s*túng/i
  },
  {
    key: 'surprised',
    re: /\b(gasp(?:s|ed|ing)?|shock(?:ed|ing)?|startl(?:ed|ing)|wide[- ]?eyed|widens?\s+(?:her|his|their)\s+eyes|blink(?:s|ed)?\s+in\s+surprise|jaw\s+drops?|stunned|astonish(?:ed|ing)|speechless|wait—?what|eh\?!+)\b|giật\s*mình|sững\s*sờ|ngạc\s*nhiên|bàng\s*hoàng|há\s*hốc|hả\?!/i
  },
  {
    key: 'angry',
    re: /\b(glar(?:es?|ed|ing)|scowl(?:s|ed|ing)?|frown(?:s|ed|ing)?|furrow(?:s|ed)?\s+(?:her|his|their)\s+brows?|snap(?:s|ped|ping)?|furious|annoyed|irritated|hiss(?:es|ed)?|clench(?:es|ed)?\s+(?:her|his|their)\s+(?:jaw|fists?)|pout(?:s|ed|ing)?|glanc(?:e|ing)\s+sharply|tch\b)\b|tức\s*giận|cau\s*mày|lườm|quát|bực\s*mình|phồng\s*má|gắt\s*lên/i
  },
  {
    key: 'sad',
    re: /\b(tears?|teary|tearful|cry(?:ing)?|sobs?|weep(?:s|ing)?|melanchol(?:y|ic)|sorrow(?:ful)?|downcast|sigh(?:s|ed)?\s+(?:heavily|softly|quietly)|glisten(?:s|ing)?\s+eyes|heartbroken|hurt|voice\s+cracks?|quiet(?:ly)?\s+looks?\s+down)\b|buồn|rưng\s*rưng|nước\s*mắt|thở\s*dài|cúi\s*mặt|tủi\s*thân|chạnh\s*lòng/i
  },
  {
    key: 'happy',
    re: /\b(smil(?:es?|ed|ing)|grin(?:s|ned|ning)?|laugh(?:s|ed|ing)?|chuckle(?:s|d)?|beam(?:s|ed|ing)?|cheerful(?:ly)?|sparkl(?:e|es|ing)|brighten(?:s|ed)?|excit(?:ed|edly)|wink(?:s|ed)?|enthusiastic(?:ally)?|delighted)\b|mỉm\s*cười|cười\s*tươi|cười\s*rạng\s*rỡ|hớn\s*hở|vui\s*vẻ|phấn\s*khích/i
  }
];

/**
 * Infer a Story Mode speaker's live portrait expression from explicit cues,
 * stage-direction / dialogue sentiment (EN + VI), or NPC relation mood.
 * @param {string} [text]
 * @param {string} [fallbackMood]
 * @returns {'neutral'|'happy'|'blushing'|'angry'|'sad'|'surprised'}
 */
export function inferExpressionFromDialogue(text = '', fallbackMood = 'Calm') {
  const raw = String(text || '').trim();
  if (raw) {
    const tagMatch = raw.match(/\[(neutral|happy|blushing|angry|sad|surprised)\]/i);
    if (tagMatch) {
      return tagMatch[1].toLowerCase();
    }
    for (const rule of EXPRESSION_CUES) {
      if (rule.re.test(raw)) {
        return rule.key;
      }
    }
    if (/\?\!|\!\?/.test(raw)) {
      return 'surprised';
    }
  }
  return mapMoodToExpression(fallbackMood);
}

/**
 * Resolve a Story cast speaker's expression-reactive portrait URL + expression key.
 * @param {{ avatar?: string, expressions?: Record<string, string> }|null|undefined} castMember
 * @param {string} [dialogueText]
 * @param {string} [npcMood]
 * @returns {{ avatar: string, expression: 'neutral'|'happy'|'blushing'|'angry'|'sad'|'surprised' }}
 */
export function resolveStorySpeakerAvatar(castMember, dialogueText = '', npcMood = 'Calm') {
  const expression = inferExpressionFromDialogue(dialogueText, npcMood);
  if (!castMember) return { avatar: '', expression };
  const expressions = castMember.expressions && typeof castMember.expressions === 'object'
    ? castMember.expressions
    : {};
  const resolved = String(expressions[expression] || expressions.neutral || castMember.avatar || '').trim();
  const effectiveExpression = expressions[expression] ? expression : (expressions.neutral || castMember.avatar ? 'neutral' : expression);
  return {
    avatar: resolved,
    expression: effectiveExpression
  };
}
