export interface AvatarCropMetrics {
  cropRadius: number;
  minSide: number;
  scaleToTarget: number;
  imgWidth: number;
  imgHeight: number;
  baseScale: number;
}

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
