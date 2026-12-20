import type { DeviceSpecsSnapshot } from '../../shared/domain/user-preferences.js';

let cachedGpuRenderer: string | null = null;

function probeGpuRenderer(): string {
  if (cachedGpuRenderer !== null) return cachedGpuRenderer;
  if (typeof document === 'undefined') {
    cachedGpuRenderer = '';
    return cachedGpuRenderer;
  }

  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGLRenderingContext | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    gl =
      (canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        failIfMajorPerformanceCaveat: false,
      }) as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);

    if (!gl) {
      cachedGpuRenderer = '';
      return cachedGpuRenderer;
    }

    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rawRenderer = debugInfo
      ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    cachedGpuRenderer = typeof rawRenderer === 'string' ? rawRenderer.trim() : '';
  } catch {
    cachedGpuRenderer = '';
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore context release errors
    }
    canvas = null;
    gl = null;
  }

  return cachedGpuRenderer;
}

function readMediaMatch(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return Boolean(window.matchMedia(query)?.matches);
  } catch {
    return false;
  }
}

/**
 * Safely inspect current display, viewport, color gamut, and coarse hardware specs
 * without retaining WebGL contexts or leaking browser resources.
 */
export function readDeviceSpecs(options?: { freshGpu?: boolean }): DeviceSpecsSnapshot {
  if (options?.freshGpu) {
    cachedGpuRenderer = null;
  }

  if (typeof window === 'undefined') {
    return {
      viewportWidth: 1440,
      viewportHeight: 900,
      screenWidth: 1440,
      screenHeight: 900,
      devicePixelRatio: 1,
      cpuCores: null,
      memoryGb: null,
      gpuRenderer: '',
      colorGamut: 'srgb',
      hdr: false,
      prefersReducedMotion: false,
      prefersContrastMore: false,
      saveData: false,
      coarsePointer: false,
    };
  }

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  }) : null;

  const viewportWidth = Number(window.innerWidth) || 1440;
  const viewportHeight = Number(window.innerHeight) || 900;
  const screenWidth = Number(window.screen?.width) || viewportWidth;
  const screenHeight = Number(window.screen?.height) || viewportHeight;
  const devicePixelRatio = Number(window.devicePixelRatio) || 1;
  const cpuCores = typeof nav?.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0
    ? nav.hardwareConcurrency
    : null;
  const memoryGb = typeof nav?.deviceMemory === 'number' && nav.deviceMemory > 0
    ? nav.deviceMemory
    : null;
  const saveData = Boolean(nav?.connection?.saveData);

  const colorGamut: DeviceSpecsSnapshot['colorGamut'] = readMediaMatch('(color-gamut: rec2020)')
    ? 'rec2020'
    : readMediaMatch('(color-gamut: p3)')
      ? 'p3'
      : 'srgb';

  return {
    viewportWidth,
    viewportHeight,
    screenWidth,
    screenHeight,
    devicePixelRatio,
    cpuCores,
    memoryGb,
    gpuRenderer: probeGpuRenderer(),
    colorGamut,
    hdr: readMediaMatch('(dynamic-range: high)'),
    prefersReducedMotion: readMediaMatch('(prefers-reduced-motion: reduce)'),
    prefersContrastMore: readMediaMatch('(prefers-contrast: more)'),
    saveData,
    coarsePointer: readMediaMatch('(pointer: coarse)'),
  };
}
