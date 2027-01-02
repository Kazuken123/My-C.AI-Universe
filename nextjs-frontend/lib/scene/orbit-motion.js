import { getMotionController } from './motion-preference.js';
import { SCENE_SPARKS, nextSceneSpark } from './scene-spark-prompts.js';

export { SCENE_SPARKS, nextSceneSpark };
export function sceneSparkHref(base, characterId, prompt) {
  if (!characterId || !prompt.trim() || !['/chat', '/chat/', '/chat.html'].includes(base)) return '';
  const params = new URLSearchParams({ opener: prompt.trim().slice(0, 1000) });
  if (base === '/chat' || base === '/chat.html') { params.set('id', characterId); return '/chat?' + params; }
  return base + encodeURIComponent(characterId) + '?' + params;
}
export function bindSceneSpark(island, signal, env = globalThis) {
  const { document = globalThis.document, navigator = globalThis.navigator, MutationObserver = globalThis.MutationObserver } = env;
  const prompt = island.querySelector('[data-spark-prompt]');
  const select = island.querySelector('[data-spark-character]');
  const start = island.querySelector('[data-spark-start]');
  const status = island.querySelector('[data-spark-status]');
  const grid = document.getElementById('discover-grid');
  if (!prompt || !select || !start || !status) return () => {};
  const moods = [...island.querySelectorAll('[data-spark-mood]')];
  let mood = 'cozy';
  let previous = 0;
  let snapshot = '';
  let copyVersion = 0;
  function updateAction() {
    const href = sceneSparkHref(island.dataset.chatBase, select.value, prompt.value);
    start.href = href || '#character-roster';
    start.querySelector('span').textContent = href ? 'Use this scene' : 'Browse characters';
    start.setAttribute('aria-disabled', String(Boolean(select.value && !prompt.value.trim())));
  }
  function generate(nextMood = mood) {
    const result = nextSceneSpark(nextMood, nextMood === mood ? previous : -1);
    mood = nextMood; previous = result.index;
    prompt.value = result.text;
    moods.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sparkMood === mood)));
    status.textContent = 'New scene ready. Edit any part of it.';
    updateAction();
  }
  function syncCharacters() {
    const cards = grid ? [...grid.querySelectorAll('[data-char-card]')] : [];
    const characters = cards.map(card => ({ id: card.dataset.charCard, name: card.querySelector('.cai-card-name')?.textContent.trim() || 'Character' })).filter(character => character.id);
    const loading = grid?.getAttribute('aria-busy') === 'true';
    const signature = JSON.stringify([loading, characters]);
    if (signature === snapshot) return;
    snapshot = signature;
    const selected = select.value;
    const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = loading ? 'Loading characters...' : characters.length ? 'Choose a character' : 'No characters in the current results';
    select.replaceChildren(placeholder);
    characters.forEach(character => { const option = document.createElement('option'); option.value = character.id; option.textContent = character.name; select.append(option); });
    select.disabled = loading || !characters.length;
    if (!loading && characters.some(character => character.id === selected)) select.value = selected;
    status.textContent = loading ? 'Waiting for the character catalogue...' : characters.length ? 'Choose who joins your scene.' : 'Try clearing the catalogue filters, or copy the prompt for later.';
    updateAction();
  }
  moods.forEach(button => button.addEventListener('click', () => generate(button.dataset.sparkMood), { signal }));
  island.querySelector('[data-spark-reroll]')?.addEventListener('click', () => generate(), { signal });
  prompt.addEventListener('input', () => { copyVersion++; updateAction(); }, { signal });
  select.addEventListener('change', updateAction, { signal });
  start.addEventListener('click', event => {
    if (select.value && !prompt.value.trim()) { event.preventDefault(); status.textContent = 'Write an opening scene first.'; prompt.focus(); }
  }, { signal });
  island.querySelector('[data-spark-copy]')?.addEventListener('click', async () => {
    const value = prompt.value.trim();
    if (!value) { status.textContent = 'Write an opening scene first.'; prompt.focus(); return; }
    const version = ++copyVersion;
    try {
      await navigator.clipboard.writeText(value);
      if (!signal.aborted && version === copyVersion) status.textContent = 'Scene copied.';
    } catch {
      if (!signal.aborted && version === copyVersion) { prompt.focus(); prompt.select(); status.textContent = 'Copy is unavailable here. The scene is selected for manual copying.'; }
    }
  }, { signal });
  const observer = grid ? new MutationObserver(syncCharacters) : null;
  observer?.observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
  syncCharacters();
  return () => observer?.disconnect();
}

export function orbitMotionAllowed(env = globalThis) {
  const root = env?.document?.documentElement;
  if (root?.dataset?.orbitMotion === 'paused') return false;
  if (root?.dataset?.orbitMotion === 'running') return true;
  return !getMotionController(env).isPaused();
}

export function orbitScrollTimelinesSupported() {
  return Boolean(typeof window !== 'undefined' && window.CSS?.supports?.('(animation-timeline: view()) and (animation-range: entry)'));
}

/** Run the update exactly once, including browsers without View Transitions. */
export function orbitViewTransition(update) {
  if (!orbitMotionAllowed() || typeof document.startViewTransition !== 'function') return update();
  let updated = false;
  let result;
  const commit = () => {
    if (!updated) { updated = true; result = update(); }
    return result;
  };
  try {
    const transition = document.startViewTransition(commit);
    transition.ready?.catch(() => {});
    transition.updateCallbackDone?.catch(() => {});
    return transition;
  } catch {
    return commit();
  }
}

// The mode switch scrolls away beneath the sticky header. Cache that crossing
// on layout changes, then use the workspace's existing scroll frame.
function bindSparkDock(island, menu, signal, refresh) {
  const doc = island.ownerDocument;
  const view = doc?.defaultView;
  if (!view) return;
  const header = doc.querySelector('.mobile-header');
  const nav = doc.querySelector('.orbit-discover[data-discover-mode="characters"] .atlas-discover-mode-toggle');
  if (!header || !nav) return;

  const mobile = view.matchMedia('(max-width: 768px)');
  const viewport = view.visualViewport;
  const pointers = new Set();
  let composing = false;
  let hovering = false;
  let crossing = 0;
  let locked = false;
  let pinned = false;
  let docked = false;
  const hardBlocked = () => hovering || pointers.size || composing ||
    island.classList.contains('is-open') ||
    island.parentElement.inert || doc.querySelector('dialog[open], #mobileMenuBtn[aria-expanded="true"]');
  const focusPinned = () => island.contains(doc.activeElement) ||
    doc.activeElement?.matches('input, textarea, select, [contenteditable="true"], .mobile-brand');

  function syncLock() {
    if (signal.aborted) return;
    const nextLocked = Boolean(hardBlocked());
    const nextPinned = Boolean(focusPinned());
    if (locked === nextLocked && pinned === nextPinned) return;
    const wasLocked = locked;
    locked = nextLocked;
    pinned = nextPinned;
    if (wasLocked !== locked) {
      // A press can land during travel. Hold that exact frame until release.
      for (const animation of island.getAnimations()) {
        if (animation.transitionProperty !== 'translate') continue;
        if (locked) animation.pause();
        else animation.play();
      }
    }
    if (!locked) refresh();
  }

  function measure() {
    if (!mobile.matches) return;
    crossing = nav.getBoundingClientRect().bottom + view.scrollY - header.getBoundingClientRect().bottom;
    refresh();
  }
  function update(scrollTop) {
    if (!mobile.matches || locked || !crossing) return;
    // Allow collapsed focus-pinned Spark to dock into the header so it never covers search.
    const next = docked ? (pinned || scrollTop > crossing - 16) : scrollTop >= crossing;
    if (docked === next) return;
    docked = next;
    island.classList.toggle('is-docked', docked);
  }

  function fitPanel() {
    if (!mobile.matches || menu.hidden) return;
    const dock = island.parentElement.getBoundingClientRect();
    const rect = island.getBoundingClientRect();
    const bottom = viewport ? viewport.offsetTop + viewport.height : view.innerHeight;
    island.style.setProperty('--panel-left', `${dock.left - rect.left}px`);
    island.style.setProperty('--panel-space', `${bottom - rect.bottom - 16}px`);
    const field = doc.activeElement;
    if (menu.contains(field)) {
      const bounds = menu.getBoundingClientRect();
      const target = field.getBoundingClientRect();
      if (target.bottom > bounds.bottom) menu.scrollTop += target.bottom - bounds.bottom + 4;
      else if (target.top < bounds.top) menu.scrollTop -= bounds.top - target.top + 4;
    }
  }

  const watch = (node, type, listener) => node?.addEventListener(type, listener, { signal });
  watch(island, 'pointerenter', e => { hovering = e.pointerType === 'mouse'; syncLock(); });
  watch(island, 'pointerleave', () => { hovering = false; syncLock(); });
  watch(island, 'pointerdown', e => { pointers.add(e.pointerId); syncLock(); });
  for (const type of ['pointerup', 'pointercancel']) {
    watch(doc, type, e => { if (pointers.delete(e.pointerId)) syncLock(); });
  }
  watch(doc, 'compositionstart', () => { composing = true; syncLock(); });
  watch(doc, 'compositionend', () => { composing = false; syncLock(); });
  watch(doc, 'focusin', syncLock);
  watch(doc, 'focusout', () => view.queueMicrotask(syncLock));
  watch(viewport, 'resize', fitPanel);
  watch(viewport, 'scroll', fitPanel);
  watch(view, 'resize', measure);
  const size = new view.ResizeObserver(measure);
  size.observe(nav);
  size.observe(header);
  const overlays = new view.MutationObserver(syncLock);
  overlays.observe(island.parentElement, { attributes: true, attributeFilter: ['inert'] });
  overlays.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['open', 'aria-expanded'] });
  signal.addEventListener('abort', () => { size.disconnect(); overlays.disconnect(); }, { once: true });
  syncLock();
  measure();
  return { update, fitPanel, syncLock };
}

/** Dashboard controls shared by Express and Next. No duplicate API requests. */
export function createUniverseControls(env = globalThis, refreshScroll = () => {}) {
  const {
    document = globalThis.document,
    AbortController = globalThis.AbortController,
    ResizeObserver = globalThis.ResizeObserver,
    MutationObserver = globalThis.MutationObserver,
    getComputedStyle = globalThis.getComputedStyle,
    requestAnimationFrame = globalThis.requestAnimationFrame,
    cancelAnimationFrame = globalThis.cancelAnimationFrame,
    setTimeout = globalThis.setTimeout,
    clearTimeout = globalThis.clearTimeout,
    queueMicrotask = globalThis.queueMicrotask,
  } = env;
  const islands = new Map();
  const closingMenus = new Set();
  const docks = new Map();
  const rails = new Map();
  const motionAllowed = () => orbitMotionAllowed(env);

  function bindIsland(island) {
    const trigger = island.querySelector('.island-trigger');
    const menu = island.querySelector('.island-menu');
    if (!trigger || !menu) return () => {};
    const controller = new AbortController();
    const { signal } = controller;
    let open = false;
    let pinned = false;
    let closeTimer;
    let hideTimer;
    let resizeFrame = 0;
    let ignoreFocus = false;
    const dock = island.hasAttribute('data-scene-spark')
      ? bindSparkDock(island, menu, signal, refreshScroll)
      : null;
    if (dock) docks.set(island, dock);
    const resize = () => {
      if (signal.aborted) return;
      const dockWidth = island.parentElement?.getBoundingClientRect?.().width || 440;
      island.style.setProperty('--island-panel-width', `${Math.max(0, Math.min(440, dockWidth) - 2)}px`);
      dock?.fitPanel();
      if (open) island.style.setProperty('--island-height', `${Math.min(menu.scrollHeight, parseFloat(getComputedStyle(menu).maxHeight) || menu.scrollHeight) + trigger.offsetHeight + 2}px`);
    };
    const queueResize = () => {
      if (!signal.aborted && !resizeFrame) resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; resize(); });
    };
    function cancelExit() {
      clearTimeout(hideTimer);
      closingMenus.delete(finishExit);
    }
    function finishExit() {
      cancelExit();
      if (!signal.aborted && !open) menu.hidden = true;
    }
    function setOpen(value, restoreFocus = false) {
      if (signal.aborted) return;
      clearTimeout(closeTimer);
      // A second close (e.g. pointerleave followed by focusout) must not
      // cancel the first exit's final hide. Reopening alone cancels it.
      if (value === open) {
        if (open) resize();
        else if (!motionAllowed()) finishExit();
        return;
      }
      cancelExit();
      open = value;
      trigger.setAttribute('aria-expanded', String(value));
      trigger.setAttribute('aria-label', value ? 'Close Scene Spark' : 'Open Scene Spark');
      if (value) {
        menu.hidden = false;
        menu.inert = false;
        // Commit the collapsed layout before changing geometry, including first hover.
        void island.offsetHeight;
        island.classList.add('is-open');
        dock?.syncLock();
        resize();
      } else {
        pinned = false;
        menu.inert = true;
        island.classList.remove('is-open');
        if (motionAllowed()) {
          closingMenus.add(finishExit);
          hideTimer = setTimeout(finishExit, 640);
        } else {
          finishExit();
        }
        if (restoreFocus) {
          ignoreFocus = true;
          trigger.focus({ preventScroll: true });
          ignoreFocus = false;
        }
        dock?.syncLock();
      }
    }
    island.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse') setOpen(true);
    }, { signal });
    island.addEventListener('pointerleave', () => {
      if (!pinned && !menu.contains(document.activeElement) && !trigger.matches(':focus-visible')) closeTimer = setTimeout(() => setOpen(false), 180);
    }, { signal });
    trigger.addEventListener('click', () => {
      if (pinned) setOpen(false); else { pinned = true; setOpen(true); }
    }, { signal });
    island.addEventListener('focusin', event => {
      if (!ignoreFocus && (event.target !== trigger || trigger.matches(':focus-visible'))) setOpen(true);
    }, { signal });
    island.addEventListener('focusout', () => {
      queueMicrotask(() => { if (!signal.aborted && !island.contains(document.activeElement) && !island.matches(':hover')) setOpen(false); });
    }, { signal });
    island.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false, true); }
      if (event.key === 'ArrowDown' && event.target === trigger) {
        event.preventDefault(); setOpen(true); menu.querySelector('button, textarea, select, a')?.focus();
      }
    }, { signal });
    document.addEventListener('pointerdown', event => {
      if (open && !island.contains(event.target)) setOpen(false);
    }, { signal });
    menu.addEventListener('click', event => {
      const link = event.target.closest('a');
      if (link && link.getAttribute('aria-disabled') !== 'true') setOpen(false);
    }, { signal });
    const observer = new ResizeObserver(queueResize);
    observer.observe(menu);
    const stopSpark = island.hasAttribute('data-scene-spark') ? bindSceneSpark(island, signal, env) : () => {};
    const dockObserver = island.parentElement ? new ResizeObserver(queueResize) : null;
    if (dockObserver) dockObserver.observe(island.parentElement);
    return () => { docks.delete(island); controller.abort(); clearTimeout(closeTimer); cancelExit(); cancelAnimationFrame(resizeFrame); observer.disconnect(); dockObserver?.disconnect(); stopSpark(); };
  }

  function bindRail(rail) {
    const track = rail.querySelector('.character-track');
    const previous = rail.querySelector('[data-rail-prev]');
    const next = rail.querySelector('[data-rail-next]');
    const status = rail.querySelector('[data-rail-status]');
    if (!track || !previous || !next) return () => {};
    const controller = new AbortController();
    const { signal } = controller;
    let frame;
    let statusTimer;
    let swipeTimer;
    let scrollAnimFrame = 0;
    let scrollAnimTarget = null;
    const isRealBrowser = typeof globalThis.window !== 'undefined' && window === globalThis.window && typeof performance !== 'undefined';
    const cards = () => [...track.querySelectorAll(':scope > .bento-cell:has([data-char-card])')];

    function cancelScrollAnim() {
      if (scrollAnimFrame) {
        cancelAnimationFrame(scrollAnimFrame);
        scrollAnimFrame = 0;
      }
      if (scrollAnimTarget !== null && track.style) {
        track.style.scrollSnapType = '';
      }
      scrollAnimTarget = null;
    }

    function animateScrollTo(targetLeft, durationMs = 460) {
      const maxLeft = Math.max(0, track.scrollWidth - track.clientWidth);
      const clampedTarget = Math.max(0, Math.min(maxLeft, targetLeft));
      cancelScrollAnim();
      if (!isRealBrowser || !motionAllowed()) {
        track.scrollTo({ left: clampedTarget, behavior: motionAllowed() ? 'smooth' : 'instant' });
        queueUpdate();
        return;
      }
      const startLeft = track.scrollLeft;
      const distance = clampedTarget - startLeft;
      if (Math.abs(distance) < 1) {
        track.scrollLeft = clampedTarget;
        queueUpdate();
        return;
      }
      scrollAnimTarget = clampedTarget;
      if (track.style) track.style.scrollSnapType = 'none';
      const startTime = performance.now();
      const step = (now) => {
        if (!motionAllowed()) {
          track.scrollLeft = clampedTarget;
          if (track.style) track.style.scrollSnapType = '';
          scrollAnimFrame = 0;
          scrollAnimTarget = null;
          queueUpdate();
          return;
        }
        const elapsed = Math.max(0, now - startTime);
        const t = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - t, 4);
        track.scrollLeft = startLeft + distance * eased;
        if (t < 1) {
          scrollAnimFrame = requestAnimationFrame(step);
        } else {
          track.scrollLeft = clampedTarget;
          if (track.style) track.style.scrollSnapType = '';
          scrollAnimFrame = 0;
          scrollAnimTarget = null;
          queueUpdate();
        }
      };
      scrollAnimFrame = requestAnimationFrame(step);
    }

    function preloadUpcomingCards() {
      try {
        const bounds = typeof track.getBoundingClientRect === 'function' ? track.getBoundingClientRect() : null;
        const trackRight = bounds ? bounds.right : (track.clientWidth || 800);
        const allCardEls = cards();
        for (const card of allCardEls) {
          if (!card || typeof card.getBoundingClientRect !== 'function') continue;
          const r = card.getBoundingClientRect();
          if (r.left <= trackRight + 1400) {
            const img = card.querySelector ? card.querySelector('img.cai-avatar') : null;
            if (img) {
              if (img.loading === 'lazy') img.loading = 'eager';
              const src = img.src || img.getAttribute?.('src');
              if (src && typeof Image !== 'undefined') {
                const pre = new Image();
                pre.src = src;
                if (typeof pre.decode === 'function') pre.decode().catch(() => {});
              }
            }
          }
        }
      } catch {}
    }

    function update() {
      frame = 0;
      const items = cards();
      const max = track.scrollWidth - track.clientWidth;
      const busy = track.getAttribute('aria-busy') === 'true';
      const atStart = busy || !items.length || track.scrollLeft <= 2;
      const atEnd = busy || !items.length || max < 2 || track.scrollLeft >= max - 2;
      for (const [button, hide] of [[previous, atStart], [next, atEnd]]) {
        if (hide && document.activeElement === button) track.focus({ preventScroll: true });
        button.hidden = hide;
      }
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => {
        if (!items.length || busy) { status.textContent = ''; return; }
        const bounds = track.getBoundingClientRect();
        const visible = items.map((card, index) => ({ rect: card.getBoundingClientRect(), index })).filter(item => item.rect.right > bounds.left + 4 && item.rect.left < bounds.right - 4);
        if (visible.length) status.textContent = `Characters ${visible[0].index + 1}–${visible.at(-1).index + 1} of ${items.length}`;
      }, 180);
    }
    function queueUpdate() {
      if (!frame) frame = requestAnimationFrame(() => {
        update();
        preloadUpcomingCards();
      });
    }
    function move(direction) {
      const item = cards()[0];
      if (!item) return;
      const stride = item.getBoundingClientRect().width + parseFloat(getComputedStyle(track).columnGap || 0);
      const count = Math.max(1, Math.floor(track.clientWidth / stride));
      if (motionAllowed()) {
        const allItems = cards();
        allItems.forEach((card, idx) => {
          card.style?.setProperty?.('--swipe-order', String(idx % Math.max(1, count + 2)));
        });
        rail.dataset.swipeDir = direction > 0 ? 'next' : 'prev';
        rail.classList.remove('is-swiping');
        void rail.offsetWidth;
        rail.classList.add('is-swiping');
        clearTimeout(swipeTimer);
        swipeTimer = setTimeout(() => {
          rail.classList.remove('is-swiping');
          delete rail.dataset.swipeDir;
        }, 480);
      }
      const delta = direction * stride * count;
      if (isRealBrowser && motionAllowed()) {
        const baseLeft = scrollAnimTarget !== null ? scrollAnimTarget : track.scrollLeft;
        animateScrollTo(baseLeft + delta, 460);
      } else {
        track.scrollBy({ left: delta, behavior: motionAllowed() ? 'smooth' : 'instant' });
      }
    }
    previous.addEventListener('click', () => move(-1), { signal });
    previous.addEventListener('pointerenter', preloadUpcomingCards, { signal });
    next.addEventListener('click', () => move(1), { signal });
    next.addEventListener('pointerenter', preloadUpcomingCards, { signal });
    next.addEventListener('focus', preloadUpcomingCards, { signal });
    next.addEventListener('touchstart', preloadUpcomingCards, { passive: true, signal });
    track.addEventListener('wheel', cancelScrollAnim, { passive: true, signal });
    track.addEventListener('touchstart', cancelScrollAnim, { passive: true, signal });
    track.addEventListener('pointerdown', cancelScrollAnim, { passive: true, signal });
    track.addEventListener('scroll', queueUpdate, { passive: true, signal });
    track.addEventListener('keydown', event => {
      if (event.target !== track) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); move(event.key === 'ArrowRight' ? 1 : -1); }
      if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); animateScrollTo(event.key === 'Home' ? 0 : track.scrollWidth, 480); }
    }, { signal });
    const size = new ResizeObserver(queueUpdate); size.observe(track);
    const content = new MutationObserver(queueUpdate); content.observe(track, { childList: true, attributes: true, attributeFilter: ['aria-busy'] });
    update();
    preloadUpcomingCards();
    return () => { controller.abort(); cancelScrollAnim(); size.disconnect(); content.disconnect(); cancelAnimationFrame(frame); clearTimeout(statusTimer); clearTimeout(swipeTimer); };
  }
  const scan = () => {
    for (const collection of [islands, rails]) for (const [element, cleanup] of collection) if (!element.isConnected) { cleanup(); collection.delete(element); }
    document.querySelectorAll('[data-universe-island]').forEach(el => { if (!islands.has(el)) islands.set(el, bindIsland(el)); });
    document.querySelectorAll('[data-character-rail]').forEach(el => { if (!rails.has(el)) rails.set(el, bindRail(el)); });
  };
  scan.finishClosingMenus = () => { for (const finish of closingMenus) finish(); };
  scan.updateDock = (island, scrollTop) => docks.get(island)?.update(scrollTop);
  scan.destroy = () => {
    for (const collection of [islands, rails]) {
      for (const cleanup of collection.values()) cleanup();
      collection.clear();
    }
  };
  return scan;
}

/** Shared progressive enhancement. Works with static pages and Next route changes. */
export function initOrbitMotion(env = globalThis) {
  const {
    window = globalThis.window,
    document = globalThis.document,
    localStorage = globalThis.localStorage,
    AbortController = globalThis.AbortController,
    getComputedStyle = globalThis.getComputedStyle,
    MutationObserver = globalThis.MutationObserver,
    requestAnimationFrame = globalThis.requestAnimationFrame,
    cancelAnimationFrame = globalThis.cancelAnimationFrame,
  } = env;
  if (!window || !document) return { scan() {}, destroy() {} };
  if (window.__orbitMotion) return window.__orbitMotion;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const signal = controller?.signal;
  const listenerOpts = signal ? { signal } : {};
  const passiveListenerOpts = signal ? { passive: true, signal } : { passive: true };
  const root = document.documentElement;
  const scanUniverseControls = createUniverseControls(env, queueScrollUpdate);
  window.orbitViewTransition = orbitViewTransition;
  // Clear any legacy non-higgsfield theme override while honoring shared motion preference.
  try {
    if (root.dataset.theme !== 'higgsfield' || localStorage?.getItem?.('cai_skill_theme') !== null) {
      root.dataset.theme = 'higgsfield';
      localStorage?.removeItem?.('cai_skill_theme');
    }
  } catch {}
  const motionController = getMotionController(env);
  const initialMotion = motionController.syncFromEnvironment();
  root.dataset.orbitMotion = initialMotion.mode;
  window.ambientCanvas?.setPaused?.(initialMotion.paused);
  const unsubscribeMotion = motionController.subscribe((state) => {
    root.dataset.orbitMotion = state.mode;
    if (state.paused) scanUniverseControls.finishClosingMenus();
    window.ambientCanvas?.setPaused?.(state.paused);
  });
  let observed = new WeakSet();
  let scrollFrame = 0;
  function updateScroll() {
    scrollFrame = 0;
    document.querySelectorAll('.main-workspace').forEach(scroller => {
      // Mobile pages scroll the document; desktop uses the workspace panel.
      const source = getComputedStyle(scroller).overflowY === 'visible' ? document.scrollingElement : scroller;
      if (!source) return;
      const bar = scroller.querySelector('.discover-topbar');
      const isScrolled = source.scrollTop > 24;
      const island = document.querySelector('[data-universe-island]');
      scanUniverseControls.updateDock(island, source.scrollTop);
      island?.classList.toggle('is-scrolled', isScrolled);
      bar?.classList.toggle('is-scrolled', isScrolled);
      const max = source.scrollHeight - source.clientHeight;
      if (bar) {
        if (source.scrollTop > 0) {
          bar.style.setProperty('--scroll-progress', String(max > 0 ? source.scrollTop / max : 0));
        } else if (bar.style.getPropertyValue('--scroll-progress')) {
          bar.style.removeProperty('--scroll-progress');
        }
      }
      const art = scroller.querySelector('.orbit-art');
      if (art && !art.classList?.contains('universe-art')) {
        art.style.setProperty('--orbit-parallax', `${Math.min(source.scrollTop * .08, 36)}px`);
      }
    });
  }
  function queueScrollUpdate() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll);
  }
  window.addEventListener('scroll', queueScrollUpdate, { ...passiveListenerOpts, capture: true });
  window.addEventListener('resize', queueScrollUpdate, passiveListenerOpts);
  const baseRevealSelector = '.orbit-hero:not(.universe-hero) .orbit-hero-copy, .orbit-art:not(.universe-art), .orbit-strip:not(.universe-strip), .orbit-section-heading, .orbit-continue, .orbit-footer, .studio-card, .persona-card';
  const revealSelector = () => orbitScrollTimelinesSupported() ? baseRevealSelector : `${baseRevealSelector}, .bento-cell`;
  let observer = null;
  function refreshRevealObserver() {
    observer?.disconnect();
    observed = new WeakSet();
    observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
      entries.forEach(({ target, isIntersecting }) => {
        if (target.matches('.orbit-art')) target.dataset.inView = String(isIntersecting);
        if (isIntersecting) {
          target.dataset.reveal = 'visible';
          if (!target.matches('.orbit-art')) observer?.unobserve(target);
        }
      });
    }, { threshold: .06 }) : null;
  }
  refreshRevealObserver();

  function scan() {
    scanUniverseControls();
    const allowMotion = orbitMotionAllowed(env);
    document.querySelectorAll('.orbit-art.universe-art').forEach((art) => {
      if (observed.has(art)) return;
      observed.add(art);
      observer?.observe(art);
    });
    document.querySelectorAll(revealSelector()).forEach((el, index) => {
      if (observed.has(el)) return;
      observed.add(el);
      el.classList.add('orbit-reveal');
      if (allowMotion) {
        el.style.transitionDelay = `${Math.min(index % 4, 3) * 55}ms`;
      }
      // Content remains visible if this enhancement cannot run or motion is paused.
      el.dataset.reveal = observer && allowMotion ? 'waiting' : 'visible';
      observer?.observe(el);
    });
    queueScrollUpdate();
  }

  let scanPending = false;
  let scanFrame = 0;
  const mutationObserver = document.body && typeof MutationObserver === 'function'
    ? new MutationObserver(records => {
      if (scanPending || !records.some(record => record.addedNodes.length || record.removedNodes.length)) return;
      scanPending = true;
      scanFrame = requestAnimationFrame(() => { scanPending = false; scanFrame = 0; scan(); });
    })
    : null;
  mutationObserver?.observe?.(document.body, { childList: true, subtree: true });
  // Smoothly interpolated fluid card sheen (eliminates blocky 3D tilt & raw snaps).
  let activeCard = null;
  let sheenCurX = 0;
  let sheenCurY = 0;
  let sheenTargetX = 0;
  let sheenTargetY = 0;
  let sheenFrame = 0;
  function stepSheen() {
    sheenFrame = 0;
    if (!activeCard || !activeCard.isConnected) { activeCard = null; return; }
    sheenCurX += (sheenTargetX - sheenCurX) * 0.14;
    sheenCurY += (sheenTargetY - sheenCurY) * 0.14;
    activeCard.style.setProperty('--fluid-x', `${sheenCurX.toFixed(1)}px`);
    activeCard.style.setProperty('--fluid-y', `${sheenCurY.toFixed(1)}px`);
    if (Math.abs(sheenTargetX - sheenCurX) > 0.35 || Math.abs(sheenTargetY - sheenCurY) > 0.35) {
      sheenFrame = requestAnimationFrame(stepSheen);
    }
  }
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !orbitMotionAllowed(env)) return;
    const card = event.target.closest?.('.orbit-discover .card-shell');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const nx = event.clientX - rect.left;
    const ny = event.clientY - rect.top;
    if (card !== activeCard) {
      activeCard = card;
      sheenCurX = nx;
      sheenCurY = ny;
    }
    sheenTargetX = nx;
    sheenTargetY = ny;
    if (!sheenFrame) sheenFrame = requestAnimationFrame(stepSheen);
  }, passiveListenerOpts);
  document.addEventListener('pointerout', event => {
    const card = event.target.closest?.('.orbit-discover .card-shell');
    if (!card || card.contains(event.relatedTarget)) return;
    if (activeCard === card) activeCard = null;
  }, passiveListenerOpts);
  document.addEventListener('visibilitychange', () => root.classList.toggle('orbit-page-hidden', document.hidden), listenerOpts);
  scanUniverseControls();
  if (typeof requestAnimationFrame === 'function') {
    scanFrame = requestAnimationFrame(() => { scanFrame = 0; scan(); });
  } else {
    scan();
  }
  const handle = {
    scan,
    destroy() {
      controller?.abort();
      unsubscribeMotion();
      scanUniverseControls.destroy?.();
      mutationObserver?.disconnect?.();
      observer?.disconnect?.();
      if (scrollFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scrollFrame);
      if (scanFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scanFrame);
      if (sheenFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(sheenFrame);
      if (window.__orbitMotion === handle) delete window.__orbitMotion;
    },
  };
  window.__orbitMotion = handle;
  return handle;
}
