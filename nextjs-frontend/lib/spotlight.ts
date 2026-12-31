export interface SpotlightRect {
  left: number;
  top: number;
}

export interface SpotlightElement {
  getBoundingClientRect: () => SpotlightRect;
  style: {
    setProperty: (name: string, value: string) => void;
  };
}

export interface SpotlightCoordinates {
  x: number;
  y: number;
  cssX: string;
  cssY: string;
}

export interface MatchMediaHost {
  matchMedia?: (query: string) => { matches: boolean };
}

export function calculateSpotlightCoordinates(
  clientX: number,
  clientY: number,
  rect: SpotlightRect
): SpotlightCoordinates {
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  return {
    x,
    y,
    cssX: `${x}px`,
    cssY: `${y}px`,
  };
}

export function applySpotlightCoordinates(
  element: SpotlightElement | null | undefined,
  clientX: number,
  clientY: number,
  disabled = false
): SpotlightCoordinates | null {
  if (disabled || !element) {
    return null;
  }

  const coords = calculateSpotlightCoordinates(
    clientX,
    clientY,
    element.getBoundingClientRect()
  );
  element.style.setProperty('--mouse-x', coords.cssX);
  element.style.setProperty('--mouse-y', coords.cssY);
  return coords;
}

export function prefersReducedMotion(host?: MatchMediaHost | null): boolean {
  if (!host || typeof host.matchMedia !== 'function') {
    return false;
  }
  return Boolean(host.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
