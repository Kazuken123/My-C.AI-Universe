import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SHADER_SOURCES, createParticles, mountUniverseScene, initUniverseScenes, seedUniverseScene } from '../nextjs-frontend/lib/scene/universe-scene.js';

function harness({ width = 600, height = 400, unavailable = false, contextThrows = false, shaderFails = false, framebufferFails = false, paused = false, reducedMotion = false, fallbackOnly = false, seed, options } = {}) {
  const frames = new Map();
  const observers = [];
  const calls = { draws: 0, deletedBuffers: 0, deletedPrograms: 0, particles: 0, pointer: [0, 0], batches: [], blends: [], geometry: null };
  let nextFrame = 0;
  class Element extends EventTarget {
    constructor() { super(); this.dataset = {}; this.isConnected = true; this.clientWidth = width; this.clientHeight = height; }
    getBoundingClientRect() { return { left: 0, top: 0, width, height }; }
  }
  class Observer {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; }
    disconnect() { this.disconnected = true; }
  }
  const preference = new EventTarget();
  preference.matches = reducedMotion;
  const gl = {
    FRAMEBUFFER_COMPLETE: 19, FRAMEBUFFER: 20, TEXTURE_2D: 21, TRIANGLES: 22,
    createTexture: () => ({}), createFramebuffer: () => ({}),
    checkFramebufferStatus: () => framebufferFails ? 0 : 19,
    bindFramebuffer(_, value) { calls.target = value; },
    deleteFramebuffer() { calls.framebuffersReleased = (calls.framebuffersReleased || 0) + 1; },
    deleteTexture() { calls.texturesReleased = (calls.texturesReleased || 0) + 1; },
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, ALIASED_POINT_SIZE_RANGE: 8,
    BLEND: 9, SRC_ALPHA: 10, ONE: 11, ONE_MINUS_SRC_ALPHA: 12, COLOR_BUFFER_BIT: 13, POINTS: 14,
    createProgram: () => ({}), createShader: () => ({}), createBuffer: () => ({}),
    getShaderParameter: () => !shaderFails, getProgramParameter: () => true,
    getAttribLocation: () => 0, getUniformLocation: (_, name) => name, getParameter: () => [1, 256],
    uniform1f(name, value) {
      if (name === 'uTime') calls.time = value;
      if (name === 'uRadius') calls.radius = value;
    },
    uniform2f(name, x, y) {
      if (name === 'uPointer') calls.pointer = [x, y];
      if (name === 'uCenter') calls.center = [x, y];
    },
    drawArrays(_, first, count) { calls.draws++; calls.particles += count; calls.batches.push({ mode: _, target: calls.target, first, count, blend: calls.blends.at(-1) }); },
    deleteBuffer() { calls.deletedBuffers++; }, deleteProgram() { calls.deletedPrograms++; },
  };
  for (const method of ['uniform1i', 'bindTexture', 'disable', 'disableVertexAttribArray', 'texParameteri', 'texImage2D', 'framebufferTexture2D', 'shaderSource', 'compileShader', 'attachShader', 'linkProgram', 'useProgram', 'bindBuffer', 'bufferData', 'enableVertexAttribArray', 'vertexAttribPointer', 'enable', 'blendFuncSeparate', 'clearColor', 'deleteShader', 'viewport', 'clear']) gl[method] = () => {};
  gl.bufferData = (_, data) => { if (data.length > 6) calls.geometry = data; };
  gl.blendFuncSeparate = (...args) => calls.blends.push(args);
  const canvas = new Element();
  canvas.getContext = () => { if (contextThrows) throw new Error('GPU unavailable'); return unavailable ? null : gl; };
  const art = new Element();
  const host = new Element();
  const styles = new Map();
  host.style = { setProperty: (k, v) => styles.set(k, v), removeProperty: k => styles.delete(k) };
  const video = new Element();
  video.paused = true;
  video.getAttribute = name => video[name];
  video.play = async () => { video.paused = false; video.dispatchEvent(new Event('playing')); };
  video.pause = () => { video.paused = true; };
  host.querySelector = selector => selector === 'video' ? video : (fallbackOnly ? null : canvas);
  host.closest = () => art;
  const document = new Element();
  document.readyState = 'complete';
  document.hidden = false;
  document.body = new Element();
  document.documentElement = new Element();
  document.documentElement.dataset.orbitMotion = paused ? 'paused' : 'running';
  document.querySelectorAll = () => host.isConnected ? [host] : [];
  const env = {
    document,
    window: { matchMedia: () => preference, devicePixelRatio: 3, innerWidth: width >= 460 ? 1200 : width, IntersectionObserver: Observer },
    ResizeObserver: Observer,
    IntersectionObserver: Observer,
    MutationObserver: Observer,
    requestAnimationFrame: callback => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  if (seed) seedUniverseScene(host, seed);
  if (options) mountUniverseScene(host, env, options);
  initUniverseScenes(env);
  const scene = mountUniverseScene(host, env);
  const step = now => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(now)); };
  const visibility = value => {
    observers.filter(o => o.target === host && !o.options && !o.disconnected).at(-1).callback([{ isIntersecting: value }]);
  };
  visibility(true);
  const detach = () => {
    host.isConnected = false;
    observers.find(o => o.target === document.body).callback([{ addedNodes: [], removedNodes: [host] }]);
    step(200);
  };
  return { preference, canvas, video, host, art, document, env, calls, observers, frames, step, visibility, detach, scene, styles };
}

test('the visible scene halts animation under reduced motion and resumes when played', () => {
  const h = harness({ paused: true, reducedMotion: true });
  h.visibility(true);
  assert.equal(h.host.dataset.universeReady, 'true');
  assert.equal(h.host.dataset.sceneActive, 'false');
  assert.equal(h.frames.size, 0);
  const staticDraws = h.calls.draws;
  h.step(100);
  h.step(400);
  assert.equal(h.calls.draws, staticDraws);

  // Explicit user play override resumes animation frames without reload.
  h.env.window.__motionController.setPaused(false);
  assert.equal(h.host.dataset.sceneActive, 'true');
  assert.equal(h.frames.size, 1);
  h.step(100);
  const runningDraws = h.calls.draws;
  h.step(400);
  assert.ok(h.calls.draws > runningDraws);
  assert.equal(h.calls.time, 0.3);

  h.visibility(false);
  h.visibility(true);
  h.step(4000);
  assert.equal(h.calls.time, 0.3);
});

test('offscreen scenes and hidden tabs stop scheduling animation', () => {
  const h = harness();
  h.visibility(false);
  assert.equal(h.host.dataset.universeVisible, 'false');
  assert.equal(h.host.dataset.sceneActive, 'false');
  assert.equal(h.frames.size, 0);
  h.visibility(true);
  assert.equal(h.host.dataset.universeVisible, 'true');
  assert.equal(h.host.dataset.sceneActive, 'true');
  assert.equal(h.frames.size, 1);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.host.dataset.sceneActive, 'false');
  assert.equal(h.frames.size, 0);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.frames.size, 1);
});

test('compact layouts use fewer stars and cap display density', () => {
  const desktop = harness();
  const mobile = harness({ width: 340 });
  assert.ok(mobile.calls.particles < desktop.calls.particles);
  assert.equal(desktop.canvas.width, 900);
  assert.equal(mobile.canvas.width, 425);
  assert.ok(desktop.calls.particles > 5000);
});

test('pointer changes perspective while touch does not steer the camera', () => {
  const h = harness();
  const move = pointerType => h.art.dispatchEvent(Object.assign(new Event('pointermove'), { pointerType, clientX: 600, clientY: 0 }));
  move('touch'); h.step(100);
  assert.deepEqual(h.calls.pointer, [0, 0]);
  move('mouse'); h.step(200);
  assert.ok(h.calls.pointer[0] > 0);
  assert.ok(h.calls.pointer[1] < 0);
});

test('document pointer steering updates lens uPointer, CSS vars, and resets on leave', () => {
  const h = harness();
  const styleProps = {};
  if (h.host) h.host.style = { setProperty(k, v) { styleProps[k] = v; } };
  h.document.dispatchEvent(Object.assign(new Event('pointermove'), { pointerType: 'mouse', clientX: 1200, clientY: 0 }));
  h.step(200);
  assert.ok(h.calls.pointer[0] > 0);
  assert.ok(h.calls.pointer[1] < 0);
  if (h.host) {
    assert.ok(Number(styleProps['--pointer-x']) > 0);
    assert.ok(Number(styleProps['--pointer-y']) < 0);
  }
  h.document.dispatchEvent(new Event('pointerleave'));
  for (let i = 1; i <= 60; i++) h.step(200 + i * 35);
  assert.ok(Math.abs(h.calls.pointer[0]) < 0.01);
  assert.ok(Math.abs(h.calls.pointer[1]) < 0.01);
  const src = readFileSync(new URL('../nextjs-frontend/lib/scene/universe-scene.js', import.meta.url), 'utf8');
  assert.match(src, /lensUniforms\.uPointer/);
  assert.match(src, /dynamicCenter/);
  assert.match(src, /host\.style\?\.setProperty\?\.\('--pointer-x'/);
});

test('route removal releases GPU resources, observers and animation', () => {
  const h = harness();
  h.detach();
  assert.equal(h.calls.deletedBuffers, 2);
  assert.equal(h.calls.framebuffersReleased, 1);
  assert.equal(h.calls.texturesReleased, 1);
  assert.equal(h.calls.deletedPrograms, 2);
  assert.equal(h.frames.size, 0);
  assert.equal(h.host.dataset.universeReady, undefined);
  assert.equal(h.host.dataset.sceneActive, undefined);
  assert.ok(h.observers.filter(o => o.target !== h.document.body).every(o => o.disconnected));
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.frames.size, 0);
});

test('context loss displays the fallback and restoration resumes the scene', () => {
  const h = harness();
  const event = new Event('webglcontextlost', { cancelable: true });
  h.canvas.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(h.host.dataset.universeReady, undefined);
  assert.equal(h.frames.size, 0);
  h.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(h.host.dataset.universeReady, 'true');
  assert.equal(h.frames.size, 1);
});

test('unavailable WebGL, context errors and shader errors keep the fallback active while visible', () => {
  for (const options of [{ unavailable: true }, { contextThrows: true }, { shaderFails: true }, { framebufferFails: true }]) {
    const h = harness(options);
    assert.equal(h.host.dataset.universeReady, undefined);
    assert.equal(h.host.dataset.sceneActive, 'true');
    assert.equal(h.frames.size, 0);
    assert.equal(h.calls.draws, 0);
  }
});

test('the loading scene activates visible fallback layers without WebGL', () => {
  const source = readFileSync(new URL('../nextjs-frontend/app/(discover)/loading.tsx', import.meta.url), 'utf8');
  assert.match(source, /className="universe-scene" data-universe-scene/);
  const h = harness({ fallbackOnly: true, reducedMotion: false });
  assert.equal(h.host.dataset.sceneActive, 'true');
  assert.equal(h.calls.draws, 0);
  assert.equal(h.frames.size, 0);
  h.visibility(false);
  assert.equal(h.host.dataset.sceneActive, 'false');
  h.detach();
  assert.equal(h.host.dataset.sceneActive, undefined);

  const reduced = harness({ fallbackOnly: true, reducedMotion: true });
  assert.equal(reduced.host.dataset.sceneActive, 'false');
  reduced.detach();
});

test('duplicate script execution does not create a second renderer', () => {
  const h = harness();
  const observers = h.observers.length;
  initUniverseScenes(h.env);
  assert.equal(h.observers.length, observers);
  assert.equal(h.calls.draws, 3);
});

test('single-source renderer and stylesheet imports are wired cleanly', () => {
  const layoutSrc = readFileSync(new URL('../nextjs-frontend/app/layout.tsx', import.meta.url), 'utf8');
  assert.equal(existsSync(new URL('../nextjs-frontend/public/js/universe-scene.js', import.meta.url)), false);
  assert.equal(existsSync(new URL('../nextjs-frontend/app/orbit.css', import.meta.url)), false);
  assert.equal(existsSync(new URL('../nextjs-frontend/styles/orbit.css', import.meta.url)), true);
  assert.ok(layoutSrc.includes('../styles/orbit.css'));
});


test('the scene contains multiple celestial structures with substantial depth', () => {
  const h = harness();
  const data = h.calls.geometry;
  const kinds = new Set();
  let nearest = -Infinity, farthest = Infinity;
  for (let i = 0; i < data.length; i += 15) {
    kinds.add(data[i + 14]);
    const z = data[i + 2] + data[i + 5];
    nearest = Math.max(nearest, z); farthest = Math.min(farthest, z);
  }
  assert.deepEqual([...kinds].sort(), [0, 1, 2, 3, 5]);
  assert.ok(nearest > 6 && farthest < -20);
  assert.match(h.host.dataset.universeLayers, /galaxies.*filaments.*nebulae.*worlds/);
  const again = harness();
  assert.deepEqual(Array.from(data), Array.from(again.calls.geometry));
});

test('dark foreground bodies use an opaque blend pass after the emitting field', () => {
  const h = harness();
  const [light, lens, foreground] = h.calls.batches;
  assert.ok(light.target);
  assert.equal(lens.target, null);
  assert.equal(lens.mode, 22);
  assert.equal(lens.count, 3);
  assert.equal(foreground.target, null);
  assert.equal(light.first, 0);
  assert.ok(light.count > 5000);
  assert.equal(foreground.first, light.count);
  assert.equal(foreground.count, 2);
  assert.equal(light.blend[1], 11); // ONE: additive light.
  assert.equal(foreground.blend[1], 12); // ONE_MINUS_SRC_ALPHA: opaque dark sides.
});

test('panoramic high-density displays stay inside the backing-pixel budget', () => {
  const h = harness({ width: 3840, height: 1000 });
  assert.ok(h.canvas.width * h.canvas.height <= 1605000);
  assert.ok(h.canvas.width < 3840 * 1.5);
  h.detach();
  assert.equal(h.frames.size, 0);
});

test('the fallback movie starts only on demand, pauses offscreen, and releases playback on detach', () => {
  const live = harness({});
  assert.equal(live.video.src, undefined);
  const reduced = harness({ unavailable: true, reducedMotion: true, width: 1200 });
  assert.equal(reduced.video.src, undefined);
  assert.equal(reduced.video.paused, true);
  reduced.detach();
  for (const [width, format] of [[1200, 'wide'], [390, 'compact']]) {
    const h = harness({ unavailable: true, reducedMotion: false, width });
    assert.equal(h.video.src, '/images/atlas-horizon-' + format + '.mp4');
    assert.equal(h.video.paused, false);
    h.visibility(false);
    assert.equal(h.video.paused, true);
    h.visibility(true);
    assert.equal(h.video.paused, false);
    h.detach();
    assert.equal(h.video.paused, true);
  }
});

test('the lens uses dedicated desktop and mobile art direction', () => {
  assert.deepEqual(harness({ width: 1200 }).calls.center, [.77, .58]);
  assert.deepEqual(harness({ width: 340 }).calls.center, [.78, .66]);
});

test('a one-shot seed applies to the very first draw and snapshots do not expose mutable state', () => {
  const seed = { initialElapsed: 17.25, initialPointer: [.08, -.03], center: [.5, .55], radiusScale: 1.5 };
  const h = harness({ seed });
  assert.equal(h.calls.draws, 3);
  assert.equal(h.calls.time, 17.25);
  assert.equal(h.styles.get('--spiral-delay'), '-17.25s');
  assert.deepEqual(h.calls.pointer, seed.initialPointer);
  assert.deepEqual(h.calls.center, seed.center);
  assert.equal(h.calls.radius, 1.5 * Math.min(600 * .168, 400 * .31));
  const snapshot = h.scene.getSnapshot();
  snapshot.center[0] = snapshot.pointer[1] = -1;
  seed.center[1] = seed.initialPointer[0] = -1;
  h.step(110);
  assert.deepEqual(h.scene.getSnapshot(), { elapsed: 17.25, pointer: [.08, -.03], center: [.5, .55], radiusScale: 1.5 });
  h.scene.destroy();
  assert.equal(h.styles.has('--spiral-delay'), false);
  const fresh = mountUniverseScene(h.host, h.env);
  assert.deepEqual(fresh.getSnapshot(), { elapsed: 0, pointer: [0, 0], center: [.77, .58], radiusScale: 1 });
  fresh.destroy();
});

test('an incoming scene tracks the displayed time and pointer even with a staggered frame cadence', () => {
  const outgoing = harness({ options: { initialElapsed: 6.5 } });
  outgoing.scene.setPointer(.09, -.04);
  outgoing.step(102);
  outgoing.step(143);
  let source = outgoing.scene;
  const incoming = harness({ options: { center: [.45, .51], radiusScale: 1.2, followSnapshot: () => source?.getSnapshot() } });
  const check = () => {
    assert.equal(incoming.calls.time, outgoing.calls.time);
    assert.equal(incoming.styles.get('--spiral-delay'), outgoing.styles.get('--spiral-delay'));
    assert.deepEqual(incoming.calls.pointer, outgoing.calls.pointer);
    assert.deepEqual(incoming.calls.center, [.45, .51]);
    assert.equal(incoming.scene.getSnapshot().radiusScale, 1.2);
  };
  check();
  incoming.scene.setPointer(-.1, .02);
  for (const now of [158, 175, 192, 208, 225, 242, 259]) {
    outgoing.step(now);
    incoming.step(now);
    check();
    assert.equal(outgoing.scene.getSnapshot().elapsed, outgoing.calls.time);
  }
  source = null;
  outgoing.scene.destroy();
  const last = incoming.scene.getSnapshot();
  incoming.step(299);
  assert.ok(Math.abs(incoming.calls.time - last.elapsed - .04) < 1e-8);
  assert.deepEqual(incoming.calls.pointer, last.pointer);
  incoming.scene.destroy();
  assert.equal(incoming.frames.size, 0);
});

test('a pose eases on the existing animation loop, then restores the responsive framing', () => {
  const h = harness();
  const geometry = h.calls.geometry;
  h.scene.setPose({ center: [.5, .5], radiusScale: 1.4 });
  assert.equal(h.frames.size, 1);
  h.step(100);
  assert.ok(h.calls.center[0] < .77 && h.calls.center[0] > .5);
  assert.ok(h.scene.getSnapshot().radiusScale > 1 && h.scene.getSnapshot().radiusScale < 1.4);
  for (let now = 140; now <= 380; now += 40) h.step(now);
  assert.deepEqual(h.calls.center, [.5, .5]);
  assert.equal(h.scene.getSnapshot().radiusScale, 1.4);
  assert.equal(h.calls.geometry, geometry);
  h.host.clientWidth = h.env.window.innerWidth = 390;
  h.scene.resize();
  assert.deepEqual(h.calls.center, [.5, .5]);
  h.scene.setPose({ center: null, radiusScale: 1, immediate: true });
  assert.deepEqual(h.calls.center, [.78, .66]);
  assert.equal(h.calls.radius, Math.min(390 * .21, 400 * .19));
  h.detach();
});

test('aligning a warm camera updates projection without reallocating the backing store each frame', () => {
  const h = harness({ width: 1200 });
  const before = h.canvas.height;
  h.host.dataset.universeAligning = 'true';
  h.host.clientHeight = 580;
  h.scene.resize();
  h.step(140);
  assert.equal(h.canvas.height, before);
  assert.equal(h.calls.radius, 580 * .31);
  delete h.host.dataset.universeAligning;
  h.scene.resize();
  assert.notEqual(h.canvas.height, before);
  h.detach();
});

test('pose updates respect motion pause, context loss, teardown and unavailable WebGL', () => {
  const h = harness({ reducedMotion: true });
  h.scene.setPose({ center: [.45, .52], radiusScale: .9 });
  assert.deepEqual(h.calls.center, [.45, .52]);
  assert.equal(h.frames.size, 0);
  h.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  const draws = h.calls.draws;
  h.scene.setPose({ center: [.6, .5], immediate: true });
  assert.equal(h.calls.draws, draws);
  h.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.deepEqual(h.calls.center, [.6, .5]);
  assert.equal(h.frames.size, 0);
  h.scene.destroy();
  h.scene.setPose({ center: [.3, .2], immediate: true });
  assert.equal(h.calls.draws, draws + 3);
  const fallback = harness({ unavailable: true });
  fallback.scene.setPose({ radiusScale: 1.2 });
  assert.equal(fallback.frames.size, 0);
  assert.equal(fallback.calls.draws, 0);
  assert.equal(fallback.video.paused, false);
  fallback.detach();
});

test('resizing across the breakpoint replaces the foreground bodies with the matching composition', () => {
  const h = harness({ width: 1200 });
  const desktop = h.calls.geometry;
  h.env.window.innerWidth = h.host.clientWidth = 390;
  h.observers.find(observer => observer.target === h.host).callback();
  assert.ok(h.calls.geometry.length < desktop.length);
  assert.deepEqual(h.calls.center, [.78, .66]);
  h.env.window.innerWidth = h.host.clientWidth = 1200;
  h.observers.find(observer => observer.target === h.host).callback();
  assert.deepEqual(h.calls.geometry, desktop);
});

test('Gargantua shader uses geodesic raymarching, one-way orbital flow, refined lensing and Whirlpool overlay', () => {
  const css = readFileSync(new URL('../nextjs-frontend/styles/atlas-scene.css', import.meta.url), 'utf8');
  assert.match(css, /atlas-spiral\.webp/);
  assert.match(css, /\.universe-scene::after/);
  assert.match(SHADER_SOURCES.lensFragment, /hitHorizon/);
  assert.match(SHADER_SOURCES.lensFragment, /photonCol/);
  assert.match(SHADER_SOURCES.lensFragment, /acesFilmic/);
  assert.match(SHADER_SOURCES.lensFragment, /pnoise/);
  assert.match(SHADER_SOURCES.lensFragment, /mirrorUv/);
  assert.ok(createParticles(false).data.length > createParticles(true).data.length);
  assert.equal(typeof mountUniverseScene, 'function');
});
test('fallback art and lens styles are wired in nextjs-frontend', () => {
  for (const format of ['wide', 'compact']) {
    const file = 'images/atlas-horizon-' + format + '.webp';
    const poster = readFileSync(new URL('../nextjs-frontend/public/' + file, import.meta.url));
    assert.equal(poster.toString('ascii', 8, 12), 'WEBP');
  }
  const layoutSrc = readFileSync(new URL('../nextjs-frontend/app/layout.tsx', import.meta.url), 'utf8');
  assert.equal(existsSync(new URL('../nextjs-frontend/styles/atlas-scene.css', import.meta.url)), true);
  assert.equal(existsSync(new URL('../nextjs-frontend/app/atlas-scene.css', import.meta.url)), false);
  assert.ok(layoutSrc.includes('../styles/atlas-scene.css'));
});

test('each particle galaxy has a visible orbit with a fixed centre', () => {
  for (const width of [1200, 340]) {
    const h = harness({ width });
    const orbits = new Map();
    for (let i = 0; i < h.calls.geometry.length; i += 15) {
      const row = h.calls.geometry.slice(i, i + 15);
      if (row[6]) orbits.set(Array.from(row.slice(3, 6)).join(','), row[6]);
    }
    assert.equal(orbits.size, 3);
    for (const speed of orbits.values()) {
      const orbitSeconds = Math.PI * 2 / Math.abs(speed);
      assert.ok(orbitSeconds >= 60 && orbitSeconds <= 140, 'one orbit takes about one to two minutes');
      assert.ok(Math.abs(speed * 3) > .13, 'several degrees of motion are visible within three seconds');
    }
    h.detach();
  }
});

test('sustained slow drawing reduces resolution before releasing the renderer to its poster', () => {
  const h = harness();
  const full = h.canvas.width;
  let now = 0;
  const slowUntil = quality => {
    for (let i = 0; i < 60 && h.host.dataset.universeQuality !== quality; i++) h.step(now += 130);
    assert.equal(h.host.dataset.universeQuality, quality);
  };
  slowUntil('0.75');
  assert.equal(h.canvas.width, Math.round(full * .75));
  slowUntil('0.5');
  assert.equal(h.canvas.width, Math.round(full * .5));
  slowUntil('poster');
  assert.equal(h.frames.size, 0);
  assert.equal(h.host.dataset.universeReady, undefined);
  assert.equal(h.calls.framebuffersReleased, 1);
  const draws = h.calls.draws;
  h.visibility(false);
  h.visibility(true);
  assert.equal(h.frames.size, 0);
  assert.equal(h.calls.draws, draws);
});

test('isolated stalls, initial warmup and offscreen gaps retain full scene quality', () => {
  const h = harness();
  let now = 0;
  for (let cycle = 0; cycle < 4; cycle++) {
    h.step(now += 400);
    for (let i = 0; i < 20; i++) h.step(now += 40);
    h.visibility(false);
    now += 6000;
    h.visibility(true);
  }
  assert.equal(h.host.dataset.universeQuality, '1');
  assert.equal(h.host.dataset.universeReady, 'true');
});

test('mountUniverseScene and initUniverseScenes are idempotent on the same host and remountable after destroy', () => {
  const h = harness();
  const drawsBefore = h.calls.draws;
  const handle = mountUniverseScene(h.host, h.env);
  assert.equal(h.calls.draws, drawsBefore);
  handle.destroy();
  const remounted = mountUniverseScene(h.host, h.env);
  assert.notEqual(remounted, handle);
  assert.equal(h.host.dataset.universeReady, 'true');
  remounted.destroy();
});
