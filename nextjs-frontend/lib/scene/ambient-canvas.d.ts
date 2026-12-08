export class AmbientMotionCanvas {
  mount(): void;
  destroy(): void;
}

export const ambientCanvas: AmbientMotionCanvas;
export function mountAmbientCanvas(): { destroy: () => void };
