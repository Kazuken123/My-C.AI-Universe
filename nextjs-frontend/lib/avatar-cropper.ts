export interface AvatarCropMetrics {
  cropRadius: number;
  minSide: number;
  scaleToTarget: number;
  imgWidth: number;
  imgHeight: number;
  baseScale: number;
}

export interface CropOffset {
  x: number;
  y: number;
}

export const DEFAULT_PAN_STEP = 10;
export const FINE_PAN_STEP = 2;
export const BUTTON_NUDGE_STEP = 12;

export function isImageUrl(val: string | null | undefined): boolean {
  return /^(https?:\/\/|\/|data:image\/)/i.test((val || '').trim());
}

export function computeAvatarCropMetrics(
  canvasWidth: number,
  targetSize: number,
  imageWidth: number,
  imageHeight: number,
  rotation: number
): AvatarCropMetrics {
  const cropRadius = (canvasWidth / 2) * 0.84;
  const minSide = cropRadius * 2;
  const scaleToTarget = targetSize / minSide;
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const isRotated = normalizedRotation === 90 || normalizedRotation === 270;
  const imgWidth = isRotated ? imageHeight : imageWidth;
  const imgHeight = isRotated ? imageWidth : imageHeight;
  const baseScale = Math.max(minSide / imgWidth, minSide / imgHeight);

  return {
    cropRadius,
    minSide,
    scaleToTarget,
    imgWidth,
    imgHeight,
    baseScale,
  };
}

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
