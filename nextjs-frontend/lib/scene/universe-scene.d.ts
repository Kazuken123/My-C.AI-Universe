export interface UniverseParticlesConfig {
  positions: Float32Array;
  phases: Float32Array;
  speeds: Float32Array;
  sizes: Float32Array;
  radii: Float32Array;
}

export interface UniverseSceneController {
  destroy: () => void;
}

export const SHADER_SOURCES: {
  vertexSource: string;
  fragmentSource: string;
  lensVertex: string;
  lensFragment: string;
}

export function createParticles(compact: boolean): UniverseParticlesConfig;
export function mountUniverseScene(host: HTMLElement, env?: typeof globalThis): UniverseSceneController;
export function initUniverseScenes(env?: typeof globalThis): { destroy: () => void };
