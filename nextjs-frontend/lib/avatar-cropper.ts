export interface CropOffset {
  x: number;
  y: number;
}

export const DEFAULT_PAN_STEP = 10;
export const FINE_PAN_STEP = 2;
export const BUTTON_NUDGE_STEP = 12;

export function getPanDeltaForKey(
  key: string,
  shiftKey = false
): CropOffset | null {
  const step = shiftKey ? FINE_PAN_STEP : DEFAULT_PAN_STEP;
  switch (key) {
    case 'ArrowUp':
      return { x: 0, y: -step };
    case 'ArrowDown':
      return { x: 0, y: step };
    case 'ArrowLeft':
      return { x: -step, y: 0 };
    case 'ArrowRight':
      return { x: step, y: 0 };
    default:
      return null;
  }
}

export function applyPanDelta(offset: CropOffset, delta: CropOffset): CropOffset {
  return {
    x: offset.x + delta.x,
    y: offset.y + delta.y,
  };
}
