export type SceneSparkMood = 'cozy' | 'mystery' | 'adventure' | 'tension';

export const SCENE_SPARKS: Record<SceneSparkMood, string[]>;

export function nextSceneSpark(
  mood: SceneSparkMood | string,
  previous?: number,
  random?: () => number
): { index: number; text: string };

export function sceneSparkHref(base: string, characterId: string, prompt: string): string;
export function bindSceneSpark(island: Element, signal?: AbortSignal, env?: typeof globalThis): () => void;
export function orbitMotionAllowed(): boolean;
export function orbitScrollTimelinesSupported(): boolean;
export function orbitViewTransition(update: () => void): unknown;
export function createUniverseControls(env?: typeof globalThis): { destroy: () => void };
export function initOrbitMotion(env?: typeof globalThis): { destroy: () => void };
