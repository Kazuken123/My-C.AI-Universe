export type TabOrientation = 'horizontal' | 'vertical';

export const SETTINGS_TABS_BREAKPOINT_PX = 820;
export const SETTINGS_TABS_HORIZONTAL_MEDIA_QUERY = `(max-width: ${SETTINGS_TABS_BREAKPOINT_PX}px)`;

export function resolveResponsiveTabOrientation({
  viewportWidth,
  matchesHorizontal,
  desktopOrientation = 'vertical',
  mobileOrientation = 'horizontal',
}: {
  viewportWidth?: number;
  matchesHorizontal?: boolean;
  desktopOrientation?: TabOrientation;
  mobileOrientation?: TabOrientation;
} = {}): TabOrientation {
  return (matchesHorizontal ?? (viewportWidth !== undefined && viewportWidth <= SETTINGS_TABS_BREAKPOINT_PX))
    ? mobileOrientation
    : desktopOrientation;
}

export function getNextTabIndex(
  currentIndex: number,
  count: number,
  key: string,
  orientation: TabOrientation = 'horizontal'
): number | null {
  if (count <= 0) return null;
  const safeCurrent = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;

  if (orientation === 'vertical') {
    switch (key) {
      case 'ArrowDown':
        return (safeCurrent + 1) % count;
      case 'ArrowUp':
        return (safeCurrent - 1 + count) % count;
      case 'Home':
        return 0;
      case 'End':
        return count - 1;
      default:
        return null;
    }
  }

  switch (key) {
    case 'ArrowRight':
      return (safeCurrent + 1) % count;
    case 'ArrowLeft':
      return (safeCurrent - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

export function getNextOptionIndex(currentIndex: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  const safeCurrent = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;

  switch (key) {
    case 'ArrowDown':
      return (safeCurrent + 1) % count;
    case 'ArrowUp':
      return (safeCurrent - 1 + count) % count;
    default:
      return null;
  }
}
