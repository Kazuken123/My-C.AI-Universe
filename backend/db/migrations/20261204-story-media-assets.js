import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '20261204-story-media-assets';
const OSHI_FILES = ['cover.webp', 'ruby.webp', 'kana.webp', 'memcho.webp', 'aqua.webp'];
const DEFAULT_ASSETS_DIR = fileURLToPath(new URL('../../../frontend/assets/story/oshi-no-ko', import.meta.url));

/**
 * Seeds the Oshi no Ko story artwork into `media_assets` idempotently so
 * ephemeral hosts and Turso Cloud deployments always have durable SQL copies.
 */
export async function applyStoryMediaAssetsMigration(raw, { assetsDir = DEFAULT_ASSETS_DIR } = {}) {
  const marker = await raw.execute({
    sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
    args: [VERSION]
  });
  if (marker.rows.length) return;

  const tx = await raw.transaction('write');
  try {
    const timestamp = new Date().toISOString();
    const claimed = await tx.execute({
      sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
      args: [VERSION, timestamp]
    });

    if (claimed.rowsAffected) {
      for (const file of OSHI_FILES) {
        const fullPath = path.join(assetsDir, file);
        if (!fs.existsSync(fullPath)) continue;
        const buffer = fs.readFileSync(fullPath);
        if (!buffer.length) continue;
        const storageKey = `story/oshi-no-ko/${file}`;
        await tx.execute({
          sql: `INSERT INTO media_assets (id, filename, mime_type, data_base64, size, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(filename) DO NOTHING`,
          args: [
            `asset_${crypto.createHash('sha1').update(storageKey).digest('hex').slice(0, 16)}`,
            storageKey,
            'image/webp',
            buffer.toString('base64'),
            buffer.length,
            timestamp
          ]
        });
      }
    }

    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}
