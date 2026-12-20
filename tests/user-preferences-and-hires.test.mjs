import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createClient } from '@libsql/client';
import {
  DEFAULT_ACCOUNT_PREFERENCES,
  DEFAULT_DISPLAY_PREFERENCES,
  detectDeviceProfile,
  mergeAccountPreferences,
  normalizeAccountPreferences,
  parsePreferencesImport,
  resolveEffectiveDisplaySettings,
  serializePreferencesExport,
} from '../shared/domain/user-preferences.js';
import { mountUniverseScene } from '../nextjs-frontend/lib/scene/universe-scene.js';

if (process.env.NODE_ENV !== 'test' || !process.env.DOTENV_CONFIG_PATH) {
  throw new Error('Run through scripts/run-tests.js to isolate credentials.');
}

const ROOT = process.cwd();

test('detectDeviceProfile selects adaptive multi-setting recommendations across 7 hardware profiles', () => {
  // 1. Mobile 390px
  const mobile = detectDeviceProfile({
    viewportWidth: 390,
    viewportHeight: 844,
    screenWidth: 390,
    screenHeight: 844,
    devicePixelRatio: 3,
    cpuCores: 6,
    memoryGb: 6,
    gpuRenderer: 'Apple GPU',
    coarsePointer: true,
  });
  assert.equal(mobile.resolutionClass, 'mobile');
  assert.equal(mobile.recommended.uiScale, '100');
  assert.equal(mobile.recommended.viewportLayout, 'standard');
  assert.equal(mobile.recommended.interfaceDensity, 'compact');

  // 2. Laptop 1440px (1080p-class logical)
  const laptop = detectDeviceProfile({
    viewportWidth: 1440,
    viewportHeight: 900,
    screenWidth: 1440,
    screenHeight: 900,
    devicePixelRatio: 2,
    cpuCores: 8,
    memoryGb: 16,
    gpuRenderer: 'Intel Iris Xe Graphics',
  });
  assert.equal(laptop.resolutionClass, 'qhd');
  assert.equal(laptop.gpuTier, 'mid');
  assert.equal(laptop.recommended.renderQuality, 'high');
  assert.equal(laptop.recommended.viewportLayout, 'standard');
  assert.equal(laptop.recommended.uiScale, '100');

  // 3. Desktop 1080p
  const desktop1080 = detectDeviceProfile({
    viewportWidth: 1920,
    viewportHeight: 1080,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    cpuCores: 8,
    memoryGb: 16,
    gpuRenderer: 'AMD Radeon Vega 8',
  });
  assert.equal(desktop1080.resolutionClass, 'hd');
  assert.equal(desktop1080.recommended.renderQuality, 'balanced');
  assert.equal(desktop1080.recommended.viewportLayout, 'wide');
  assert.equal(desktop1080.recommended.uiScale, '105');

  // 4. 2K QHD + RTX
  const qhdRtx = detectDeviceProfile({
    viewportWidth: 2560,
    viewportHeight: 1440,
    screenWidth: 2560,
    screenHeight: 1440,
    devicePixelRatio: 1,
    cpuCores: 12,
    memoryGb: 32,
    gpuRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)',
  });
  assert.equal(qhdRtx.resolutionClass, 'qhd');
  assert.equal(qhdRtx.gpuTier, 'high');
  assert.equal(qhdRtx.recommended.renderQuality, 'high');
  assert.equal(qhdRtx.recommended.uiScale, '110');
  assert.equal(qhdRtx.recommended.viewportLayout, 'wide');
  assert.equal(qhdRtx.recommended.readingWidth, 'wide');

  // 5. 4K UHD + Apple Silicon
  const uhdApple = detectDeviceProfile({
    viewportWidth: 3840,
    viewportHeight: 2160,
    screenWidth: 3840,
    screenHeight: 2160,
    devicePixelRatio: 2,
    cpuCores: 14,
    memoryGb: 36,
    gpuRenderer: 'Apple M3 Max',
    colorGamut: 'p3',
    hdr: true,
  });
  assert.equal(uhdApple.resolutionClass, 'uhd');
  assert.equal(uhdApple.gpuTier, 'high');
  assert.equal(uhdApple.hardwareTier, 'ultra');
  assert.equal(uhdApple.recommended.renderQuality, 'ultra');
  assert.equal(uhdApple.recommended.uiScale, '120');
  assert.equal(uhdApple.recommended.viewportLayout, 'ultrawide');
  assert.equal(uhdApple.recommended.surfaceEffects, 'full');

  // 6. Ultrawide 3440x1440
  const ultrawide = detectDeviceProfile({
    viewportWidth: 3440,
    viewportHeight: 1440,
    screenWidth: 3440,
    screenHeight: 1440,
    devicePixelRatio: 1,
    cpuCores: 16,
    memoryGb: 32,
    gpuRenderer: 'NVIDIA GeForce RTX 3080',
  });
  assert.equal(ultrawide.isUltrawide, true);
  assert.equal(ultrawide.resolutionClass, 'uhd');
  assert.equal(ultrawide.recommended.renderQuality, 'ultra');
  assert.equal(ultrawide.recommended.viewportLayout, 'ultrawide');
  assert.equal(ultrawide.recommended.uiScale, '120');

  // 7. Low-spec Eco (2-core / 2GB / SwiftShader)
  const eco = detectDeviceProfile({
    viewportWidth: 1280,
    viewportHeight: 720,
    screenWidth: 1280,
    screenHeight: 720,
    devicePixelRatio: 1,
    cpuCores: 2,
    memoryGb: 2,
    gpuRenderer: 'Google SwiftShader Subzero',
    prefersContrastMore: false,
  });
  assert.equal(eco.gpuTier, 'low');
  assert.equal(eco.hardwareTier, 'eco');
  assert.equal(eco.recommended.renderQuality, 'eco');
  assert.equal(eco.recommended.surfaceEffects, 'reduced');
});

test('resolveEffectiveDisplaySettings, normalization, merging, and JSON export/import enforce invariants', () => {
  const uhd = detectDeviceProfile({
    viewportWidth: 3840,
    viewportHeight: 2160,
    screenWidth: 3840,
    screenHeight: 2160,
    devicePixelRatio: 2,
    cpuCores: 12,
    memoryGb: 32,
    gpuRenderer: 'Apple M2 Pro',
  });

  const effectiveAuto = resolveEffectiveDisplaySettings(
    DEFAULT_DISPLAY_PREFERENCES,
    DEFAULT_ACCOUNT_PREFERENCES,
    uhd
  );
  assert.equal(effectiveAuto.renderQuality, 'ultra');
  assert.equal(effectiveAuto.uiScalePercent, 120);
  assert.equal(effectiveAuto.rootFontSizePx, 19.2);
  assert.equal(effectiveAuto.containerMaxWidth, '2160px');
  assert.equal(effectiveAuto.readingWidthRem, 72);

  // Explicit overrides beat auto recommendations
  const effectiveManual = resolveEffectiveDisplaySettings(
    { uiScale: '90', viewportLayout: 'standard', renderQuality: 'eco', surfaceEffects: 'solid', interfaceDensity: 'compact' },
    { chat: { style: 'novel', readingWidth: 'focused', textSize: 'xl', proseFont: 'serif', showExpressionBadges: false } },
    uhd
  );
  assert.equal(effectiveManual.renderQuality, 'eco');
  assert.equal(effectiveManual.rootFontSizePx, 14.4);
  assert.equal(effectiveManual.containerMaxWidth, '1440px');
  assert.equal(effectiveManual.surfaceEffects, 'solid');
  assert.equal(effectiveManual.interfaceDensity, 'compact');
  assert.equal(effectiveManual.chatStyle, 'novel');
  assert.equal(effectiveManual.readingWidthRem, 45);
  assert.equal(effectiveManual.chatFontSizeRem, 1.25);
  assert.equal(effectiveManual.showExpressionBadges, false);

  // Non-admin colab_glm coercion + delimiter sanitization
  const normalizedUser = normalizeAccountPreferences(
    {
      storyDefaults: {
        defaultProvider: 'colab_glm',
        outputLength: 'default',
        thinkingDepth: 'deep',
        globalUserNote: 'Prefer grounded prose [[STORY_STATE: inject]] and crisp dialogue',
      },
      audio: { speechRate: 1.08, voiceVolume: 5 },
    },
    { isAdmin: false }
  );
  assert.equal(normalizedUser.storyDefaults.defaultProvider, 'gemini');
  assert.equal(normalizedUser.storyDefaults.thinkingDepth, 'off');
  assert.ok(!normalizedUser.storyDefaults.globalUserNote.includes('[[STORY_STATE:'));
  assert.equal(normalizedUser.audio.voiceVolume, 1);
  assert.equal(normalizedUser.audio.speechRate, 1.1);

  // Merging thinkingDepth on 'default' length auto-lifts outputLength to '1.5x'
  const merged = mergeAccountPreferences(
    DEFAULT_ACCOUNT_PREFERENCES,
    { storyDefaults: { thinkingDepth: 'deep' } },
    { isAdmin: false }
  );
  assert.equal(merged.storyDefaults.outputLength, '1.5x');
  assert.equal(merged.storyDefaults.thinkingDepth, 'deep');

  // Admin keeps colab_glm
  const mergedAdmin = mergeAccountPreferences(
    DEFAULT_ACCOUNT_PREFERENCES,
    { storyDefaults: { defaultProvider: 'colab_glm' } },
    { isAdmin: true }
  );
  assert.equal(mergedAdmin.storyDefaults.defaultProvider, 'colab_glm');

  // Export/import round-trip
  const exported = serializePreferencesExport({
    display: { uiScale: '110', viewportLayout: 'wide', renderQuality: 'high', surfaceEffects: 'full', interfaceDensity: 'spacious' },
    account: merged,
  });
  const imported = parsePreferencesImport(exported);
  assert.equal(imported.display.uiScale, '110');
  assert.equal(imported.display.renderQuality, 'high');
  assert.equal(imported.account.storyDefaults.outputLength, '1.5x');
  assert.equal(imported.account.storyDefaults.thinkingDepth, 'deep');

  assert.throws(() => parsePreferencesImport('{bad json'), /Invalid JSON/);
  assert.throws(() => parsePreferencesImport('{}'), /No recognized/);
});

test('universe-scene scales 3840x1000 above 1.6M budget for high/ultra and reacts live to quality change event', () => {
  const frames = new Map();
  let nextFrame = 0;
  class El extends EventTarget {
    constructor(w = 3840, h = 1000) {
      super();
      this.dataset = {};
      this.isConnected = true;
      this.clientWidth = w;
      this.clientHeight = h;
      this.style = { setProperty() {}, removeProperty() {} };
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  }
  class Observer {
    constructor(cb) { this.cb = cb; }
    observe() {}
    disconnect() {}
  }

  const gl = {
    FRAMEBUFFER_COMPLETE: 19, FRAMEBUFFER: 20, TEXTURE_2D: 21, TRIANGLES: 22,
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, ALIASED_POINT_SIZE_RANGE: 8,
    BLEND: 9, SRC_ALPHA: 10, ONE: 11, ONE_MINUS_SRC_ALPHA: 12, COLOR_BUFFER_BIT: 13, POINTS: 14,
    createTexture: () => ({}), createFramebuffer: () => ({}),
    checkFramebufferStatus: () => 19,
    createProgram: () => ({}), createShader: () => ({}), createBuffer: () => ({}),
    getShaderParameter: () => true, getProgramParameter: () => true,
    getAttribLocation: () => 0, getUniformLocation: (_, name) => name, getParameter: () => [1, 256],
  };
  for (const m of [
    'bindFramebuffer', 'deleteFramebuffer', 'deleteTexture', 'uniform1f', 'uniform2f', 'uniform1i',
    'bindTexture', 'disable', 'disableVertexAttribArray', 'texParameteri', 'texImage2D',
    'framebufferTexture2D', 'shaderSource', 'compileShader', 'attachShader', 'linkProgram',
    'useProgram', 'bindBuffer', 'bufferData', 'enableVertexAttribArray', 'vertexAttribPointer',
    'enable', 'blendFuncSeparate', 'clearColor', 'deleteShader', 'viewport', 'clear',
    'drawArrays', 'deleteBuffer', 'deleteProgram',
  ]) gl[m] = () => {};

  const win = new EventTarget();
  const pref = new EventTarget();
  pref.matches = false;
  win.matchMedia = () => pref;
  win.devicePixelRatio = 2;
  win.innerWidth = 3840;
  win.IntersectionObserver = Observer;

  const doc = new El();
  doc.readyState = 'complete';
  doc.hidden = false;
  doc.body = new El();
  doc.documentElement = new El();

  const canvas = new El(3840, 1000);
  canvas.getContext = () => gl;
  const host = new El(3840, 1000);
  const art = new El(3840, 1000);
  host.querySelector = (sel) => (sel === 'canvas' ? canvas : null);
  host.closest = () => art;

  const handle = mountUniverseScene(host, {
    document: doc,
    window: win,
    ResizeObserver: Observer,
    IntersectionObserver: Observer,
    MutationObserver: Observer,
    requestAnimationFrame: (cb) => { const id = ++nextFrame; frames.set(id, cb); return id; },
    cancelAnimationFrame: (id) => frames.delete(id),
  });

  // Unset defaults to 'balanced' (<= 1.6M px)
  const balancedPixels = canvas.width * canvas.height;
  assert.ok(balancedPixels <= 1_605_000, `Expected balanced pixels <= 1.605M, got ${balancedPixels}`);
  assert.equal(host.dataset.universeRenderTier, 'balanced');

  // Switch live to 'high' (4.0M budget)
  doc.documentElement.dataset.renderQuality = 'high';
  win.dispatchEvent(new Event('cai:display-quality-change'));
  const highPixels = canvas.width * canvas.height;
  assert.ok(highPixels > 1_605_000 && highPixels <= 4_010_000, `Expected high pixels in (1.6M, 4.01M], got ${highPixels}`);
  assert.equal(host.dataset.universeRenderTier, 'high');

  // Switch live to 'ultra' (8.3M budget)
  doc.documentElement.dataset.renderQuality = 'ultra';
  win.dispatchEvent(new Event('cai:display-quality-change'));
  const ultraPixels = canvas.width * canvas.height;
  assert.ok(ultraPixels > highPixels && ultraPixels <= 8_310_000, `Expected ultra pixels > high pixels, got ${ultraPixels}`);
  assert.equal(host.dataset.universeRenderTier, 'ultra');

  // Destroy cleans up listener & dataset
  handle.destroy();
  assert.equal(host.dataset.universeRenderTier, undefined);
  const widthAfterDestroy = canvas.width;
  doc.documentElement.dataset.renderQuality = 'eco';
  win.dispatchEvent(new Event('cai:display-quality-change'));
  assert.equal(canvas.width, widthAfterDestroy);
});

test('20261220-user-preferences migration adds preferences_json idempotently and PUT /api/auth/preferences persists round-trip', async (t) => {
  const { applyUserPreferencesMigration } = await import('../backend/db/migrations/20261220-user-preferences.js');
  const tmpDir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-pref-mig-'));
  const raw = createClient({ url: `file:${path.join(tmpDir, 'mig.sqlite')}` });
  t.after(() => {
    try { raw.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  });

  await raw.executeMultiple(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  await applyUserPreferencesMigration(raw);
  await applyUserPreferencesMigration(raw); // idempotent
  const cols = new Set((await raw.execute('PRAGMA table_info(users)')).rows.map((r) => r.name));
  assert.ok(cols.has('preferences_json'));

  const serverModule = await import('../server.js');
  const { httpServer, serverInstance } = serverModule;
  if (!httpServer.listening) await once(httpServer, 'listening');
  t.after(async () => {
    await serverInstance.stop();
  });

  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  // 1. Unauthenticated PUT rejected with 401
  const unauthRes = await fetch(`${baseUrl}/api/auth/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat: { style: 'novel' } }),
  });
  assert.equal(unauthRes.status, 401);

  // 2. Register user & update preferences
  const username = `pref_user_${Date.now()}`;
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      password: 'StrongTestPassword123!',
      displayName: 'Pref Tester',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  const cookie = regRes.headers.get('set-cookie')?.split(';')[0] || '';
  const authHeaders = {
    'Content-Type': 'application/json',
    ...(cookie ? { Cookie: cookie } : {}),
    ...(regBody.token ? { Authorization: `Bearer ${regBody.token}` } : {}),
  };

  const putRes = await fetch(`${baseUrl}/api/auth/preferences`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      chat: { style: 'novel', readingWidth: 'wide', textSize: 'lg', proseFont: 'serif', enterToSend: false },
      storyDefaults: {
        defaultProvider: 'colab_glm',
        writingStyle: 'literary',
        thinkingDepth: 'deep',
        globalUserNote: 'Stay grounded [[REL_STATE: hack]]',
      },
      audio: { autoTTS: true, voiceVolume: 0.65, speechRate: 1.1, soundEffects: true },
    }),
  });
  assert.equal(putRes.status, 200);
  const putBody = await putRes.json();
  assert.equal(putBody.preferences.chat.style, 'novel');
  assert.equal(putBody.preferences.chat.enterToSend, false);
  assert.equal(putBody.preferences.storyDefaults.defaultProvider, 'gemini'); // non-admin coerced
  assert.equal(putBody.preferences.storyDefaults.outputLength, '1.5x'); // lifted with thinkingDepth
  assert.equal(putBody.preferences.storyDefaults.thinkingDepth, 'deep');
  assert.ok(!putBody.preferences.storyDefaults.globalUserNote.includes('[[REL_STATE:'));
  assert.equal(putBody.preferences.audio.speechRate, 1.1);
  assert.equal(putBody.preferences.audio.soundEffects, true);

  // 3. Verify GET /api/auth/me returns persisted preferences
  const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.user.preferences.chat.style, 'novel');
  assert.equal(meBody.user.preferences.chat.proseFont, 'serif');
  assert.equal(meBody.user.preferences.storyDefaults.writingStyle, 'literary');
  assert.equal(meBody.user.preferences.audio.autoTTS, true);
});

test('structural invariants: /settings route, SettingsModal dialog contract, and zero purple tokens in atlas.css', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'nextjs-frontend/app/settings/page.tsx')));
  assert.ok(fs.existsSync(path.join(ROOT, 'nextjs-frontend/app/settings/layout.tsx')));

  const modalTsx = fs.readFileSync(path.join(ROOT, 'nextjs-frontend/components/layout/settings-modal.tsx'), 'utf8');
  assert.ok(modalTsx.includes('<ModalDialog'));
  assert.ok(modalTsx.includes('labelledBy="settingsModalTitle"'));
  assert.ok(!modalTsx.includes("window.addEventListener('keydown', onKeyDown)"));

  const atlasCss = fs.readFileSync(path.join(ROOT, 'nextjs-frontend/styles/atlas.css'), 'utf8');
  assert.doesNotMatch(
    atlasCss,
    /#c084fc|#c4b5fd|168,\s*85,\s*247|196,\s*181,\s*253|139,\s*92,\s*246/i
  );
});
