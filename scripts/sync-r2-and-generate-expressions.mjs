#!/usr/bin/env node
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseConnection } from '../backend/db/database.js';
import { r2StorageService } from '../backend/services/r2.service.js';
import { MediaAssetStore } from '../backend/services/media-asset.store.js';
import { imageGenerationService } from '../backend/services/image-generation.service.js';
import { characterRepository } from '../backend/repositories/index.js';
import { CHARACTER_EXPRESSION_KEYS } from '../shared/domain/character-expressions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OSHI_DIR = path.join(ROOT_DIR, 'nextjs-frontend', 'public', 'assets', 'story', 'oshi-no-ko');
const AVATARS_DIR = path.join(ROOT_DIR, 'data', 'media', 'avatars');
const OSHI_FILES = ['cover.webp', 'ruby.webp', 'kana.webp', 'memcho.webp', 'aqua.webp'];

const forceAll = process.argv.includes('--force');

async function uploadAndVerifyR2(key, buffer, mimeType) {
  const putRes = await r2StorageService.putObject({ key, buffer, mimeType });
  if (!putRes?.success) {
    throw new Error(`R2 putObject failed for ${key}: ${putRes?.error || 'unknown error'}`);
  }
  const got = await r2StorageService.getObject(key, mimeType);
  if (!got || !Buffer.isBuffer(got.buffer) || got.buffer.length !== buffer.length) {
    throw new Error(`R2 verification mismatch for ${key}`);
  }
  return putRes;
}

async function main() {
  if (!r2StorageService.isConfigured()) {
    throw new Error('Cloudflare R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME) are required.');
  }

  const conn = DatabaseConnection.getInstance();
  const db = conn.connect();
  await conn.ensureReady();
  console.log(`Connected DB: ${conn.engineName}`);

  try {
    // 1. Sync Oshi no Ko ChatGPT-generated artworks to Cloudflare R2
    console.log('\n[1/3] Uploading Oshi no Ko story artworks to Cloudflare R2...');
    for (const file of OSHI_FILES) {
      const fullPath = path.join(OSHI_DIR, file);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Missing Oshi no Ko asset: ${fullPath}`);
      }
      const buffer = fs.readFileSync(fullPath);
      const key = `story/oshi-no-ko/${file}`;
      await uploadAndVerifyR2(key, buffer, 'image/webp');
      console.log(`  OK R2: ${key} (${(buffer.length / 1024).toFixed(1)} KB)`);
    }

    await db.prepare("DELETE FROM media_assets WHERE filename LIKE 'story/oshi-no-ko/%'").run();
    await db.prepare(
      'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT(name) DO NOTHING'
    ).run('20261204-story-media-r2', new Date().toISOString());
    console.log('  Cleaned story/oshi-no-ko/% base64 rows from Turso media_assets.');

    // 2. Sync existing local avatar rasters to Cloudflare R2
    console.log('\n[2/3] Syncing local avatar files to Cloudflare R2...');
    if (fs.existsSync(AVATARS_DIR)) {
      const files = fs.readdirSync(AVATARS_DIR);
      for (const file of files) {
        const fullPath = path.join(AVATARS_DIR, file);
        if (!fs.statSync(fullPath).isFile()) continue;
        const buffer = fs.readFileSync(fullPath);
        const detected = MediaAssetStore.detectRasterMagicBytes(buffer);
        if (!detected) continue;
        const key = `avatars/${file}`;
        await uploadAndVerifyR2(key, buffer, detected.mimeType);
        console.log(`  OK R2: ${key} (${(buffer.length / 1024).toFixed(1)} KB)`);
      }
    }

    // 3. Generate all 6 facial expressions for every character in DB and persist to R2 + Turso
    console.log('\n[3/3] Generating 6 facial expressions per character -> Cloudflare R2 + Turso...');
    const characters = await characterRepository.findAll();
    console.log(`Found ${characters.length} characters in database.`);

    let totalGenerated = 0;
    for (let i = 0; i < characters.length; i++) {
      const char = characters[i];
      const existing = char.expressions && typeof char.expressions === 'object' ? { ...char.expressions } : {};
      const missingKeys = [];

      for (const exprKey of CHARACTER_EXPRESSION_KEYS) {
        const existingUrl = existing[exprKey];
        if (!forceAll && existingUrl && existingUrl.startsWith('/assets/expressions/')) {
          const rel = existingUrl.replace(/^\/assets\/expressions\//, '').split('?')[0];
          const inR2 = await r2StorageService.getObject(`expressions/${rel}`);
          if (inR2?.buffer?.length) continue;
        }
        missingKeys.push(exprKey);
      }

      if (missingKeys.length === 0) {
        console.log(`  [${i + 1}/${characters.length}] ${char.name}: all 6 expressions already verified on R2, skipping.`);
        continue;
      }

      console.log(`  [${i + 1}/${characters.length}] ${char.name}: generating [${missingKeys.join(', ')}]...`);
      const res = await imageGenerationService.generateCharacterExpressionSet({
        characterId: char.id,
        name: char.name,
        appearance: char.appearance,
        personality: char.personality,
        tagline: char.tagline,
        categories: char.categories,
        expressions: missingKeys
      });

      const merged = { ...existing, ...res.expressions };
      const stillMissing = missingKeys.filter(k => !merged[k]);
      for (const retryKey of stillMissing) {
        console.log(`    Retrying ${char.name} (${retryKey})...`);
        const single = await imageGenerationService.generateCharacterPortrait({
          characterId: char.id,
          name: char.name,
          appearance: char.appearance,
          personality: char.personality,
          tagline: char.tagline,
          categories: char.categories,
          expression: retryKey,
          seed: res.seed
        });
        if (!single.tiers?.r2) {
          throw new Error(`Expected R2 persistence for ${char.name} (${retryKey}), got tiers=${JSON.stringify(single.tiers)}`);
        }
        merged[retryKey] = single.url;
      }

      for (const exprKey of missingKeys) {
        const url = merged[exprKey];
        const rel = String(url || '').replace(/^\/assets\/expressions\//, '').split('?')[0];
        const r2Obj = await r2StorageService.getObject(`expressions/${rel}`);
        if (!r2Obj?.buffer?.length) {
          throw new Error(`R2 check failed after upload for ${char.name} (${exprKey}) at expressions/${rel}`);
        }
        totalGenerated++;
      }

      char.expressions = merged;
      char.touch();
      await characterRepository.save(char);
      console.log(`  OK [${i + 1}/${characters.length}] ${char.name}: 6/6 expressions saved (${res.provider}/${res.model})`);
    }

    console.log(`\nDone! Generated & verified ${totalGenerated} new expression portraits in Cloudflare R2.`);
  } finally {
    conn.close();
  }
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
