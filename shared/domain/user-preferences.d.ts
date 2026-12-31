import type { OPENROUTER_CHAT_MODEL } from './provider-policy.js';
import type {
  StoryOutputLengthId,
  StoryThinkingDepthId,
  StoryWritingStyleId,
} from './story-style.js';

export type RenderQualityTier = 'eco' | 'balanced' | 'high' | 'ultra';
export type RenderQualityPref = 'auto' | RenderQualityTier;
export type UiScalePref = 'auto' | '90' | '100' | '110' | '120' | '130';
export type ResolvedUiScaleKey = '90' | '100' | '105' | '110' | '120' | '130';
export type ViewportLayoutTier = 'standard' | 'wide' | 'ultrawide' | 'full';
export type ViewportLayoutPref = 'auto' | ViewportLayoutTier;
export type SurfaceEffectsTier = 'full' | 'reduced' | 'solid';
export type SurfaceEffectsPref = 'auto' | SurfaceEffectsTier;
export type InterfaceDensity = 'compact' | 'comfortable' | 'spacious';
export type ChatStyleId = 'modern' | 'classic' | 'novel';
export type ReadingWidthTier = 'focused' | 'balanced' | 'wide' | 'full';
export type ReadingWidthPref = 'auto' | ReadingWidthTier;
export type ChatTextSizeId = 'sm' | 'md' | 'lg' | 'xl';
export type ProseFontId = 'sans' | 'serif';
export type DirectorEffortId = 'off' | 'low' | 'medium' | 'high';
export type DefaultProviderId = 'gemini' | 'modal_gemma' | 'colab_glm' | 'ollama' | typeof OPENROUTER_CHAT_MODEL;
export type GpuTier = 'high' | 'mid' | 'low' | 'unknown';
export type ResolutionClass = 'mobile' | 'compact' | 'hd' | 'qhd' | 'uhd';

export interface RenderQualitySpec {
  readonly id: RenderQualityTier;
  readonly label: string;
  readonly summary: string;
  readonly maxDprDesktop: number;
  readonly maxDprCompact: number;
  readonly pixelBudget: number;
  readonly targetFps: number;
  readonly ambientMaxDpr: number;
  readonly ambientStarFactor: number;
}

export interface DeviceSpecsSnapshot {
  viewportWidth: number;
  viewportHeight: number;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  cpuCores: number | null;
  memoryGb: number | null;
  gpuRenderer: string;
  colorGamut: 'srgb' | 'p3' | 'rec2020';
  hdr: boolean;
  prefersReducedMotion: boolean;
  prefersContrastMore: boolean;
  saveData: boolean;
  coarsePointer: boolean;
}

export interface DeviceProfile {
  specs: DeviceSpecsSnapshot;
  physicalWidth: number;
  physicalHeight: number;
  aspectRatio: number;
  isUltrawide: boolean;
  resolutionClass: ResolutionClass;
  resolutionLabel: string;
  gpuTier: GpuTier;
  hardwareTier: RenderQualityTier;
  recommended: {
    uiScale: ResolvedUiScaleKey;
    viewportLayout: ViewportLayoutTier;
    renderQuality: RenderQualityTier;
    surfaceEffects: SurfaceEffectsTier;
    readingWidth: ReadingWidthTier;
    interfaceDensity: InterfaceDensity;
  };
  summary: string;
}

export interface DisplayPreferences {
  uiScale: UiScalePref;
  viewportLayout: ViewportLayoutPref;
  renderQuality: RenderQualityPref;
  surfaceEffects: SurfaceEffectsPref;
  interfaceDensity: InterfaceDensity;
}

export interface AccountChatPreferences {
  style: ChatStyleId;
  readingWidth: ReadingWidthPref;
  textSize: ChatTextSizeId;
  proseFont: ProseFontId;
  enterToSend: boolean;
  autoScroll: boolean;
  showSuggestedActions: boolean;
  showExpressionBadges: boolean;
}

export interface AccountStoryDefaultPreferences {
  defaultProvider: DefaultProviderId;
  writingStyle: StoryWritingStyleId;
  outputLength: StoryOutputLengthId;
  thinkingDepth: StoryThinkingDepthId;
  directorEffort: DirectorEffortId;
  globalUserNote: string;
}

export interface AccountAudioPreferences {
  autoTTS: boolean;
  voiceVolume: number;
  speechRate: number;
  soundEffects: boolean;
}

export interface AccountPreferences {
  chat: AccountChatPreferences;
  storyDefaults: AccountStoryDefaultPreferences;
  audio: AccountAudioPreferences;
}

export interface AccountPreferencesPatch {
  chat?: Partial<AccountChatPreferences>;
  storyDefaults?: Partial<AccountStoryDefaultPreferences>;
  audio?: Partial<AccountAudioPreferences>;
}

export interface EffectiveDisplaySettings {
  uiScaleKey: ResolvedUiScaleKey;
  uiScalePercent: number;
  rootFontSizePx: number;
  viewportLayout: ViewportLayoutTier;
  containerMaxWidth: string;
  sidebarWidthPx: number;
  cardMinWidthPx: number;
  renderQuality: RenderQualityTier;
  renderQualitySpec: RenderQualitySpec;
  surfaceEffects: SurfaceEffectsTier;
  interfaceDensity: InterfaceDensity;
  chatStyle: ChatStyleId;
  readingWidthKey: ReadingWidthTier;
  readingWidthRem: number;
  chatFontSizeRem: number;
  chatLineHeight: number;
  chatProseFont: string;
  showExpressionBadges: boolean;
}

export const PREFERENCES_SCHEMA_VERSION: number;
export const DISPLAY_PREFERENCES_STORAGE_KEY: string;
export const ACCOUNT_PREFERENCES_STORAGE_KEY: string;
export const RENDER_QUALITY_SPECS: Readonly<Record<RenderQualityTier, RenderQualitySpec>>;
export const RENDER_QUALITY_TIERS: readonly RenderQualityTier[];
export const RENDER_QUALITY_OPTIONS: ReadonlyArray<{ id: RenderQualityPref; label: string; description: string }>;
export const UI_SCALE_OPTIONS: ReadonlyArray<{ id: UiScalePref; label: string; description: string }>;
export const VIEWPORT_LAYOUT_OPTIONS: ReadonlyArray<{
  id: ViewportLayoutPref;
  label: string;
  maxWidth: string | null;
  sidebarWidth: number;
  cardMinWidth: number;
  description: string;
}>;
export const SURFACE_EFFECT_OPTIONS: ReadonlyArray<{ id: SurfaceEffectsPref; label: string; description: string }>;
export const INTERFACE_DENSITY_OPTIONS: ReadonlyArray<{ id: InterfaceDensity; label: string; description: string }>;
export const CHAT_STYLE_OPTIONS: ReadonlyArray<{ id: ChatStyleId; label: string; description: string }>;
export const READING_WIDTH_OPTIONS: ReadonlyArray<{
  id: ReadingWidthPref;
  label: string;
  rem: number | null;
  description: string;
}>;
export const TEXT_SIZE_OPTIONS: ReadonlyArray<{ id: ChatTextSizeId; label: string; rem: number; lineHeight: number }>;
export const PROSE_FONT_OPTIONS: ReadonlyArray<{ id: ProseFontId; label: string; stack: string; description: string }>;
export const SPEECH_RATE_OPTIONS: readonly number[];
export const DIRECTOR_EFFORT_VALUES: readonly DirectorEffortId[];
export const DEFAULT_PROVIDER_VALUES: readonly DefaultProviderId[];
export const DEFAULT_DISPLAY_PREFERENCES: Readonly<DisplayPreferences>;
export const DEFAULT_ACCOUNT_PREFERENCES: Readonly<AccountPreferences>;
export const DISPLAY_PREFERENCES_STORAGE_KEY: 'cai_display_preferences_v1';
export const ACCOUNT_PREFERENCES_STORAGE_KEY: 'cai_account_preferences_v1';
export function getAccountPreferencesStorageKey(userId?: string | null): string;

export function classifyGpuRenderer(renderer?: string): GpuTier;
export function getRenderQualitySpec(tier?: string): RenderQualitySpec;
export function detectDeviceProfile(rawSpecs?: Partial<DeviceSpecsSnapshot>): DeviceProfile;
export function normalizeDisplayPreferences(raw?: unknown): DisplayPreferences;
export function normalizeAccountPreferences(raw?: unknown, options?: { isAdmin?: boolean }): AccountPreferences;
export function mergeAccountPreferences(
  base: unknown,
  patch: unknown,
  options?: { isAdmin?: boolean }
): AccountPreferences;
export function resolveEffectiveDisplaySettings(
  displayPrefsRaw: unknown,
  accountPrefsRaw: unknown,
  deviceProfile: DeviceProfile
): EffectiveDisplaySettings;
export function serializePreferencesExport(payload: {
  display: DisplayPreferences;
  account: AccountPreferences;
}): string;
export function parsePreferencesImport(jsonText: string): {
  display: DisplayPreferences | null;
  account: AccountPreferences | null;
};
