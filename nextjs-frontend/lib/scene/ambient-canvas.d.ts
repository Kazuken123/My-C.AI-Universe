export interface AmbientCanvasMountOptions {
  routePaused?: boolean;
}

export class AmbientMotionCanvas {
  mount(options?: AmbientCanvasMountOptions): this;
  destroy(): void;
  setPaused(paused: boolean): void;
  setRoutePaused(paused: boolean): void;
  renderStaticFrame(): void;
  pause(): void;
  resume(): void;
}

export function isAmbientCanvasOccludedRoute(pathname: string | null | undefined): boolean;
export const ambientCanvas: AmbientMotionCanvas;
export function mountAmbientCanvas(
  options?: AmbientCanvasMountOptions
): { instance: AmbientMotionCanvas; destroy: () => void };
