/** Story reader-only, session-local geometry. Never stores passage text. */
export const FOLIO_SCROLL_DISTANCE = 32;
export const FOLIO_INTENT_MS = 600;

export interface FolioGeometry {
  top: number;
  height: number;
  viewportHeight: number;
  viewportWidth: number;
  viewportTop: number;
}

export interface FolioAnchor {
  sessionId: string;
  messageId: string;
  offset: number;
}

export interface FolioIntent {
  anchor: FolioAnchor;
  origin: FolioGeometry;
  deadline: number;
}

/** The shared model creates these placeholders when canonical IDs are absent. */
export function isRealFolioMessageId(id: string): boolean {
  return Boolean(id && !/^temp_user_|^msg_model_\d+$/.test(id));
}

export function folioGeometry(el: HTMLElement): FolioGeometry {
  return {
    top: el.scrollTop,
    height: el.scrollHeight,
    viewportHeight: el.clientHeight,
    viewportWidth: el.clientWidth,
    viewportTop: el.getBoundingClientRect().top + el.clientTop,
  };
}

/** A scroll caused by resizing, reflow or content growth is not reader intent. */
export function sameFolioGeometry(a: FolioGeometry, b: FolioGeometry): boolean {
  return a.height === b.height && a.viewportHeight === b.viewportHeight &&
    a.viewportWidth === b.viewportWidth && Math.abs(a.viewportTop - b.viewportTop) <= 1;
}

/** First visible canonical row near the reading line; streaming preview has no turn ID. */
export function captureFolioAnchor(
  el: HTMLElement,
  sessionId: string,
  realIds: ReadonlySet<string>,
  geometry = folioGeometry(el),
): FolioAnchor | null {
  if (!sessionId || geometry.viewportHeight <= 0) return null;
  const viewportBottom = geometry.viewportTop + geometry.viewportHeight;
  const readingLine = geometry.viewportTop + Math.min(24, geometry.viewportHeight / 3);
  const rows = el.children;
  // The transcript renders ordered, non-overlapping direct children. Locate the
  // first row intersecting the reading line in O(log N), not on every scroll.
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom <= readingLine) low = mid + 1;
    else high = mid;
  }
  for (let i = low; i < rows.length; i++) {
    const row = rows[i] as HTMLElement;
    const rect = row.getBoundingClientRect();
    if (rect.top >= viewportBottom) break;
    const id = row.dataset.turnId;
    if (id && realIds.has(id) && isRealFolioMessageId(id) && rect.bottom > geometry.viewportTop && rect.height > 0) {
      return { sessionId, messageId: id, offset: rect.top - geometry.viewportTop };
    }
  }
  return null;
}

export function resolveFolioIntent(
  intent: FolioIntent,
  current: FolioGeometry,
  sessionId: string | null,
  now: number,
  currentAnchorOffset: number,
): 'pending' | 'arm' | 'cancel' {
  if (sessionId !== intent.anchor.sessionId || now > intent.deadline || !sameFolioGeometry(intent.origin, current)) {
    return 'cancel';
  }
  const distance = intent.origin.top - current.top;
  if (distance < -1 || !Number.isFinite(currentAnchorOffset) ||
      Math.abs(currentAnchorOffset - (intent.anchor.offset + distance)) > 1) return 'cancel';
  return distance >= FOLIO_SCROLL_DISTANCE ? 'arm' : 'pending';
}

/** Return to the saved offset relative to the same canonical row. Clamp only
 * where a changed row/viewport or a transcript boundary makes it impossible. */
export function folioScrollTarget(
  anchor: FolioAnchor,
  geometry: FolioGeometry,
  row: Pick<DOMRect, 'top' | 'height'>,
): number | null {
  if (row.height <= 0 || geometry.viewportHeight <= 0) return null;
  const offset = Math.max(1 - row.height, Math.min(anchor.offset, geometry.viewportHeight - 1));
  const desired = geometry.top + row.top - geometry.viewportTop - offset;
  return Math.max(0, Math.min(desired, geometry.height - geometry.viewportHeight));
}

export function findFolioRow(el: HTMLElement, messageId: string): HTMLElement | null {
  if (!isRealFolioMessageId(messageId)) return null;
  for (const row of el.children) {
    const node = row as HTMLElement;
    if (node.dataset.turnId === messageId) return node;
  }
  return null;
}

/** Explicit Return can race a native PageUp/wheel smooth scroll in the compositor.
 * Reassert only the same focused passage during a short, bounded settle window.
 * Never take over fresh input or reflow/route/payload changes. */
export function settleFolioReturn(
  el: HTMLElement,
  row: HTMLElement,
  anchor: FolioAnchor,
  isCurrent: () => boolean,
): () => void {
  const doc = el.ownerDocument;
  const view = doc?.defaultView;
  if (!view) return () => {};
  const origin = folioGeometry(el);
  const originRow = row.getBoundingClientRect();
  const originContentTop = origin.top + originRow.top - origin.viewportTop;
  const deadline = view.performance.now() + FOLIO_INTENT_MS;
  let stopped = false;
  let pendingFrame = 0;
  let timer = 0;
  let corrections = 0;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (pendingFrame) view.cancelAnimationFrame(pendingFrame);
    view.clearTimeout(timer);
    el.removeEventListener('scroll', queue);
    for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) doc.removeEventListener(type, onInput, true);
    doc.removeEventListener('focusin', onFocus, true);
  };
  const onInput = (event: Event) => { if (event.isTrusted) stop(); };
  const onFocus = (event: FocusEvent) => { if (event.target !== row) stop(); };
  const correct = () => {
    pendingFrame = 0;
    const current = folioGeometry(el);
    if (stopped || view.performance.now() > deadline || !isCurrent() || !el.isConnected ||
        row.parentElement !== el || doc.activeElement !== row || !sameFolioGeometry(origin, current) ||
        corrections >= 8) { stop(); return; }
    const rect = row.getBoundingClientRect();
    const contentTop = current.top + rect.top - current.viewportTop;
    if (Math.abs(contentTop - originContentTop) > 1 || Math.abs(rect.height - originRow.height) > 1) { stop(); return; }
    const target = folioScrollTarget(anchor, current, rect);
    if (target === null) { stop(); return; }
    if (Math.abs(target - current.top) > 1) {
      corrections++;
      el.scrollTo({ top: target, behavior: 'instant' });
    }
  };
  function queue() {
    if (!stopped && !pendingFrame) pendingFrame = view!.requestAnimationFrame(correct);
  }
  el.addEventListener('scroll', queue, { passive: true });
  for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) doc.addEventListener(type, onInput, { capture: true, passive: true });
  doc.addEventListener('focusin', onFocus, true);
  timer = view.setTimeout(stop, FOLIO_INTENT_MS);
  queue();
  return stop;
}
