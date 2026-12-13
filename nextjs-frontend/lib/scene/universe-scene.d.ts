export interface UniverseParticlesConfig {
  positions: Float32Array;
  phases: Float32Array;
  speeds: Float32Array;
  sizes: Float32Array;
  radii: Float32Array;
}

type ScenePoint = readonly [number, number];

export interface UniverseSceneSnapshot {
  elapsed: number;
  pointer: ScenePoint;
  center: ScenePoint;
  radiusScale: number;
}

export interface UniverseScenePose {
  /** Normalized WebGL coordinates. Pass null to restore the responsive default. */
  center?: ScenePoint | null;
  radiusScale?: number;
  immediate?: boolean;
}

export interface UniverseSceneOptions extends Omit<UniverseScenePose, 'immediate'> {
  /** Elapsed animation time in seconds. */
  initialElapsed?: number;
  initialPointer?: ScenePoint;
  /** Share only time and pointer until this returns null or undefined. */
  followSnapshot?: () => UniverseSceneSnapshot | null | undefined;
}

export interface UniverseSceneHandle {
  destroy(): void;
  resize(): void;
  setVisible(value: boolean): void;
  setPointer(x: number, y: number): void;
  setPose(pose: UniverseScenePose): void;
  getSnapshot(): UniverseSceneSnapshot;
  getState(): {
    visible: boolean;
    lost: boolean;
    disposed: boolean;
    active: boolean;
    quality?: string;
  };
}

export type UniverseSceneController = UniverseSceneHandle;

export const SHADER_SOURCES: {
  vertexSource: string;
  fragmentSource: string;
  lensVertex: string;
  lensFragment: string;
}

export function createParticles(compact: boolean): UniverseParticlesConfig;
export function seedUniverseScene(host: HTMLElement, options: UniverseSceneOptions): void;
export function mountUniverseScene(host: HTMLElement, env?: typeof globalThis, options?: UniverseSceneOptions): UniverseSceneHandle;
export function initUniverseScenes(env?: typeof globalThis): { destroy: () => void };
