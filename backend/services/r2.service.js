import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { config } from '../config/index.js';

const SAFE_R2_KEY_REGEX = /^(avatars|expressions|story|models3d|voices)\/[a-zA-Z0-9_./-]+$/;

function isSafeR2Key(key) {
  return (
    typeof key === 'string' &&
    SAFE_R2_KEY_REGEX.test(key) &&
    !key.includes('..') &&
    !key.includes('//')
  );
}

/**
 * R2StorageService Class
 * Deep module encapsulating Cloudflare R2 / S3-compatible cloud object storage
 * with zero-egress media persistence and graceful fallback handling.
 */
export class R2StorageService {
  #client = null;
  #bucketName = '';
  #publicUrl = '';
  #accountId = '';

  constructor(customConfig = null, injectedClient = null) {
    const activeConfig = customConfig || config;
    this.#accountId = activeConfig.R2_ACCOUNT_ID || '';
    this.#bucketName = activeConfig.R2_BUCKET_NAME || 'cai-universe-avatars';
    this.#publicUrl = (activeConfig.R2_PUBLIC_URL || '').replace(/\/+$/, '');

    if (injectedClient) {
      this.#client = injectedClient;
    } else if (this.isConfigured(activeConfig)) {
      try {
        this.#client = new S3Client({
          region: 'auto',
          endpoint: `https://${this.#accountId}.r2.cloudflarestorage.com`,
          credentials: {
            accessKeyId: activeConfig.R2_ACCESS_KEY_ID,
            secretAccessKey: activeConfig.R2_SECRET_ACCESS_KEY,
          },
        });
      } catch (err) {
        console.warn('[R2StorageService] Failed to initialize R2 S3 client:', err.message);
        this.#client = null;
      }
    }
  }

  /**
   * Check whether Cloudflare R2 credentials are fully configured
   * @param {Object} [cfg]
   * @returns {boolean}
   */
  isConfigured(cfg = config) {
    return Boolean(
      cfg.R2_ACCOUNT_ID &&
      cfg.R2_ACCESS_KEY_ID &&
      cfg.R2_SECRET_ACCESS_KEY &&
      cfg.R2_BUCKET_NAME
    );
  }

  /**
   * Generic object upload supporting avatars/, expressions/, story/, models3d/, voices/
   * @param {Object} params
   * @param {string} params.key
   * @param {Buffer} params.buffer
   * @param {string} params.mimeType
   * @returns {Promise<{ success: boolean, publicUrl?: string, error?: string }>}
   */
  async putObject({ key, buffer, mimeType }) {
    if (!this.#client) {
      return { success: false, error: 'R2 storage client is not configured' };
    }
    if (!isSafeR2Key(key) || !Buffer.isBuffer(buffer)) {
      return { success: false, error: 'Invalid object key or buffer' };
    }

    try {
      const command = new PutObjectCommand({
        Bucket: this.#bucketName,
        Key: key,
        Body: buffer,
        ContentType: mimeType || 'application/octet-stream',
      });

      await this.#client.send(command);

      const publicUrl = this.#publicUrl
        ? `${this.#publicUrl}/${key}`
        : `/assets/${key}`;

      return { success: true, publicUrl };
    } catch (err) {
      console.warn(`[R2StorageService] R2 putObject failed for ${key}:`, err.message);
      return { success: false, error: err.message };
    }
  }

  /**
   * Generic object retrieval supporting avatars/, expressions/, story/, models3d/, voices/
   * @param {string} key
   * @param {string} [defaultMimeType]
   * @returns {Promise<{ buffer: Buffer, mimeType: string } | null>}
   */
  async getObject(key, defaultMimeType = 'application/octet-stream') {
    if (!this.#client || !isSafeR2Key(key)) return null;

    try {
      const command = new GetObjectCommand({
        Bucket: this.#bucketName,
        Key: key,
      });

      const response = await this.#client.send(command);
      if (!response || !response.Body) return null;

      const chunks = [];
      for await (const chunk of response.Body) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }

      return {
        buffer: Buffer.concat(chunks),
        mimeType: response.ContentType || defaultMimeType,
      };
    } catch (err) {
      if (err.name !== 'NoSuchKey') {
        console.warn(`[R2StorageService] R2 getObject notice for ${key}:`, err.message);
      }
      return null;
    }
  }

  /**
   * Generic object deletion supporting avatars/, expressions/, story/, models3d/, voices/
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async deleteObject(key) {
    if (!this.#client || !isSafeR2Key(key)) return false;

    try {
      const command = new DeleteObjectCommand({
        Bucket: this.#bucketName,
        Key: key,
      });
      await this.#client.send(command);
      return true;
    } catch (err) {
      console.warn(`[R2StorageService] R2 deleteObject failed for ${key}:`, err.message);
      return false;
    }
  }

  async uploadAvatar({ filename, buffer, mimeType }) {
    return this.putObject({ key: `avatars/${filename}`, buffer, mimeType });
  }

  async getAvatar(filename) {
    return this.getObject(`avatars/${filename}`, 'image/png');
  }

  async deleteAvatar(filename) {
    return this.deleteObject(`avatars/${filename}`);
  }
  /**
   * Retrieve cached synthesized voice audio by SHA-256 hash
   * @param {string} sha256Hex
   * @returns {Promise<{ buffer: Buffer, mimeType: string } | null>}
   */
  async getCachedVoiceAudio(sha256Hex) {
    if (!this.#client || !/^[a-f0-9]{64}$/.test(sha256Hex)) return null;

    try {
      const command = new GetObjectCommand({
        Bucket: this.#bucketName,
        Key: `voices/cache/${sha256Hex}.mp3`,
      });

      const response = await this.#client.send(command);
      if (!response || !response.Body) return null;

      const chunks = [];
      for await (const chunk of response.Body) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      return {
        buffer: Buffer.concat(chunks),
        mimeType: response.ContentType || 'audio/mpeg',
      };
    } catch (err) {
      if (err.name !== 'NoSuchKey') {
        console.warn(`[R2StorageService] Voice cache fetch notice for ${sha256Hex}:`, err.message);
      }
      return null;
    }
  }

  /**
   * Save synthesized voice audio to Cloudflare R2 cache
   * @param {string} sha256Hex
   * @param {Buffer} buffer
   * @returns {Promise<boolean>}
   */
  async putCachedVoiceAudio(sha256Hex, buffer) {
    if (!this.#client || !/^[a-f0-9]{64}$/.test(sha256Hex) || !Buffer.isBuffer(buffer)) {
      return false;
    }

    try {
      const command = new PutObjectCommand({
        Bucket: this.#bucketName,
        Key: `voices/cache/${sha256Hex}.mp3`,
        Body: buffer,
        ContentType: 'audio/mpeg',
      });

      await this.#client.send(command);
      return true;
    } catch (err) {
      console.warn(`[R2StorageService] Voice cache write notice for ${sha256Hex}:`, err.message);
      return false;
    }
  }

  /**
   * Save uploaded custom voice audio sample to Cloudflare R2
   * @param {Object} params
   * @param {string} params.filename
   * @param {Buffer} params.buffer
   * @param {string} params.mimeType
   * @returns {Promise<{ success: boolean, publicUrl?: string, error?: string }>}
   */
  async uploadCustomVoiceSample({ filename, buffer, mimeType }) {
    if (!this.#client) {
      return { success: false, error: 'R2 storage client is not configured' };
    }
    if (!/^voice_[0-9]+_[a-f0-9]{16}.(wav|mp3|ogg|webm)$/.test(filename) || !Buffer.isBuffer(buffer)) {
      return { success: false, error: 'Invalid custom voice sample filename or buffer' };
    }

    try {
      const command = new PutObjectCommand({
        Bucket: this.#bucketName,
        Key: `voices/custom/${filename}`,
        Body: buffer,
        ContentType: mimeType || 'audio/wav',
      });

      await this.#client.send(command);
      return { success: true };
    } catch (err) {
      console.warn(`[R2StorageService] Custom voice upload notice for ${filename}:`, err.message);
      return { success: false, error: err.message };
    }
  }
}

export const r2StorageService = new R2StorageService();
