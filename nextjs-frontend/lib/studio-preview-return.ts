type TextField = HTMLInputElement | HTMLTextAreaElement;
type ScrollPoint = { node: Element; top: number; left: number };
export interface StudioReturnPoint {
  field: TextField;
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
  scrollTop: number;
  scrollLeft: number;
  ancestors: ScrollPoint[];
}

// Rects and visualViewport offsets are in layout-viewport CSS pixels.
export function isStudioTargetVisible(target: HTMLElement, fully = false): boolean {
  const view = target.ownerDocument.defaultView;
  if (!view) return false;
  const viewport = view.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const bottom = top + (viewport?.height ?? view.innerHeight);
  const rect = target.getBoundingClientRect();
  if (!fully || rect.bottom - rect.top > bottom - top) {
    return rect.bottom > top && rect.top < bottom;
  }
  return rect.top >= top && rect.bottom <= bottom;
}

function ensureFieldVisible(field: TextField) {
  if (!isStudioTargetVisible(field, true)) field.scrollIntoView({ block: 'center', behavior: 'instant' });
}

export function captureStudioReturnPoint(
  form: HTMLFormElement,
  target: EventTarget | null,
  previous: StudioReturnPoint | null = null,
): StudioReturnPoint | null {
  if (!target || !('nodeName' in target)) return previous;
  const field = target as TextField;
  if (!form.contains(field) || !['INPUT', 'TEXTAREA'].includes(field.nodeName) ||
      field.disabled || field.selectionStart === null || field.selectionEnd === null ||
      typeof field.selectionStart !== 'number' || typeof field.selectionEnd !== 'number') return previous;
  const visible = isStudioTargetVisible(field);
  let ancestors: ScrollPoint[] = [];
  if (visible) {
    // Store only viewport positions and selection offsets, never draft contents.
    for (let node = field.parentElement; node; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) {
        ancestors.push({ node, top: node.scrollTop, left: node.scrollLeft });
      }
    }
    const root = field.ownerDocument.scrollingElement;
    if (root && !ancestors.some(point => point.node === root)) {
      ancestors.push({ node: root, top: root.scrollTop, left: root.scrollLeft });
    }
  } else if (previous?.field === field) {
    ancestors = previous.ancestors;
  }
  return {
    field,
    start: field.selectionStart,
    end: field.selectionEnd,
    direction: field.selectionDirection || 'none',
    scrollTop: field.scrollTop,
    scrollLeft: field.scrollLeft,
    ancestors,
  };
}

export function restoreStudioReturnPoint(form: HTMLFormElement, point: StudioReturnPoint | null): boolean {
  if (!point || !point.field.isConnected || !form.contains(point.field) || point.field.disabled || point.field.selectionStart === null || point.field.selectionEnd === null) return false;
  const { field } = point;
  field.focus({ preventScroll: true });
  if (field.ownerDocument.activeElement !== field) return false;
  field.setSelectionRange(point.start, point.end, point.direction);
  field.scrollTop = point.scrollTop;
  field.scrollLeft = point.scrollLeft;
  for (const { node, top, left } of point.ancestors) {
    if (node.isConnected) node.scrollTo({ top, left, behavior: 'instant' });
  }
  // Layout can change while in preview (e.g. a validation banner or mobile keyboard).
  // Never restore a position that leaves the active editing field out of view.
  if (!point.ancestors.length) field.scrollIntoView({ block: 'center', behavior: 'instant' });
  else ensureFieldVisible(field);
  return true;
}

// Mobile keyboards can resize the visual viewport after focus returns. Correct
// only the visibility of the same still-focused field, never its caret/value or
// the user's later scroll. This listener is bounded and owned by the editor.
export function watchStudioReturnVisibility(
  form: HTMLFormElement,
  field: TextField,
  scopeIsCurrent: () => boolean,
): () => void {
  const doc = field.ownerDocument;
  const view = doc.defaultView;
  const viewport = view?.visualViewport;
  if (!view || !viewport) return () => {};
  let stopped = false;
  let timer: number | undefined;
  const correctedGeometry = new Set<string>();
  const geometry = () => `${viewport.offsetTop}:${viewport.height}`;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) view.clearTimeout(timer);
    viewport.removeEventListener('resize', onViewportChange);
    viewport.removeEventListener('scroll', onViewportChange);
    for (const type of ['pointerdown', 'keydown', 'wheel', 'focusin']) {
      doc.removeEventListener(type, stop, true);
    }
  };
  const onViewportChange = () => {
    if (stopped) return;
    if (!scopeIsCurrent() || !field.isConnected || !form.contains(field) ||
        doc.activeElement !== field || field.disabled) {
      stop();
      return;
    }
    if (isStudioTargetVisible(field, true)) return;
    const key = geometry();
    // Paired resize/scroll often describes the same keyboard geometry. Mark
    // before correcting, because scrollIntoView can emit another viewport event.
    // A small absolute cap also bounds feedback from browsers that pan again.
    if (correctedGeometry.has(key)) return;
    if (correctedGeometry.size >= 4) { stop(); return; }
    correctedGeometry.add(key);
    ensureFieldVisible(field);
  };
  viewport.addEventListener('resize', onViewportChange);
  viewport.addEventListener('scroll', onViewportChange);
  for (const type of ['pointerdown', 'keydown', 'wheel', 'focusin']) {
    doc.addEventListener(type, stop, true);
  }
  timer = view.setTimeout(stop, 1000);
  return stop;
}
