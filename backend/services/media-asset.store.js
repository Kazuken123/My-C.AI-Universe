import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { r2StorageService } from '../core/r2-client.js';
import { mediaAssetRepository } from '../repositories/index.js';
import { ValidationError, MediaPersistenceError } from '../core/errors.js';

const DEFAULT_DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : fileURLToPath(new URL('../../data', import.meta.url));
const DEFAULT_MEDIA_DIR = path.join(DEFAULT_DATA_DIR, 'media');
const DEFAULT_SEED_ASSETS_DIR = fileURLToPath(new URL('../../nextjs-frontend/public/assets', import.meta.url));

const SAFE_AVATAR_FILENAME = /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/i;
const SAFE_MEDIA_REL_PATH = /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.(png|jpg|jpeg|webp|gif)$/i;
const ALLOWED_MEDIA_CATEGORIES = new Set(['avatars', 'expressions', 'story']);
const SAFE_3D_FILENAME = /^[a-zA-Z0-9_.-]+\.(vrm|glb)$/i;
const ALLOWED_AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const GLTF_BINARY_MAGIC = 0x46546c67; // 'glTF' little-endian

export function stripEdgeSlashes(value) {
  const str = String(value ?? '');
  let start = 0;
  let end = str.length;
  while (start < end && str.charCodeAt(start) === 47) {
    start += 1;
  }
  while (end > start && str.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return start === 0 && end === str.length ? str : str.slice(start, end);
}

/**
 * MediaAssetStore
 * Unified binary asset store for avatars, expressions, story media, voice audio, and Phase 2 3D models.
 * Enforces durable persistence (R2 or SQL) for raster images and R2-only storage for 3D models.
 */
export class MediaAssetStore {
  constructor({
    r2 = r2StorageService,
    mediaAssetRepo = mediaAssetRepository,
    avatarsDir = null,
    assetsDir = null,
    seedAssetsDir = undefined
  } = {}) {
    this.r2 = r2;
    this.mediaAssetRepo = mediaAssetRepo;
    if (avatarsDir) {
      this.avatarsDir = avatarsDir;
      this.assetsDir = assetsDir || path.dirname(avatarsDir);
    } else if (assetsDir) {
      this.assetsDir = assetsDir;
      this.avatarsDir = path.join(assetsDir, 'avatars');
    } else {
      this.assetsDir = DEFAULT_MEDIA_DIR;
      this.avatarsDir = path.join(DEFAULT_MEDIA_DIR, 'avatars');
    }
    this.seedAssetsDir = seedAssetsDir !== undefined
      ? seedAssetsDir
      : (!avatarsDir && !assetsDir ? DEFAULT_SEED_ASSETS_DIR : null);
  }

  #normalizeCategory(category) {
    const cat = String(category || 'avatars').trim().toLowerCase();
    if (!ALLOWED_MEDIA_CATEGORIES.has(cat)) {
      throw new ValidationError('Invalid media category', 'category');
    }
    return cat;
  }

  #normalizeRelPath(rawRelPath) {
    const normalized = String(rawRelPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!SAFE_MEDIA_REL_PATH.test(normalized)) {
      throw new ValidationError('Invalid media filename', 'filename');
    }
    return normalized;
  }

  #getCategoryDir(category) {
    return category === 'avatars' ? this.avatarsDir : path.join(this.assetsDir, category);
  }

  #resolveLocalPath(category, relPath) {
    const baseDir = path.resolve(this.#getCategoryDir(category));
    const targetPath = path.resolve(baseDir, relPath);
    if (!targetPath.startsWith(baseDir + path.sep)) {
      throw new ValidationError('Invalid media path', 'filename');
    }
    return targetPath;
  }

  static detectRasterMagicBytes(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { ext: 'png', mimeType: 'image/png' };
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { ext: 'jpg', mimeType: 'image/jpeg' };
    }
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
      return { ext: 'gif', mimeType: 'image/gif' };
    }
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
      return { ext: 'webp', mimeType: 'image/webp' };
    }
    return null;
  }

  async saveAvatar({ dataUrl }) {
    return this.saveImage({ dataUrl, category: 'avatars' });
  }

  async saveImage({
    dataUrl,
    buffer: rawBuffer,
    filename: requestedFilename,
    filenamePrefix = '',
    category = 'avatars',
    forceSql = false
  }) {
    const safeCategory = this.#normalizeCategory(category);
    let buffer;

    if (Buffer.isBuffer(rawBuffer)) {
      buffer = rawBuffer;
    } else if (dataUrl && typeof dataUrl === 'string') {
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!match) {
        throw new ValidationError('Only PNG, JPEG, WEBP, and GIF raster images are allowed', 'image');
      }
      buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    } else {
      throw new ValidationError('Valid image buffer or base64 data URL is required', 'image');
    }

    if (buffer.length > 5 * 1024 * 1024) {
      throw new ValidationError('Image size must be under 5MB', 'image');
    }

    const detected = MediaAssetStore.detectRasterMagicBytes(buffer);
    if (!detected) {
      throw new ValidationError('Invalid or corrupted image file signature', 'image');
    }

    const { ext, mimeType } = detected;
    const prefix = safeCategory === 'expressions' ? 'expr' : (safeCategory === 'story' ? 'story' : 'avatar');
    let safeRelPath;
    if (requestedFilename) {
      safeRelPath = this.#normalizeRelPath(requestedFilename);
    } else if (filenamePrefix && typeof filenamePrefix === 'string') {
      const cleanPrefix = stripEdgeSlashes(filenamePrefix.trim().replace(/[^a-zA-Z0-9_/-]/g, '_'));
      safeRelPath = this.#normalizeRelPath(`${cleanPrefix}.${ext}`);
    } else {
      safeRelPath = `${prefix}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.${ext}`;
    }
    const storageKey = safeCategory === 'avatars' ? safeRelPath : `${safeCategory}/${safeRelPath}`;
    const r2Key = `${safeCategory}/${safeRelPath}`;
    const fallbackUrl = `/assets/${safeCategory}/${safeRelPath}`;
    const base64Data = buffer.toString('base64');

    // 1. Persist to Cloudflare R2 (durable)
    let r2Ok = false;
    let r2PublicUrl = null;
    if (this.r2 && typeof this.r2.putObject === 'function') {
      try {
        const res = await this.r2.putObject({
          key: r2Key,
          buffer,
          mimeType
        });
        if (res?.success) {
          r2Ok = true;
          r2PublicUrl = res.publicUrl || null;
        }
      } catch (err) {
        console.warn('[MediaAssetStore] R2 image upload notice:', err.message);
      }
    }

    // 2. Cache to local filesystem (ephemeral)
    let diskOk = false;
    try {
      const localFilePath = this.#resolveLocalPath(safeCategory, safeRelPath);
      await fs.mkdir(path.dirname(localFilePath), { recursive: true });
      await fs.writeFile(localFilePath, buffer);
      diskOk = true;
    } catch (err) {
      console.warn('[MediaAssetStore] Local disk cache write notice:', err.message);
    }

    // 3. Persist to SQL only as durable fallback when R2 is unavailable/failed (or forceSql=true)
    let sqlOk = false;
    if ((!r2Ok || forceSql) && this.mediaAssetRepo && typeof this.mediaAssetRepo.saveAsset === 'function') {
      try {
        await this.mediaAssetRepo.saveAsset({
          id: `asset_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          filename: storageKey,
          mimeType,
          dataBase64: base64Data,
          size: buffer.length
        });
        sqlOk = true;
      } catch (err) {
        console.warn('[MediaAssetStore] SQL image persistence notice:', err.message);
      }
    }

    if (!r2Ok && !sqlOk) {
      throw new MediaPersistenceError(
        'Failed to persist image to any durable storage tier (R2 and SQL both failed)',
        { r2: r2Ok, disk: diskOk, sql: sqlOk }
      );
    }

    return {
      url: r2Ok && r2PublicUrl && r2PublicUrl.startsWith('http') ? r2PublicUrl : fallbackUrl,
      filename: safeRelPath,
      storageKey,
      size: buffer.length,
      mimeType,
      tiers: { r2: r2Ok, disk: diskOk, sql: sqlOk }
    };
  }

  async #healDiskCache(localFilePath, buffer) {
    try {
      await fs.mkdir(path.dirname(localFilePath), { recursive: true });
      await fs.writeFile(localFilePath, buffer);
    } catch {}
  }

  async resolveAvatar(rawFilename) {
    const filename = String(rawFilename || '');
    if (!SAFE_AVATAR_FILENAME.test(filename)) {
      throw new ValidationError('Invalid avatar filename', 'filename');
    }
    return this.resolveMedia('avatars', filename);
  }

  async resolveMedia(category, rawRelPath, { skipDiskCache = false } = {}) {
    const safeCategory = this.#normalizeCategory(category);
    const relPath = this.#normalizeRelPath(rawRelPath);
    const localFilePath = this.#resolveLocalPath(safeCategory, relPath);

    if (!skipDiskCache) {
      try {
        const buffer = await fs.readFile(localFilePath);
        const detected = MediaAssetStore.detectRasterMagicBytes(buffer);
        return {
          buffer,
          mimeType: detected?.mimeType || 'image/png',
          source: 'disk'
        };
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          throw err;
        }
      }
    }

    const r2Key = `${safeCategory}/${relPath}`;
    if (this.r2 && typeof this.r2.getObject === 'function') {
      try {
        const cloudAsset = await this.r2.getObject(r2Key, 'image/png');
        if (cloudAsset && cloudAsset.buffer) {
          await this.#healDiskCache(localFilePath, cloudAsset.buffer);
          const safeMime = ALLOWED_AVATAR_MIMES.has(cloudAsset.mimeType) ? cloudAsset.mimeType : 'image/png';
          return { buffer: cloudAsset.buffer, mimeType: safeMime, source: 'r2' };
        }
      } catch (err) {
        console.warn('[MediaAssetStore] R2 media fetch notice:', err.message);
      }
    }

    if (this.mediaAssetRepo && typeof this.mediaAssetRepo.findByFilename === 'function') {
      const keysToTry = safeCategory === 'avatars' ? [relPath, `${safeCategory}/${relPath}`] : [`${safeCategory}/${relPath}`];
      for (const lookupKey of keysToTry) {
        try {
          const asset = await this.mediaAssetRepo.findByFilename(lookupKey);
          if (asset && asset.data_base64) {
            const buffer = Buffer.from(asset.data_base64, 'base64');
            await this.#healDiskCache(localFilePath, buffer);
            const safeMime = ALLOWED_AVATAR_MIMES.has(asset.mime_type) ? asset.mime_type : 'application/octet-stream';
            return { buffer, mimeType: safeMime, source: 'sql' };
          }
        } catch (err) {
          console.warn('[MediaAssetStore] SQL media fetch notice:', err.message);
        }
      }
    }

    if (!skipDiskCache && this.seedAssetsDir) {
      const seedBase = path.resolve(this.seedAssetsDir, safeCategory);
      const seedPath = path.resolve(seedBase, relPath);
      if (seedPath.startsWith(seedBase + path.sep)) {
        try {
          const buffer = await fs.readFile(seedPath);
          const detected = MediaAssetStore.detectRasterMagicBytes(buffer);
          return {
            buffer,
            mimeType: detected?.mimeType || 'image/png',
            source: 'seed'
          };
        } catch (err) {
          if (err?.code !== 'ENOENT') {
            throw err;
          }
        }
      }
    }

    return null;
  }

  async deleteAvatar(rawFilename) {
    const filename = String(rawFilename || '');
    if (!SAFE_AVATAR_FILENAME.test(filename)) {
      throw new ValidationError('Invalid avatar filename', 'filename');
    }

    let r2 = false;
    if (this.r2 && typeof this.r2.deleteObject === 'function') {
      try {
        r2 = Boolean(await this.r2.deleteObject(`avatars/${filename}`));
      } catch {}
    }

    let disk = false;
    try {
      const localFilePath = path.join(this.avatarsDir, filename);
      await fs.unlink(localFilePath);
      disk = true;
    } catch {}

    let sql = false;
    if (this.mediaAssetRepo && typeof this.mediaAssetRepo.deleteByFilename === 'function') {
      try {
        sql = Boolean(await this.mediaAssetRepo.deleteByFilename(filename));
      } catch {}
    }

    return { r2, disk, sql };
  }

  async save3dModel({ filename, buffer, mimeType = 'model/gltf-binary' }) {
    const safeName = String(filename || '');
    if (!SAFE_3D_FILENAME.test(safeName)) {
      throw new ValidationError('Invalid 3D model filename (must be .vrm or .glb)', 'filename');
    }
    if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.readUInt32LE(0) !== GLTF_BINARY_MAGIC) {
      throw new ValidationError('Invalid glTF binary magic header (expected 0x46546C67)', 'model');
    }

    if (!this.r2 || typeof this.r2.putObject !== 'function') {
      throw new MediaPersistenceError('R2 storage is required for 3D models', { r2: false, sql: false });
    }

    const res = await this.r2.putObject({
      key: `models3d/${safeName}`,
      buffer,
      mimeType
    });

    if (!res?.success) {
      throw new MediaPersistenceError(res?.error || 'Failed to upload 3D model to R2', { r2: false, sql: false });
    }

    return {
      url: res.publicUrl || `/assets/models3d/${safeName}`,
      filename: safeName,
      size: buffer.length,
      mimeType,
      persistSql: false
    };
  }

  async resolve3dModel(rawFilename) {
    const safeName = String(rawFilename || '');
    if (!SAFE_3D_FILENAME.test(safeName)) {
      throw new ValidationError('Invalid 3D model filename', 'filename');
    }
    if (!this.r2 || typeof this.r2.getObject !== 'function') return null;

    const cloudAsset = await this.r2.getObject(`models3d/${safeName}`, 'model/gltf-binary');
    if (!cloudAsset || !cloudAsset.buffer) return null;

    return {
      buffer: cloudAsset.buffer,
      mimeType: cloudAsset.mimeType || 'model/gltf-binary',
      source: 'r2'
    };
  }

  async saveVoiceSample({ filename, buffer, mimeType }) {
    if (!this.r2 || typeof this.r2.uploadCustomVoiceSample !== 'function') {
      return { success: false, error: 'R2 storage client is not configured' };
    }
    return this.r2.uploadCustomVoiceSample({ filename, buffer, mimeType });
  }

  async getVoiceCache(sha256Hex) {
    if (!this.r2 || typeof this.r2.getCachedVoiceAudio !== 'function') return null;
    return this.r2.getCachedVoiceAudio(sha256Hex);
  }

  async putVoiceCache(sha256Hex, buffer) {
    if (!this.r2 || typeof this.r2.putCachedVoiceAudio !== 'function') return false;
    return this.r2.putCachedVoiceAudio(sha256Hex, buffer);
  }
}

export const mediaAssetStore = new MediaAssetStore();
