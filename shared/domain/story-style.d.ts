export type StoryWritingStyleId = 'default' | 'romance' | 'hard_boiled' | 'comic' | 'literary';
export type StoryOutputLengthId = 'default' | '1.5x' | '2x' | '3x';
export type StoryThinkingDepthId = 'off' | 'basic' | 'deep' | 'deeper';

export interface StoryWritingStylePreset {
  readonly id: StoryWritingStyleId;
  readonly name: string;
  readonly description: string;
  readonly exampleText: string;
  readonly promptRules: string;
}

export interface StoryOutputLengthPreset {
  readonly id: StoryOutputLengthId;
  readonly label: string;
  readonly multiplierLabel: string;
  readonly targetWords: string;
  readonly maxOutputTokens: number;
  readonly allowsThinking: boolean;
  readonly pacingHint: string;
}

export interface StoryThinkingDepthPreset {
  readonly id: StoryThinkingDepthId;
  readonly label: string;
  readonly reasoningLevel: 'off' | 'low' | 'medium' | 'high';
  readonly thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
  readonly thinkingBudget: number;
}

export declare const MAX_STORY_USER_NOTE_CHARS: 2000;
export declare const MAX_STORY_REGEN_INSTRUCTION_CHARS: 300;
export declare const MAX_SUGGESTED_ACTIONS: 3;
export declare const MAX_SUGGESTED_ACTION_CHARS: 160;

export declare const STORY_WRITING_STYLES: readonly StoryWritingStylePreset[];
export declare const STORY_WRITING_STYLE_BY_ID: Readonly<Record<StoryWritingStyleId, StoryWritingStylePreset>>;

export declare const STORY_OUTPUT_LENGTHS: readonly StoryOutputLengthPreset[];
export declare const STORY_OUTPUT_LENGTH_BY_ID: Readonly<Record<StoryOutputLengthId, StoryOutputLengthPreset>>;

export declare const STORY_THINKING_DEPTHS: readonly StoryThinkingDepthPreset[];
export declare const STORY_THINKING_DEPTH_BY_ID: Readonly<Record<StoryThinkingDepthId, StoryThinkingDepthPreset>>;

export declare function normalizeStoryWritingStyle(
  value: unknown,
  options?: { defaultValue?: StoryWritingStyleId; strict?: boolean }
): StoryWritingStyleId;

export declare function normalizeStoryOutputLength(
  value: unknown,
  options?: { defaultValue?: StoryOutputLengthId; strict?: boolean }
): StoryOutputLengthId;

export declare function normalizeStoryThinkingDepth(
  value: unknown,
  options?: { defaultValue?: StoryThinkingDepthId; strict?: boolean }
): StoryThinkingDepthId;

export declare function resolveEffectiveStoryThinkingDepth(
  outputLength: unknown,
  thinkingDepth: unknown
): StoryThinkingDepthId;

export declare function sanitizeStoryUserNote(value: unknown): string;
export declare function sanitizeRegenerationInstruction(value: unknown): string;
export declare function sanitizeSuggestedActions(rawList: unknown): string[];
