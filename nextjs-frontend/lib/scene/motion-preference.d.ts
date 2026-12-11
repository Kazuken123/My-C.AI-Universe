export const MOTION_STORAGE_KEY: 'ambient_motion_disabled';
export const REDUCED_MOTION_QUERY: '(prefers-reduced-motion: reduce)';

export type MotionMode = 'paused' | 'running';

export interface MotionPreferenceState {
  paused: boolean;
  mode: MotionMode;
  override: MotionMode | null;
  osReducedMotion: boolean;
  hasManualOverride: boolean;
}

export interface MotionController {
  isPaused(): boolean;
  getState(): MotionPreferenceState;
  setPaused(paused: boolean, options?: { persist?: boolean }): MotionPreferenceState;
  toggle(): boolean;
  resetOverride(): MotionPreferenceState;
  syncFromEnvironment(): MotionPreferenceState;
  subscribe(listener: (state: MotionPreferenceState) => void): () => void;
  destroy(): void;
}

export function createMotionController(env?: Partial<typeof globalThis>): MotionController;
export function getMotionController(env?: Partial<typeof globalThis>): MotionController;
