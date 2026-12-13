export class AmbientMotionCanvas {
  mount(): this;
  destroy(): void;
  setPaused(paused: boolean): void;
  renderStaticFrame(): void;
  pause(): void;
  resume(): void;
}

export const ambientCanvas: AmbientMotionCanvas;
export function mountAmbientCanvas(): { destroy: () => void };
