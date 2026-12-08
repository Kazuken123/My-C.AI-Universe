export type CharacterExpressionKey = 'neutral' | 'happy' | 'blushing' | 'angry' | 'sad' | 'surprised';

export interface CharacterExpressionMeta {
  key: CharacterExpressionKey;
  label: string;
  icon: string;
  promptCue: string;
}

export declare const CHARACTER_EXPRESSION_KEYS: CharacterExpressionKey[];
export declare const CHARACTER_EXPRESSIONS: CharacterExpressionMeta[];
export declare function mapMoodToExpression(mood?: string): CharacterExpressionKey;
export declare function resolveCharacterExpressionAvatar(
  character?: { avatar?: string; expressions?: Partial<Record<CharacterExpressionKey, string>> } | null,
  mood?: string
): string;
export declare function inferExpressionFromDialogue(
  text?: string,
  fallbackMood?: string
): CharacterExpressionKey;
export declare function resolveStorySpeakerAvatar(
  castMember?: { avatar?: string; expressions?: Partial<Record<CharacterExpressionKey, string>> } | null,
  dialogueText?: string,
  npcMood?: string
): { avatar: string; expression: CharacterExpressionKey };
