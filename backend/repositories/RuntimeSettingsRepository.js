import { BaseRepository } from './BaseRepository.js';

const DEFAULT_CACHE_TTL_MS = 10_000;

/**
 * RuntimeSettingsRepository Class (extends BaseRepository)
 * Persists dynamic JSON configuration in `runtime_settings` with a 10s TTL cache
 * invalidated immediately on write or delete.
 */
export class RuntimeSettingsRepository extends BaseRepository {
  #cache = new Map();

  constructor({ ttlMs = DEFAULT_CACHE_TTL_MS } = {}) {
    super('runtime_settings');
    this.ttlMs = ttlMs;
  }

  /**
   * Read and parse a JSON setting by key (cached up to 10s when using default DB).
   */
  async getJson(key, targetDb = null) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return null;

    if (!targetDb) {
      const cached = this.#cache.get(cleanKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value === null ? null : structuredClone(cached.value);
      }
    }

    const conn = targetDb || this.db;
    const row = await conn
      .prepare('SELECT value_json, updated_at FROM runtime_settings WHERE key = ?')
      .get(cleanKey);

    if (!row || row.value_json === undefined || row.value_json === null) {
      if (!targetDb) {
        this.#cache.set(cleanKey, { value: null, expiresAt: Date.now() + this.ttlMs });
      }
      return null;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(row.value_json);
    } catch {
      parsed = null;
    }

    if (!targetDb) {
      this.#cache.set(cleanKey, {
        value: parsed === null ? null : structuredClone(parsed),
        expiresAt: Date.now() + this.ttlMs
      });
    }

    return parsed === null ? null : structuredClone(parsed);
  }

  /**
   * Upsert a JSON value for key using Turso-safe ON CONFLICT DO UPDATE and invalidate cache.
   */
  async setJson(key, value, targetDb = null) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) {
      throw new Error('Runtime setting key is required');
    }

    const updatedAt = new Date().toISOString();
    const serialized = JSON.stringify(value ?? null);
    const conn = targetDb || this.db;

    await conn
      .prepare(
        `INSERT INTO runtime_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(cleanKey, serialized, updatedAt);

    this.#cache.delete(cleanKey);
    return { key: cleanKey, value: structuredClone(value ?? null), updatedAt };
  }

  /**
   * Delete a setting by key and invalidate cache.
   */
  async delete(key, targetDb = null) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return false;

    const conn = targetDb || this.db;
    const result = await conn
      .prepare('DELETE FROM runtime_settings WHERE key = ?')
      .run(cleanKey);

    this.#cache.delete(cleanKey);
    return result.changes > 0;
  }

  clearCache() {
    this.#cache.clear();
  }
}

export const runtimeSettingsRepository = new RuntimeSettingsRepository();
