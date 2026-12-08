import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const cropperPath = path.resolve(process.cwd(), 'nextjs-frontend/components/profile/avatar-uploader.tsx');
const content = fs.readFileSync(cropperPath, 'utf8');

// 1. Canvas crop renders offscreen at bounded targetSize = 400
assert.equal(
  content.includes('const targetSize = 400;'),
  true,
  'AvatarUploader must resize cropped avatars to a bounded 400x400 canvas'
);

// 2. Compresses exported cropped payload instead of raw uncompressed bitmap
assert.equal(
  content.includes("offscreen.toDataURL('image/jpeg', 0.92)"),
  true,
  'AvatarUploader must compress cropped output payload via JPEG quality 0.92'
);

console.log('✅ [PASS] OPT-04: Next.js AvatarUploader bounded canvas and compressed output verified.');
