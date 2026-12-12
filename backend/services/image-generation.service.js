import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { MediaAssetStore, mediaAssetStore } from './media-asset.store.js';
import { AIError, ValidationError } from '../core/errors.js';
import {
  CHARACTER_EXPRESSIONS,
  CHARACTER_EXPRESSION_KEYS
} from '../../shared/domain/character-expressions.js';

const DEFAULT_HF_IMAGE_MODEL = 'black-forest-labs/FLUX.1-schnell';
const DEFAULT_POLLINATIONS_MODEL = 'flux';
const FALLBACK_POLLINATIONS_MODEL = 'turbo';
const EXPRESSION_META_MAP = new Map(CHARACTER_EXPRESSIONS.map(item => [item.key, item]));
const REQUEST_TIMEOUT_MS = 35000;
const ANIME_CUE_REGEX = /\b(anime|idol|elf|sorcerer|goddess|shinigami|jujutsu|saiyan|manga|vtuber)\b/i;

/**
 * Deterministic 31-bit seed from character identity so expression sets share appearance.
 */
export function deriveCharacterSeed(name = '', appearance = '') {
  const digest = crypto
    .createHash('sha256')
    .update(`${String(name || '').trim()}|${String(appearance || '').trim()}`)
    .digest();
  return digest.readUInt32BE(0) & 0x7fffffff;
}

/**
 * Free-tier AI portrait & facial-expression generation service.
 * Primary: Hugging Face Serverless Inference (FLUX.1-schnell) when HF_TOKEN is configured.
 * Fallback: Pollinations.ai (zero-key flux endpoint with retry + turbo fallback).
 * All generated images are validated via magic bytes and persisted via MediaAssetStore (R2 primary, SQL fallback).
 */
export class ImageGenerationService {
  #hfAuthFailed = false;

  constructor({
    fetchImpl = globalThis.fetch,
    mediaStore = mediaAssetStore,
    env = process.env
  } = {}) {
    this.fetchImpl = fetchImpl;
    this.mediaStore = mediaStore;
    this.env = env;
  }

  inferPortraitStyle({ style = '', categories = [], appearance = '', tagline = '', prompt = '' } = {}) {
    if (style && String(style).trim()) return String(style).trim();
    const catList = Array.isArray(categories) ? categories : [];
    const hasAnimeCategory = catList.some(c => String(c || '').trim().toLowerCase() === 'anime');
    if (hasAnimeCategory || ANIME_CUE_REGEX.test(`${appearance} ${tagline} ${prompt}`)) {
      return 'high-detail anime illustration';
    }
    return 'stylized semi-realistic digital character portrait illustration';
  }

  buildPortraitPrompt({
    name = '',
    appearance = '',
    personality = '',
    tagline = '',
    categories = [],
    style = '',
    expression = '',
    prompt = ''
  } = {}) {
    if (prompt && typeof prompt === 'string' && prompt.trim()) {
      const base = prompt.trim().slice(0, 600);
      const exprMeta = expression ? EXPRESSION_META_MAP.get(expression) : null;
      return exprMeta ? `${base}, ${exprMeta.promptCue}, centered head and shoulders portrait` : base;
    }

    const resolvedStyle = this.inferPortraitStyle({ style, categories, appearance, tagline, prompt });
    const parts = [
      `High quality ${resolvedStyle} character portrait`,
      'head and shoulders framing, looking toward viewer, crisp face details, clean dark atmospheric studio background'
    ];
    if (name && String(name).trim()) {
      parts.push(`character ${String(name).trim().slice(0, 80)}`);
    }
    if (appearance && String(appearance).trim()) {
      parts.push(String(appearance).trim().slice(0, 260));
    } else if (tagline && String(tagline).trim()) {
      parts.push(String(tagline).trim().slice(0, 140));
    }
    if (personality && String(personality).trim()) {
      parts.push(`vibe: ${String(personality).trim().slice(0, 100)}`);
    }

    const exprMeta = expression ? EXPRESSION_META_MAP.get(expression) : null;
    if (exprMeta) {
      parts.push(exprMeta.promptCue);
    }

    return parts.join(', ');
  }

  async #fetchHuggingFaceImage(prompt, seed, hfToken) {
    const model = (this.env?.HF_IMAGE_MODEL || DEFAULT_HF_IMAGE_MODEL).trim();
    const url = `https://router.huggingface.co/hf-inference/models/${encodeURIComponent(model).replace(/%2F/g, '/')}`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hfToken}`,
        'Content-Type': 'application/json',
        Accept: 'image/png,image/webp,image/jpeg'
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          width: 512,
          height: 512,
          num_inference_steps: 4,
          guidance_scale: 0,
          seed
        }
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (!response || !response.ok) {
      const status = response?.status || 502;
      if (status === 401 || status === 403) {
        this.#hfAuthFailed = true;
      }
      const errText = response ? await response.text().catch(() => '') : 'No response';
      throw new AIError(`Hugging Face image error (${status}): ${errText.slice(0, 180)}`, 502);
    }

    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (!MediaAssetStore.detectRasterMagicBytes(buffer)) {
      throw new AIError('Hugging Face returned invalid raster image data', 502);
    }

    return { buffer, provider: 'huggingface', model };
  }

  async #fetchPollinationsImage(prompt, seed) {
    const primaryModel = (this.env?.POLLINATIONS_IMAGE_MODEL || DEFAULT_POLLINATIONS_MODEL).trim();
    const encodedPrompt = encodeURIComponent(prompt);
    const backoffs = [1200, 2500];
    let lastError = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      const model = attempt === 2 && primaryModel !== FALLBACK_POLLINATIONS_MODEL
        ? FALLBACK_POLLINATIONS_MODEL
        : primaryModel;
      const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?model=${encodeURIComponent(model)}&width=512&height=512&nologo=true&seed=${encodeURIComponent(String(seed))}`;

      try {
        const response = await this.fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'image/png,image/webp,image/jpeg,*/*' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });

        if (!response || !response.ok) {
          const status = response?.status || 502;
          const errText = response ? await response.text().catch(() => '') : 'No response';
          lastError = new AIError(`Pollinations image error (${status}): ${errText.slice(0, 180)}`, 502);
          if ((status === 429 || status >= 500) && attempt < 2) {
            await delay(backoffs[attempt]);
            continue;
          }
          throw lastError;
        }

        const arrayBuf = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        if (!MediaAssetStore.detectRasterMagicBytes(buffer)) {
          lastError = new AIError('Pollinations returned invalid raster image data', 502);
          throw lastError;
        }

        return { buffer, provider: 'pollinations', model };
      } catch (err) {
        lastError = err instanceof AIError
          ? err
          : new AIError(`Pollinations request failed: ${err?.message || 'Unknown error'}`, 502);
        const isTransient = !String(lastError.message).includes('invalid raster image data') &&
          !/\(400\)|\(403\)|\(404\)/.test(lastError.message);
        if (isTransient && attempt < 2) {
          await delay(backoffs[attempt]);
          continue;
        }
        throw lastError;
      }
    }

    throw lastError || new AIError('Pollinations image generation failed', 502);
  }

  async #generateRawImage(prompt, seed) {
    const hfToken = String(this.env?.HF_TOKEN || '').trim();
    const errors = [];

    if (hfToken && !this.#hfAuthFailed) {
      try {
        return await this.#fetchHuggingFaceImage(prompt, seed, hfToken);
      } catch (err) {
        errors.push(err?.message || 'Hugging Face failed');
      }
    }

    try {
      return await this.#fetchPollinationsImage(prompt, seed);
    } catch (err) {
      errors.push(err?.message || 'Pollinations failed');
    }

    throw new AIError(`Free-tier AI image generation failed: ${errors.join(' | ')}`, 502);
  }

  async generateCharacterPortrait(input = {}) {
    const expression = String(input.expression || '').trim().toLowerCase();
    if (expression && !EXPRESSION_META_MAP.has(expression)) {
      throw new ValidationError(`Unsupported expression '${expression}'`, 'expression');
    }

    const hasIdentity = Boolean(
      (input.prompt && String(input.prompt).trim()) ||
      (input.name && String(input.name).trim()) ||
      (input.appearance && String(input.appearance).trim()) ||
      (input.tagline && String(input.tagline).trim())
    );
    if (!hasIdentity) {
      throw new ValidationError('Provide a character name, appearance, or prompt to generate an image', 'prompt');
    }

    const numericSeed = Number.isFinite(Number(input.seed)) && Number(input.seed) > 0
      ? Math.floor(Number(input.seed)) & 0x7fffffff
      : deriveCharacterSeed(input.name, input.appearance || input.prompt);

    let prompt = this.buildPortraitPrompt({ ...input, expression });
    let generated;
    try {
      generated = await this.#generateRawImage(prompt, numericSeed);
    } catch (err) {
      // Retry once without character name if visual description exists (avoids upstream name-filter blocks)
      const hasVisualFallback = Boolean(
        (input.appearance && String(input.appearance).trim()) ||
        (input.tagline && String(input.tagline).trim())
      );
      if (input.name && String(input.name).trim() && hasVisualFallback) {
        prompt = this.buildPortraitPrompt({ ...input, name: '', expression });
        generated = await this.#generateRawImage(prompt, numericSeed);
      } else {
        throw err;
      }
    }

    const safeCharSlug = input.characterId
      ? String(input.characterId).trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
      : '';
    const randomSuffix = crypto.randomBytes(6).toString('hex');
    const filenamePrefix = safeCharSlug && expression
      ? `expr_${safeCharSlug}_${expression}_${numericSeed}_${randomSuffix}`
      : '';

    const saved = await this.mediaStore.saveImage({
      buffer: generated.buffer,
      category: expression ? 'expressions' : 'avatars',
      filenamePrefix
    });

    return {
      url: saved.url,
      filename: saved.filename,
      storageKey: saved.storageKey,
      mimeType: saved.mimeType,
      size: saved.size,
      tiers: saved.tiers,
      expression: expression || null,
      seed: numericSeed,
      provider: generated.provider,
      model: generated.model,
      prompt
    };
  }

  async generateCharacterExpressionSet(input = {}) {
    const hasIdentity = Boolean(
      (input.prompt && String(input.prompt).trim()) ||
      (input.name && String(input.name).trim()) ||
      (input.appearance && String(input.appearance).trim()) ||
      (input.tagline && String(input.tagline).trim())
    );
    if (!hasIdentity) {
      throw new ValidationError('Provide a character name, appearance, or prompt to generate expressions', 'prompt');
    }

    const requested = Array.isArray(input.expressions) && input.expressions.length > 0
      ? [...new Set(input.expressions.map(k => String(k || '').trim().toLowerCase()).filter(k => EXPRESSION_META_MAP.has(k)))]
      : [...CHARACTER_EXPRESSION_KEYS];

    if (requested.length === 0) {
      throw new ValidationError('No valid expression keys specified', 'expressions');
    }

    const seed = Number.isFinite(Number(input.seed)) && Number(input.seed) > 0
      ? Math.floor(Number(input.seed)) & 0x7fffffff
      : deriveCharacterSeed(input.name, input.appearance || input.prompt);

    const expressions = {};
    const errors = {};
    let activeProvider = null;
    let activeModel = null;

    // Bounded concurrency = 2 to respect free-tier rate limits
    for (let i = 0; i < requested.length; i += 2) {
      const batch = requested.slice(i, i + 2);
      const settled = await Promise.allSettled(
        batch.map(key => this.generateCharacterPortrait({ ...input, expression: key, seed }))
      );
      settled.forEach((result, idx) => {
        const key = batch[idx];
        if (result.status === 'fulfilled') {
          expressions[key] = result.value.url;
          if (!activeProvider) activeProvider = result.value.provider;
          if (!activeModel) activeModel = result.value.model;
        } else {
          errors[key] = result.reason?.message || 'Failed to generate expression';
        }
      });
    }

    const generatedUrls = Object.values(expressions);
    if (generatedUrls.length === 0) {
      const firstErr = Object.values(errors)[0] || 'All expression generations failed';
      throw new AIError(firstErr, 502);
    }

    return {
      expressions,
      avatar: expressions.neutral || generatedUrls[0] || '',
      seed,
      provider: activeProvider,
      model: activeModel,
      errors
    };
  }
}

export const imageGenerationService = new ImageGenerationService();
