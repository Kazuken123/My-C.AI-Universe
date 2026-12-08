import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { r2StorageService } from '../../core/r2-client.js';

const VERSION = '20261206-story-cast-expressions';
const R2_VERSION = '20261206-story-cast-expressions-r2';
const SQL_VERSION = '20261206-story-cast-expressions-sql';

const ASSETS_BASE = '/assets/story/oshi-no-ko';
const EXPR_KEYS = ['happy', 'blushing', 'angry', 'sad', 'surprised'];
const DEFAULT_EXPR_DIR = fileURLToPath(new URL('../../../nextjs-frontend/public/assets/story/oshi-no-ko/expressions', import.meta.url));

function buildCastExpressions(slug) {
  const map = { neutral: `${ASSETS_BASE}/${slug}.webp` };
  for (const key of EXPR_KEYS) {
    map[key] = `${ASSETS_BASE}/expressions/${slug}_${key}.webp`;
  }
  return map;
}

export const OSHI_NO_KO_CAST_EXPRESSIONS = Object.freeze({
  'oshi-no-ko-ruby': Object.freeze(buildCastExpressions('ruby')),
  'oshi-no-ko-kana': Object.freeze(buildCastExpressions('kana')),
  'oshi-no-ko-memcho': Object.freeze(buildCastExpressions('memcho')),
  'oshi-no-ko-aqua': Object.freeze(buildCastExpressions('aqua'))
});

export const OSHI_NO_KO_EXPRESSION_FILES = Object.freeze(
  ['ruby', 'kana', 'memcho', 'aqua'].flatMap(slug => EXPR_KEYS.map(key => `${slug}_${key}.webp`))
);

/**
 * Adds `expressions_json` to `story_cast`, wires full 6-expression sets onto
 * the Oshi no Ko cast, and uploads all 20 expression WebP portraits to R2
 * (or seeds them into `media_assets` when R2 is not configured).
 * Turso/libSQL safe (zero `PRAGMA legacy_alter_table`).
 */
export async function applyStoryCastExpressionsMigration(
  raw,
  { assetsDir = DEFAULT_EXPR_DIR, r2 = r2StorageService } = {}
) {
  // 1. Ensure `story_cast.expressions_json` column exists on legacy DBs
  const colsRes = await raw.execute('PRAGMA table_info(story_cast)');
  const existingCols = new Set((colsRes.rows || []).map(r => r.name));
  if (existingCols.size > 0 && !existingCols.has('expressions_json')) {
    await raw.execute("ALTER TABLE story_cast ADD COLUMN expressions_json TEXT NOT NULL DEFAULT '{}'");
  }

  // 2. Wire Oshi no Ko cast expression maps idempotently
  const marker = await raw.execute({
    sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
    args: [VERSION]
  });
  if (!marker.rows.length) {
    const tx = await raw.transaction('write');
    try {
      const timestamp = new Date().toISOString();
      const claimed = await tx.execute({
        sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
        args: [VERSION, timestamp]
      });
      if (claimed.rowsAffected) {
        for (const [castId, exprMap] of Object.entries(OSHI_NO_KO_CAST_EXPRESSIONS)) {
          await tx.execute({
            sql: 'UPDATE story_cast SET expressions_json = ? WHERE id = ?',
            args: [JSON.stringify(exprMap), castId]
          });
        }
      }
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  // 3. Persist the 20 expression WebP portraits into R2 (primary) or SQL (fallback)
  const r2Configured = Boolean(r2 && typeof r2.isConfigured === 'function' ? r2.isConfigured() : false);

  if (r2Configured && typeof r2.putObject === 'function') {
    const r2Marker = await raw.execute({
      sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
      args: [R2_VERSION]
    });
    if (!r2Marker.rows.length) {
      let allUploaded = true;
      let uploadedCount = 0;
      for (const file of OSHI_NO_KO_EXPRESSION_FILES) {
        const fullPath = path.join(assetsDir, file);
        if (!fs.existsSync(fullPath)) continue;
        const buffer = fs.readFileSync(fullPath);
        if (!buffer.length) continue;
        const res = await r2.putObject({
          key: `story/oshi-no-ko/expressions/${file}`,
          buffer,
          mimeType: 'image/webp'
        });
        if (!res?.success) {
          allUploaded = false;
          break;
        }
        uploadedCount += 1;
      }
      if (allUploaded && uploadedCount > 0) {
        await raw.execute({
          sql: "DELETE FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/expressions/%'",
          args: []
        });
        await raw.execute({
          sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
          args: [R2_VERSION, new Date().toISOString()]
        });
      }
    }
    return;
  }

  const sqlMarker = await raw.execute({
    sql: 'SELECT 1 FROM schema_migrations WHERE name = ?',
    args: [SQL_VERSION]
  });
  if (sqlMarker.rows.length) return;

  const tx = await raw.transaction('write');
  try {
    const timestamp = new Date().toISOString();
    const claimed = await tx.execute({
      sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING',
      args: [SQL_VERSION, timestamp]
    });
    if (claimed.rowsAffected) {
      for (const file of OSHI_NO_KO_EXPRESSION_FILES) {
        const fullPath = path.join(assetsDir, file);
        if (!fs.existsSync(fullPath)) continue;
        const buffer = fs.readFileSync(fullPath);
        if (!buffer.length) continue;
        const storageKey = `story/oshi-no-ko/expressions/${file}`;
        await tx.execute({
          sql: `
            INSERT INTO media_assets (id, filename, mime_type, data_base64, size, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(filename) DO UPDATE SET
              mime_type = excluded.mime_type,
              data_base64 = excluded.data_base64,
              size = excluded.size
          `,
          args: [
            `asset_oshi_expr_${crypto.createHash('sha1').update(storageKey).digest('hex').slice(0, 12)}`,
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
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}
