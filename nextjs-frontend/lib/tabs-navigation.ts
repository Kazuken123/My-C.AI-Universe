export function getNextTabIndex(
  currentIndex: number,
  count: number,
  key: string,
  orientation: 'horizontal' | 'vertical' = 'horizontal'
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
