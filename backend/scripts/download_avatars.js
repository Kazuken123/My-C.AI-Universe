import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDatabase } from '../db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../../');
export const DEFAULT_AVATARS_DIR = path.join(rootDir, 'data', 'media', 'avatars');

export const ALLOWED_AVATAR_HOSTS = new Set([
  'static.wikia.nocookie.net',
  'upload.wikimedia.org'
]);
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

export const DEFAULT_DOWNLOADS = [
  {
    name: 'satoru-gojo.png',
    idMatch: '1766160797313',
    namePattern: '%Gojo%',
    url: 'https://static.wikia.nocookie.net/jujutsu-kaisen/images/e/ef/Satoru_Gojo_%28Anime_2%29.png/revision/latest?cb=20250726003655'
  },
  {
    name: 'kana-arima.png',
    idMatch: '1766394139616',
    namePattern: '%Kana%',
    url: 'https://static.wikia.nocookie.net/oshi_no_ko/images/e/ee/Kana_Arima_Anime.png/revision/latest?cb=20230219171329'
  },
  {
    name: 'frieren.png',
    idMatch: '1767000000001',
    namePattern: '%Frieren%',
    url: 'https://static.wikia.nocookie.net/frieren/images/3/35/Frieren_anime_profile.png/revision/latest?cb=20230521074853'
  },
  {
    name: 'robin.png',
    idMatch: null,
    namePattern: '%Robin%',
    url: 'https://static.wikia.nocookie.net/houkai-star-rail/images/7/72/Character_Robin_Icon.png/revision/latest?cb=20240525031318'
  },
  {
    name: 'sherlock-holmes.jpg',
    idMatch: '1767000000002',
    namePattern: '%Sherlock%',
    url: 'https://upload.wikimedia.org/wikipedia/commons/c/cd/Sherlock_Holmes_Portrait_Paget.jpg'
  }
];

export function assertSafeAvatarDownload(url, destPath, baseDir = DEFAULT_AVATARS_DIR) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_AVATAR_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked untrusted avatar host or protocol: ${url}`);
  }
  const resolvedDest = path.resolve(destPath);
  const resolvedBase = path.resolve(baseDir);
  if (!resolvedDest.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path traversal blocked for destination: ${destPath}`);
  }
}

export async function downloadFile(
  url,
  destPath,
  {
    baseDir = DEFAULT_AVATARS_DIR,
    fetchImpl = fetch,
    fsImpl = fs,
    maxBytes = MAX_AVATAR_BYTES,
    timeoutMs = 15000,
    logger = console
  } = {}
) {
  assertSafeAvatarDownload(url, destPath, baseDir);
  if (!fsImpl.existsSync(baseDir)) {
    fsImpl.mkdirSync(baseDir, { recursive: true });
  }
  logger.log(`Downloading ${url} -> ${destPath}...`);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Referer': 'https://fandom.com'
      },
      signal: controller.signal,
      redirect: 'error'
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    if (contentLength > maxBytes) {
      throw new Error(`Avatar exceeds size limit (${contentLength} bytes)`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw new Error(`Downloaded payload exceeds 5MB limit (${buffer.length} bytes)`);
    }
    fsImpl.writeFileSync(destPath, buffer);
    logger.log(`Saved ${destPath} (${buffer.length} bytes)`);
    return { destPath, bytes: buffer.length };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function syncAvatars({
  downloads = DEFAULT_DOWNLOADS,
  avatarsDir = DEFAULT_AVATARS_DIR,
  fetchImpl = fetch,
  db = null,
  env = process.env,
  fsImpl = fs,
  logger = console
} = {}) {
  if (!fsImpl.existsSync(avatarsDir)) {
    fsImpl.mkdirSync(avatarsDir, { recursive: true });
  }

  const customMathTeacherSource = env.MATH_TEACHER_AVATAR_PATH;
  const mathDest = path.join(avatarsDir, 'math-teacher.jpg');
  if (customMathTeacherSource && fsImpl.existsSync(customMathTeacherSource)) {
    fsImpl.copyFileSync(customMathTeacherSource, mathDest);
    logger.log('Copied custom Math Teacher avatar to', mathDest);
  }

  const downloadResults = await Promise.allSettled(
    downloads.map(async (item) => {
      const dest = path.join(avatarsDir, item.name);
      try {
        return await downloadFile(item.url, dest, { baseDir: avatarsDir, fetchImpl, fsImpl, logger });
      } catch (err) {
        logger.error(`Failed to download ${item.name}:`, err.message);
        throw err;
      }
    })
  );

  const activeDb = db || getDatabase();
  logger.log('Updating database character avatar paths in batch transaction...');

  const avatarMappings = [
    ...downloads.map(d => ({ avatar: `/assets/avatars/${d.name}`, id: d.idMatch, pattern: d.namePattern })),
    { avatar: '/assets/avatars/math-teacher.jpg', id: '1766395759555', pattern: '%Math%' }
  ];

  if (typeof activeDb.exec === 'function') {
    await activeDb.exec('BEGIN TRANSACTION');
  }
  try {
    for (const mapping of avatarMappings) {
      if (mapping.id) {
        await activeDb.prepare('UPDATE characters SET avatar = ? WHERE id = ? OR name LIKE ?').run(mapping.avatar, mapping.id, mapping.pattern);
      } else {
        await activeDb.prepare('UPDATE characters SET avatar = ? WHERE name LIKE ?').run(mapping.avatar, mapping.pattern);
      }
    }
    if (typeof activeDb.exec === 'function') {
      await activeDb.exec('COMMIT');
    }
  } catch (txErr) {
    if (typeof activeDb.exec === 'function') {
      await activeDb.exec('ROLLBACK');
    }
    throw txErr;
  }

  const rows = await activeDb.prepare('SELECT id, name, avatar FROM characters').all();
  logger.log('Updated database rows:', JSON.stringify(rows, null, 2));
  return { downloadResults, rows };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncAvatars().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
