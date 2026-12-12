import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { r2StorageService } from '../../core/r2-client.js';

const VERSION = '20261204-story-media-assets';
const R2_VERSION = '20261204-story-media-r2';
const OSHI_FILES = ['cover.webp', 'ruby.webp', 'kana.webp', 'memcho.webp', 'aqua.webp'];
const DEFAULT_ASSETS_DIR = fileURLToPath(new URL('../../../nextjs-frontend/public/assets/story/oshi-no-ko', import.meta.url));

/**
 * Seeds the Oshi no Ko story artwork into Cloudflare R2 when configured
 * (cleaning redundant SQL copies) and falls back to `media_assets` SQL seeding
 * when R2 is not configured.
 */
export async function applyStoryMediaAssetsMigration(
  raw,
  { assetsDir = DEFAULT_ASSETS_DIR, r2 = r2StorageService } = {}
) {
  const r2Configured = Boolean(r2 && typeof r2.isConfigured === 'function' ? r2.isConfigured() : false);

  if (r2Configured && typeof r2.putObject === 'function') {
    const r2Marker = await raw.execute({
      sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
      args: [R2_VERSION]
    });
    if (!r2Marker.rows.length) {
      const filesToUpload = [];
      let allFilesReady = true;
      for (const file of OSHI_FILES) {
        const fullPath = path.join(assetsDir, file);
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          allFilesReady = false;
          break;
        }
        const buffer = fs.readFileSync(fullPath);
        if (!buffer.length) {
          allFilesReady = false;
          break;
        }
        filesToUpload.push({ file, buffer });
      }

      if (allFilesReady && filesToUpload.length === OSHI_FILES.length) {
        let allUploaded = true;
        for (const { file, buffer } of filesToUpload) {
          const res = await r2.putObject({
            key: `story/oshi-no-ko/${file}`,
            buffer,
            mimeType: 'image/webp'
          });
          if (res?.success !== true) {
            allUploaded = false;
            break;
          }
        }

        if (allUploaded) {
          const tx = await raw.transaction('write');
          try {
            await tx.execute({
              sql: "DELETE FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'",
              args: []
            });
            await tx.execute({
              sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
              args: [R2_VERSION, new Date().toISOString()]
            });
            await tx.commit();
          } catch (error) {
            await tx.rollback().catch(() => {});
            throw error;
          }
        }
      }
    }
    return;
  }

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
