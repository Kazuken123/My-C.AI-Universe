import { OPENROUTER_CHAT_MODEL } from './provider-policy.js';
import {
  MAX_STORY_USER_NOTE_CHARS,
  normalizeStoryWritingStyle,
  normalizeStoryOutputLength,
  normalizeStoryThinkingDepth,
  resolveEffectiveStoryThinkingDepth,
  sanitizeStoryUserNote,
} from './story-style.js';

export const PREFERENCES_SCHEMA_VERSION = 1;
export const DISPLAY_PREFERENCES_STORAGE_KEY = 'cai_display_preferences_v1';
export const ACCOUNT_PREFERENCES_STORAGE_KEY = 'cai_account_preferences_v1';

/**
 * Scope account preferences storage per authenticated user or isolated guest slot.
 * Never returns the legacy unscoped ACCOUNT_PREFERENCES_STORAGE_KEY.
 * @param {string | null | undefined} userId
 */
export function getAccountPreferencesStorageKey(userId = null) {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  return cleanId
    ? `${ACCOUNT_PREFERENCES_STORAGE_KEY}:user:${encodeURIComponent(cleanId)}`
    : `${ACCOUNT_PREFERENCES_STORAGE_KEY}:guest`;
}

export const RENDER_QUALITY_SPECS = Object.freeze({
  eco: Object.freeze({
    id: 'eco',
    label: 'Eco (Power Saver)',
    summary: '900K px WebGL · 1.0× DPR · 24 fps',
    maxDprDesktop: 1.0,
    maxDprCompact: 1.0,
    pixelBudget: 900_000,
    targetFps: 24,
    ambientMaxDpr: 1.0,
    ambientStarFactor: 0.6,
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced (1080p)',
    summary: '1.6M px WebGL · 1.5× DPR · 30 fps',
    maxDprDesktop: 1.5,
    maxDprCompact: 1.25,
    pixelBudget: 1_600_000,
    targetFps: 30,
    ambientMaxDpr: 1.5,
    ambientStarFactor: 1.0,
  }),
  high: Object.freeze({
    id: 'high',
    label: 'High (2K / QHD)',
    summary: '4.0M px WebGL · 2.0× DPR · 45 fps',
    maxDprDesktop: 2.0,
    maxDprCompact: 1.5,
    pixelBudget: 4_000_000,
    targetFps: 45,
    ambientMaxDpr: 2.0,
    ambientStarFactor: 1.35,
  }),
  ultra: Object.freeze({
    id: 'ultra',
    label: 'Ultra (4K Native)',
    summary: '8.3M px WebGL · 2.5× DPR · 60 fps',
    maxDprDesktop: 2.5,
    maxDprCompact: 1.75,
    pixelBudget: 8_300_000,
    targetFps: 60,
    ambientMaxDpr: 3.0,
    ambientStarFactor: 1.75,
  }),
});

export const RENDER_QUALITY_TIERS = Object.freeze(['eco', 'balanced', 'high', 'ultra']);

export const RENDER_QUALITY_OPTIONS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', description: 'Matches your display & GPU' }),
  Object.freeze({ id: 'eco', label: 'Eco', description: '900K px · 24 fps' }),
  Object.freeze({ id: 'balanced', label: 'Balanced', description: '1.6M px · 30 fps' }),
  Object.freeze({ id: 'high', label: 'High (2K)', description: '4.0M px · 45 fps' }),
  Object.freeze({ id: 'ultra', label: 'Ultra (4K)', description: '8.3M px · 60 fps' }),
]);

export const UI_SCALE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', description: 'Adapts to viewport' }),
  Object.freeze({ id: '90', label: '90%', description: 'More on screen' }),
  Object.freeze({ id: '100', label: '100%', description: 'Standard 16px' }),
  Object.freeze({ id: '110', label: '110%', description: 'Comfortable HiDPI' }),
  Object.freeze({ id: '120', label: '120%', description: '4K crisp scale' }),
  Object.freeze({ id: '130', label: '130%', description: 'Large accessibility' }),
]);

export const VIEWPORT_LAYOUT_OPTIONS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', maxWidth: null, sidebarWidth: 256, cardMinWidth: 320, description: 'Adapts to monitor' }),
  Object.freeze({ id: 'standard', label: 'Standard', maxWidth: '1440px', sidebarWidth: 256, cardMinWidth: 320, description: '1440px frame' }),
  Object.freeze({ id: 'wide', label: 'Wide', maxWidth: '1760px', sidebarWidth: 268, cardMinWidth: 340, description: '1760px canvas' }),
  Object.freeze({ id: 'ultrawide', label: 'Ultrawide', maxWidth: '2160px', sidebarWidth: 280, cardMinWidth: 360, description: '2160px expanse' }),
  Object.freeze({ id: 'full', label: 'Full Bleed', maxWidth: '100%', sidebarWidth: 284, cardMinWidth: 360, description: 'Edge to edge' }),
]);

export const SURFACE_EFFECT_OPTIONS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', description: 'Adapts to GPU' }),
  Object.freeze({ id: 'full', label: 'Full Glass', description: 'Layered blur & sheen' }),
  Object.freeze({ id: 'reduced', label: 'Reduced Blur', description: 'Lighter GPU load' }),
  Object.freeze({ id: 'solid', label: 'Solid', description: 'Crisp opaque panels' }),
]);

export const INTERFACE_DENSITY_OPTIONS = Object.freeze([
  Object.freeze({ id: 'compact', label: 'Compact', description: 'Tighter rhythm' }),
  Object.freeze({ id: 'comfortable', label: 'Comfortable', description: 'Balanced default' }),
  Object.freeze({ id: 'spacious', label: 'Spacious', description: 'Open breathing room' }),
]);

export const CHAT_STYLE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'modern', label: 'Modern', description: 'Soft bordered dialogue turns' }),
  Object.freeze({ id: 'classic', label: 'Classic', description: 'Compact c.ai bubble chat' }),
  Object.freeze({ id: 'novel', label: 'Novel', description: 'Editorial ooc.ai prose flow' }),
]);

export const READING_WIDTH_OPTIONS = Object.freeze([
  Object.freeze({ id: 'auto', label: 'Auto', rem: null, description: 'Fits monitor width' }),
  Object.freeze({ id: 'focused', label: 'Focused', rem: 45, description: '720px column' }),
  Object.freeze({ id: 'balanced', label: 'Balanced', rem: 58, description: '928px column' }),
  Object.freeze({ id: 'wide', label: 'Wide', rem: 72, description: '1152px column' }),
  Object.freeze({ id: 'full', label: 'Full', rem: 96, description: '1536px max' }),
]);

export const TEXT_SIZE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'sm', label: 'Small', rem: 0.9, lineHeight: 1.65 }),
  Object.freeze({ id: 'md', label: 'Medium', rem: 1.0, lineHeight: 1.75 }),
  Object.freeze({ id: 'lg', label: 'Large', rem: 1.125, lineHeight: 1.82 }),
  Object.freeze({ id: 'xl', label: 'XL', rem: 1.25, lineHeight: 1.88 }),
]);

export const PROSE_FONT_OPTIONS = Object.freeze([
  Object.freeze({ id: 'sans', label: 'Sans', stack: 'var(--font-sans)', description: 'Manrope clean UI' }),
  Object.freeze({ id: 'serif', label: 'Editorial Serif', stack: 'var(--font-serif)', description: 'Newsreader book prose' }),
]);

export const SPEECH_RATE_OPTIONS = Object.freeze([0.8, 0.9, 1.0, 1.1, 1.25]);
export const DIRECTOR_EFFORT_VALUES = Object.freeze(['off', 'low', 'medium', 'high']);
export const DEFAULT_PROVIDER_VALUES = Object.freeze(['gemini', 'modal_gemma', 'colab_glm', 'ollama', OPENROUTER_CHAT_MODEL]);

const ALLOWED_UI_SCALE_PREFS = new Set(['auto', '90', '100', '110', '120', '130']);
const ALLOWED_VIEWPORT_LAYOUT_PREFS = new Set(['auto', 'standard', 'wide', 'ultrawide', 'full']);
const ALLOWED_RENDER_QUALITY_PREFS = new Set(['auto', 'eco', 'balanced', 'high', 'ultra']);
const ALLOWED_SURFACE_EFFECT_PREFS = new Set(['auto', 'full', 'reduced', 'solid']);
const ALLOWED_DENSITY_PREFS = new Set(['compact', 'comfortable', 'spacious']);
const ALLOWED_CHAT_STYLES = new Set(['modern', 'classic', 'novel']);
const ALLOWED_READING_WIDTH_PREFS = new Set(['auto', 'focused', 'balanced', 'wide', 'full']);
const ALLOWED_TEXT_SIZES = new Set(['sm', 'md', 'lg', 'xl']);
const ALLOWED_PROSE_FONTS = new Set(['sans', 'serif']);
const ALLOWED_DIRECTOR_EFFORTS = new Set(DIRECTOR_EFFORT_VALUES);
const ALLOWED_PROVIDERS = new Set(DEFAULT_PROVIDER_VALUES);

const VIEWPORT_LAYOUT_BY_ID = Object.freeze(
  Object.fromEntries(VIEWPORT_LAYOUT_OPTIONS.map((item) => [item.id, item]))
);
const READING_WIDTH_BY_ID = Object.freeze(
  Object.fromEntries(READING_WIDTH_OPTIONS.map((item) => [item.id, item]))
);
const TEXT_SIZE_BY_ID = Object.freeze(
  Object.fromEntries(TEXT_SIZE_OPTIONS.map((item) => [item.id, item]))
);
const PROSE_FONT_BY_ID = Object.freeze(
  Object.fromEntries(PROSE_FONT_OPTIONS.map((item) => [item.id, item]))
);

export const DEFAULT_DISPLAY_PREFERENCES = Object.freeze({
  uiScale: 'auto',
  viewportLayout: 'auto',
  renderQuality: 'auto',
  surfaceEffects: 'auto',
  interfaceDensity: 'comfortable',
});

export const DEFAULT_ACCOUNT_PREFERENCES = Object.freeze({
  chat: Object.freeze({
    style: 'modern',
    readingWidth: 'auto',
    textSize: 'md',
    proseFont: 'sans',
    enterToSend: true,
    autoScroll: true,
    showSuggestedActions: true,
    showExpressionBadges: true,
  }),
  storyDefaults: Object.freeze({
    defaultProvider: 'gemini',
    writingStyle: 'default',
    outputLength: 'default',
    thinkingDepth: 'off',
    directorEffort: 'medium',
    globalUserNote: '',
  }),
  audio: Object.freeze({
    autoTTS: false,
    voiceVolume: 0.85,
    speechRate: 1.0,
    soundEffects: false,
  }),
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampFinite(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function snapSpeechRate(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  let best = SPEECH_RATE_OPTIONS[0];
  let bestDist = Math.abs(num - best);
  for (let i = 1; i < SPEECH_RATE_OPTIONS.length; i += 1) {
    const candidate = SPEECH_RATE_OPTIONS[i];
    const dist = Math.abs(num - candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Classify a WebGL renderer string into a coarse GPU performance tier.
 * @param {string} [renderer]
 * @returns {'high' | 'mid' | 'low' | 'unknown'}
 */
export function classifyGpuRenderer(renderer = '') {
  const text = String(renderer || '').trim().toLowerCase();
  if (!text) return 'unknown';

  // Software rasterizers & very low-end legacy mobile GPUs first
  if (
    /swiftshader|llvmpipe|software|microsoft basic render|subzero|mali-4|mali-t6|adreno\s*3|powervr\s*sgx/.test(
      text
    )
  ) {
    return 'low';
  }

  // Discrete / modern high-bandwidth GPUs & Apple Silicon
  if (
    /\brtx\b|\bgtx\b|quadro|radeon\s*rx|radeon\s*pro|apple\s*m[1-9]|apple\s*gpu|intel\s*\(?r?\)?\s*arc|arc\s*[ab]\d|vega\s*64|radeon\s*vii/.test(
      text
    )
  ) {
    return 'high';
  }

  // Modern integrated & upper mobile GPUs
  if (
    /iris|uhd\s*graphics|radeon\s*vega|radeon\s*\d{3}m|amd\s*radeon\(tm\)\s*graphics|adreno\s*[678]|mali-g7|mali-g6|immortalis/.test(
      text
    )
  ) {
    return 'mid';
  }

  return 'unknown';
}

/**
 * Return the concrete rendering budget for a resolved quality tier.
 * @param {string} [tier]
 */
export function getRenderQualitySpec(tier = 'balanced') {
  return RENDER_QUALITY_SPECS[tier] || RENDER_QUALITY_SPECS.balanced;
}

/**
 * Derive a deterministic hardware/display profile & multi-setting recommendations
 * from a plain snapshot of user display and device specs.
 * @param {Partial<import('./user-preferences.d.ts').DeviceSpecsSnapshot>} [rawSpecs]
 */
export function detectDeviceProfile(rawSpecs = {}) {
  const specs = isPlainObject(rawSpecs) ? rawSpecs : {};
  const viewportWidth = Math.max(320, Math.round(clampFinite(specs.viewportWidth, 320, 10240, 1440)));
  const viewportHeight = Math.max(320, Math.round(clampFinite(specs.viewportHeight, 320, 6480, 900)));
  const screenWidth = Math.max(320, Math.round(clampFinite(specs.screenWidth, 320, 10240, viewportWidth)));
  const screenHeight = Math.max(320, Math.round(clampFinite(specs.screenHeight, 320, 6480, viewportHeight)));
  const devicePixelRatio = Math.round(clampFinite(specs.devicePixelRatio, 0.5, 5, 1) * 100) / 100;
  const cpuCores = specs.cpuCores === null || specs.cpuCores === undefined
    ? null
    : Math.max(1, Math.round(clampFinite(specs.cpuCores, 1, 256, 4)));
  const memoryGb = specs.memoryGb === null || specs.memoryGb === undefined
    ? null
    : Math.round(clampFinite(specs.memoryGb, 0.5, 512, 4) * 10) / 10;
  const gpuRenderer = typeof specs.gpuRenderer === 'string' ? specs.gpuRenderer.trim() : '';
  const colorGamut =
    specs.colorGamut === 'rec2020' || specs.colorGamut === 'p3' ? specs.colorGamut : 'srgb';
  const hdr = Boolean(specs.hdr);
  const prefersReducedMotion = Boolean(specs.prefersReducedMotion);
  const prefersContrastMore = Boolean(specs.prefersContrastMore);
  const saveData = Boolean(specs.saveData);
  const coarsePointer = Boolean(specs.coarsePointer);

  const physicalWidth = Math.round(screenWidth * devicePixelRatio);
  const physicalHeight = Math.round(screenHeight * devicePixelRatio);
  const aspectRatio = Math.round((viewportWidth / viewportHeight) * 100) / 100;
  const isUltrawide = viewportWidth >= 2000 && aspectRatio >= 2.0;

  let resolutionClass;
  if (viewportWidth < 768) {
    resolutionClass = 'mobile';
  } else if (viewportWidth < 1280) {
    resolutionClass = 'compact';
  } else if (physicalWidth >= 3400 || viewportWidth >= 3000) {
    resolutionClass = 'uhd';
  } else if (physicalWidth >= 2400 || viewportWidth >= 2200) {
    resolutionClass = 'qhd';
  } else {
    resolutionClass = 'hd';
  }

  const gpuTier = classifyGpuRenderer(gpuRenderer);
  const maxDim = Math.max(physicalWidth, physicalHeight);

  const isLowHardware =
    saveData ||
    gpuTier === 'low' ||
    (cpuCores !== null && cpuCores <= 2) ||
    (memoryGb !== null && memoryGb <= 2);

  let hardwareTier;
  if (isLowHardware || prefersReducedMotion && gpuTier !== 'high' && (memoryGb !== null && memoryGb <= 4)) {
    hardwareTier = 'eco';
  } else if (
    gpuTier === 'high' &&
    maxDim >= 3000 &&
    (cpuCores === null || cpuCores >= 8) &&
    (memoryGb === null || memoryGb >= 8) &&
    !saveData
  ) {
    hardwareTier = 'ultra';
  } else if (
    (gpuTier === 'high' && maxDim >= 2200) ||
    (maxDim >= 2560 && (cpuCores === null || cpuCores >= 6) && (memoryGb === null || memoryGb >= 8) && gpuTier !== 'low') ||
    (gpuTier === 'high' && (memoryGb === null || memoryGb >= 8) && (cpuCores === null || cpuCores >= 6))
  ) {
    hardwareTier = 'high';
  } else if (coarsePointer && viewportWidth < 768 && gpuTier !== 'high') {
    hardwareTier = devicePixelRatio >= 2 && (cpuCores === null || cpuCores >= 6) ? 'balanced' : 'eco';
  } else {
    hardwareTier = 'balanced';
  }

  const recommendedScale =
    viewportWidth >= 3200 ? '120' : viewportWidth >= 2300 ? '110' : viewportWidth >= 1800 ? '105' : '100';

  const recommendedViewportLayout =
    viewportWidth >= 2800 || isUltrawide ? 'ultrawide' : viewportWidth >= 1800 ? 'wide' : 'standard';

  const recommendedSurfaceEffects =
    prefersContrastMore ? 'solid' : hardwareTier === 'eco' ? 'reduced' : 'full';

  const recommendedReadingWidth =
    viewportWidth >= 2300 ? 'wide' : viewportWidth >= 1600 ? 'balanced' : 'focused';

  const recommendedDensity = viewportWidth < 1280 ? 'compact' : 'comfortable';

  let resolutionLabel = '1080p / HD';
  if (resolutionClass === 'uhd') resolutionLabel = isUltrawide ? 'Ultrawide 4K / 5K' : '4K UHD / Retina';
  else if (resolutionClass === 'qhd') resolutionLabel = isUltrawide ? 'Ultrawide QHD' : '2K / QHD';
  else if (resolutionClass === 'compact') resolutionLabel = 'Compact / Laptop';
  else if (resolutionClass === 'mobile') resolutionLabel = 'Mobile';

  const summaryParts = [
    `${physicalWidth}×${physicalHeight} px native`,
    `${devicePixelRatio}× DPR`,
    `${RENDER_QUALITY_SPECS[hardwareTier].label} render`,
    `${recommendedScale}% scale`,
    `${recommendedViewportLayout} layout`,
  ];

  return {
    specs: {
      viewportWidth,
      viewportHeight,
      screenWidth,
      screenHeight,
      devicePixelRatio,
      cpuCores,
      memoryGb,
      gpuRenderer,
      colorGamut,
      hdr,
      prefersReducedMotion,
      prefersContrastMore,
      saveData,
      coarsePointer,
    },
    physicalWidth,
    physicalHeight,
    aspectRatio,
    isUltrawide,
    resolutionClass,
    resolutionLabel,
    gpuTier,
    hardwareTier,
    recommended: {
      uiScale: recommendedScale,
      viewportLayout: recommendedViewportLayout,
      renderQuality: hardwareTier,
      surfaceEffects: recommendedSurfaceEffects,
      readingWidth: recommendedReadingWidth,
      interfaceDensity: recommendedDensity,
    },
    summary: summaryParts.join(' · '),
  };
}

/**
 * Strictly normalize device-local display preferences.
 * @param {unknown} raw
 */
export function normalizeDisplayPreferences(raw = {}) {
  const src = isPlainObject(raw) ? raw : {};
  const uiScale = ALLOWED_UI_SCALE_PREFS.has(String(src.uiScale)) ? String(src.uiScale) : 'auto';
  const viewportLayout = ALLOWED_VIEWPORT_LAYOUT_PREFS.has(String(src.viewportLayout))
    ? String(src.viewportLayout)
    : 'auto';
  const renderQuality = ALLOWED_RENDER_QUALITY_PREFS.has(String(src.renderQuality))
    ? String(src.renderQuality)
    : 'auto';
  const surfaceEffects = ALLOWED_SURFACE_EFFECT_PREFS.has(String(src.surfaceEffects))
    ? String(src.surfaceEffects)
    : 'auto';
  const interfaceDensity = ALLOWED_DENSITY_PREFS.has(String(src.interfaceDensity))
    ? String(src.interfaceDensity)
    : 'comfortable';

  return {
    uiScale,
    viewportLayout,
    renderQuality,
    surfaceEffects,
    interfaceDensity,
  };
}

/**
 * Strictly normalize account-synced roleplay, story, chat, and audio preferences.
 * @param {unknown} raw
 * @param {{ isAdmin?: boolean }} [options]
 */
export function normalizeAccountPreferences(raw = {}, { isAdmin = false } = {}) {
  const src = isPlainObject(raw) ? raw : {};
  const rawChat = isPlainObject(src.chat) ? src.chat : {};
  const rawStory = isPlainObject(src.storyDefaults) ? src.storyDefaults : {};
  const rawAudio = isPlainObject(src.audio) ? src.audio : {};

  const chatStyle = ALLOWED_CHAT_STYLES.has(String(rawChat.style)) ? String(rawChat.style) : 'modern';
  const readingWidth = ALLOWED_READING_WIDTH_PREFS.has(String(rawChat.readingWidth))
    ? String(rawChat.readingWidth)
    : 'auto';
  const textSize = ALLOWED_TEXT_SIZES.has(String(rawChat.textSize)) ? String(rawChat.textSize) : 'md';
  const proseFont = ALLOWED_PROSE_FONTS.has(String(rawChat.proseFont)) ? String(rawChat.proseFont) : 'sans';

  const rawProvider = typeof rawStory.defaultProvider === 'string'
    ? rawStory.defaultProvider.trim().toLowerCase()
    : 'gemini';
  let defaultProvider = ALLOWED_PROVIDERS.has(rawProvider) ? rawProvider : 'gemini';
  if (defaultProvider === 'colab_glm' && !isAdmin) {
    defaultProvider = 'gemini';
  }

  const writingStyle = normalizeStoryWritingStyle(rawStory.writingStyle, { defaultValue: 'default' });
  const outputLength = normalizeStoryOutputLength(rawStory.outputLength, { defaultValue: 'default' });
  const requestedThinking = normalizeStoryThinkingDepth(rawStory.thinkingDepth, { defaultValue: 'off' });
  const thinkingDepth = resolveEffectiveStoryThinkingDepth(outputLength, requestedThinking);

  const rawEffort = typeof rawStory.directorEffort === 'string'
    ? rawStory.directorEffort.trim().toLowerCase()
    : 'medium';
  const directorEffort = ALLOWED_DIRECTOR_EFFORTS.has(rawEffort) ? rawEffort : 'medium';

  const globalUserNote = sanitizeStoryUserNote(rawStory.globalUserNote).slice(0, MAX_STORY_USER_NOTE_CHARS);

  return {
    chat: {
      style: chatStyle,
      readingWidth,
      textSize,
      proseFont,
      enterToSend: typeof rawChat.enterToSend === 'boolean' ? rawChat.enterToSend : true,
      autoScroll: typeof rawChat.autoScroll === 'boolean' ? rawChat.autoScroll : true,
      showSuggestedActions:
        typeof rawChat.showSuggestedActions === 'boolean' ? rawChat.showSuggestedActions : true,
      showExpressionBadges:
        typeof rawChat.showExpressionBadges === 'boolean' ? rawChat.showExpressionBadges : true,
    },
    storyDefaults: {
      defaultProvider,
      writingStyle,
      outputLength,
      thinkingDepth,
      directorEffort,
      globalUserNote,
    },
    audio: {
      autoTTS: typeof rawAudio.autoTTS === 'boolean' ? rawAudio.autoTTS : false,
      voiceVolume: Math.round(clampFinite(rawAudio.voiceVolume, 0, 1, 0.85) * 100) / 100,
      speechRate: snapSpeechRate(rawAudio.speechRate),
      soundEffects: typeof rawAudio.soundEffects === 'boolean' ? rawAudio.soundEffects : false,
    },
  };
}

/**
 * Deep-merge a partial account preferences patch into an existing normalized object.
 * @param {unknown} base
 * @param {unknown} patch
 * @param {{ isAdmin?: boolean }} [options]
 */
export function mergeAccountPreferences(base, patch, options = {}) {
  const safeBase = normalizeAccountPreferences(base, options);
  const safePatch = isPlainObject(patch) ? patch : {};
  const patchChat = isPlainObject(safePatch.chat) ? safePatch.chat : {};
  const patchStory = isPlainObject(safePatch.storyDefaults) ? safePatch.storyDefaults : {};
  const patchAudio = isPlainObject(safePatch.audio) ? safePatch.audio : {};

  // Allow raising thinkingDepth on 'default' length to automatically lift length to '1.5x'
  const mergedStory = { ...safeBase.storyDefaults, ...patchStory };
  if (
    patchStory.thinkingDepth !== undefined &&
    patchStory.thinkingDepth !== 'off' &&
    patchStory.outputLength === undefined &&
    mergedStory.outputLength === 'default'
  ) {
    mergedStory.outputLength = '1.5x';
  }

  return normalizeAccountPreferences(
    {
      chat: { ...safeBase.chat, ...patchChat },
      storyDefaults: mergedStory,
      audio: { ...safeBase.audio, ...patchAudio },
    },
    options
  );
}

/**
 * Resolve concrete CSS values and runtime flags from device profile + user preferences.
 * @param {unknown} displayPrefsRaw
 * @param {unknown} accountPrefsRaw
 * @param {ReturnType<typeof detectDeviceProfile>} deviceProfile
 */
export function resolveEffectiveDisplaySettings(displayPrefsRaw, accountPrefsRaw, deviceProfile) {
  const display = normalizeDisplayPreferences(displayPrefsRaw);
  const account = normalizeAccountPreferences(accountPrefsRaw, { isAdmin: true });
  const profile = deviceProfile && deviceProfile.recommended ? deviceProfile : detectDeviceProfile();

  const uiScaleKey = display.uiScale === 'auto' ? profile.recommended.uiScale : display.uiScale;
  const uiScalePercent = clampFinite(uiScaleKey, 85, 140, 100);
  const rootFontSizePx = Math.round((16 * uiScalePercent) / 100 * 100) / 100;

  const viewportLayout =
    display.viewportLayout === 'auto' ? profile.recommended.viewportLayout : display.viewportLayout;
  const layoutSpec = VIEWPORT_LAYOUT_BY_ID[viewportLayout] || VIEWPORT_LAYOUT_BY_ID.standard;

  const renderQuality =
    display.renderQuality === 'auto' ? profile.recommended.renderQuality : display.renderQuality;
  const qualitySpec = getRenderQualitySpec(renderQuality);

  const surfaceEffects =
    display.surfaceEffects === 'auto' ? profile.recommended.surfaceEffects : display.surfaceEffects;

  const readingWidthKey =
    account.chat.readingWidth === 'auto' ? profile.recommended.readingWidth : account.chat.readingWidth;
  const readingSpec = READING_WIDTH_BY_ID[readingWidthKey] || READING_WIDTH_BY_ID.balanced;

  const textSpec = TEXT_SIZE_BY_ID[account.chat.textSize] || TEXT_SIZE_BY_ID.md;
  const fontSpec = PROSE_FONT_BY_ID[account.chat.proseFont] || PROSE_FONT_BY_ID.sans;

  return {
    uiScaleKey,
    uiScalePercent,
    rootFontSizePx,
    viewportLayout,
    containerMaxWidth: layoutSpec.maxWidth || '1440px',
    sidebarWidthPx: layoutSpec.sidebarWidth || 256,
    cardMinWidthPx: layoutSpec.cardMinWidth || 320,
    renderQuality,
    renderQualitySpec: qualitySpec,
    surfaceEffects,
    interfaceDensity: display.interfaceDensity,
    chatStyle: account.chat.style,
    readingWidthKey,
    readingWidthRem: readingSpec.rem || 58,
    chatFontSizeRem: textSpec.rem,
    chatLineHeight: textSpec.lineHeight,
    chatProseFont: fontSpec.stack,
    showExpressionBadges: account.chat.showExpressionBadges,
  };
}

/**
 * Serialize display & account preferences into a validated portable JSON string.
 */
export function serializePreferencesExport({ display, account }) {
  return JSON.stringify(
    {
      schema: 'my-cai-universe.preferences',
      version: PREFERENCES_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      display: normalizeDisplayPreferences(display),
      account: normalizeAccountPreferences(account, { isAdmin: true }),
    },
    null,
    2
  );
}

/**
 * Parse and validate an imported preferences JSON payload safely.
 * @param {string} jsonText
 */
export function parsePreferencesImport(jsonText) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    throw new Error('Preferences file is empty.');
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON syntax in preferences file.');
  }
  if (!isPlainObject(parsed)) {
    throw new Error('Preferences payload must be a JSON object.');
  }
  if (parsed.display !== undefined && !isPlainObject(parsed.display)) {
    throw new Error('Invalid display preferences block.');
  }
  if (parsed.account !== undefined && !isPlainObject(parsed.account)) {
    throw new Error('Invalid account preferences block.');
  }
  if (parsed.display === undefined && parsed.account === undefined) {
    throw new Error('No recognized display or account settings found in file.');
  }
  return {
    display: parsed.display !== undefined ? normalizeDisplayPreferences(parsed.display) : null,
    account:
      parsed.account !== undefined
        ? normalizeAccountPreferences(parsed.account, { isAdmin: true })
        : null,
  };
}
