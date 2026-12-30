export type SceneSparkMood = 'cozy' | 'mystery' | 'adventure' | 'tension';

export const SCENE_SPARK_MOODS: readonly SceneSparkMood[];

export const SCENE_SPARKS: Record<SceneSparkMood, string[]>;

export function nextSceneSpark(
  mood: SceneSparkMood | string,
  previous?: number,
  random?: () => number
): { index: number; text: string };
