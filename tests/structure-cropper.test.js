import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const cropperPath = path.resolve(process.cwd(), 'nextjs-frontend/components/profile/avatar-uploader.tsx');
const content = fs.readFileSync(cropperPath, 'utf8');

assert.equal(
  content.includes('onAvatarChange: (newAvatarUrl: string) => void;'),
  true,
  'AvatarUploader must accept an injected onAvatarChange callback prop'
);

assert.equal(
  content.includes('const uploadRes = await api.uploadAvatar(dataUrl);'),
  true,
  'AvatarUploader must upload cropped avatar via api.uploadAvatar'
);

assert.equal(
  content.includes('onAvatarChange(finalAvatarUrl);'),
  true,
  'AvatarUploader must emit the finalized avatar URL through onAvatarChange'
);

console.log('✅ [PASS] STRUCTURE-CROPPER: Next.js AvatarUploader callback injection contract verified.');
