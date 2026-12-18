import { buildOshiNoKoStory } from './20261204-oshi-no-ko-story.js';

const VERSION = '20261218-restore-oshi-no-ko-story';
const STORY_ID = 'oshi-no-ko';

function insertRow(table, row, conflictClause = '') {
  const columns = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ${conflictClause}`,
    args: Object.values(row)
  };
}

/**
 * One-time idempotent recovery migration ensuring the canonical public
 * "Oshi no Ko" featured story (plus its 4 playable canon leads and 4 lorebooks)
 * is restored on databases where the earlier 20261204 marker was recorded while
 * the story row or related rows were missing or unpublished.
 */
export async function applyRestoreOshiNoKoStoryMigration(raw) {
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
      const story = buildOshiNoKoStory(timestamp);
      const existingRes = await tx.execute({
        sql: 'SELECT id, visibility, owner_user_id FROM stories WHERE id = ?',
        args: [STORY_ID]
      });
      const existing = existingRes.rows?.[0] || null;

      // Never overwrite or inject canonical children into a user-owned story sharing the same ID.
      if (!existing || existing.owner_user_id == null) {
        if (!existing) {
          await tx.execute(insertRow('stories', story.toDatabaseRow(), 'ON CONFLICT(id) DO NOTHING'));
        } else if (existing.visibility !== 'public') {
          await tx.execute({
            sql: "UPDATE stories SET visibility = 'public', updated_at = ? WHERE id = ?",
            args: [timestamp, STORY_ID]
          });
        }

        const castColsRes = await tx.execute('PRAGMA table_info(story_cast)');
        const hasCastExpressionsCol = (castColsRes.rows || []).some((r) => r.name === 'expressions_json');

        await tx.batch([
          ...story.cast.map((member) => {
            member.validate();
            const row = member.toDatabaseRow();
            if (!hasCastExpressionsCol) {
              delete row.expressions_json;
            }
            return insertRow('story_cast', row, 'ON CONFLICT(id) DO NOTHING');
          }),
          ...story.lorebooks.map((entry) => {
            entry.validate();
            return insertRow('story_lorebooks', entry.toDatabaseRow(), 'ON CONFLICT(id) DO NOTHING');
          })
        ]);

        const expectedCastIds = story.cast.map((member) => member.id);
        const castCheck = await tx.execute({
          sql: `SELECT id, story_id FROM story_cast WHERE id IN (${expectedCastIds.map(() => '?').join(', ')})`,
          args: expectedCastIds
        });
        const castMap = new Map((castCheck.rows || []).map((row) => [row.id, row.story_id]));
        for (const castId of expectedCastIds) {
          if (castMap.get(castId) !== STORY_ID) {
            throw new Error(`Oshi no Ko recovery aborted: cast ID "${castId}" is missing or owned by another story.`);
          }
        }

        const expectedLoreIds = story.lorebooks.map((entry) => entry.id);
        const loreCheck = await tx.execute({
          sql: `SELECT id, story_id FROM story_lorebooks WHERE id IN (${expectedLoreIds.map(() => '?').join(', ')})`,
          args: expectedLoreIds
        });
        const loreMap = new Map((loreCheck.rows || []).map((row) => [row.id, row.story_id]));
        for (const loreId of expectedLoreIds) {
          if (loreMap.get(loreId) !== STORY_ID) {
            throw new Error(`Oshi no Ko recovery aborted: lorebook ID "${loreId}" is missing or owned by another story.`);
          }
        }
      }
    }

    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}
