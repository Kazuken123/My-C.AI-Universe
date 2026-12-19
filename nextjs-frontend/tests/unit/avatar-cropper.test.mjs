import test from 'node:test';
import assert from 'node:assert/strict';

test('PRESET_AVATARS roster and isImageUrl classification', async () => {
  const { PRESET_AVATARS } = await import('../../types/auth.ts');
  const { isImageUrl } = await import('../../lib/avatar-cropper.ts');

  assert.equal(PRESET_AVATARS.length, 8);
  const expectedPresets = ['👤', '🚀', '🌟', '🛡️', '⚔️', '🎭', '🧙', '🐺'];
  assert.deepEqual([...PRESET_AVATARS], expectedPresets);

  // Emojis MUST evaluate to false (rendering glyph span, not broken <img> tag)
  for (const emoji of PRESET_AVATARS) {
    assert.equal(isImageUrl(emoji), false, `Emoji "${emoji}" must not be treated as an image URL`);
  }
  assert.equal(isImageUrl(''), false);
  assert.equal(isImageUrl(null), false);
  assert.equal(isImageUrl(undefined), false);

  // Real image paths / data URLs MUST evaluate to true
  assert.equal(isImageUrl('/assets/avatars/avatar_123.jpg'), true);
  assert.equal(isImageUrl('https://cdn.example.com/avatar.png'), true);
  assert.equal(isImageUrl('http://localhost:3000/avatar.webp'), true);
  assert.equal(isImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
});

test('computeAvatarCropMetrics covers crop circle across all 90-degree rotations', async () => {
  const { computeAvatarCropMetrics } = await import('../../lib/avatar-cropper.ts');

  const canvasWidth = 360;
  const targetSize = 400;
  const originalWidth = 800;
  const originalHeight = 600;

  for (const rotation of [0, 90, 180, 270]) {
    const metrics = computeAvatarCropMetrics(
      canvasWidth,
      targetSize,
      originalWidth,
      originalHeight,
      rotation
    );

    assert.ok(metrics.scaleToTarget > 1, 'Target scale should properly upscale crop circle to 400px');
    assert.ok(metrics.baseScale > 0, `Base scale must be positive for rotation ${rotation}`);
    assert.ok(
      metrics.imgWidth * metrics.baseScale >= metrics.minSide - 0.001,
      `Width must cover crop circle for rotation ${rotation}`
    );
    assert.ok(
      metrics.imgHeight * metrics.baseScale >= metrics.minSide - 0.001,
      `Height must cover crop circle for rotation ${rotation}`
    );
  }
});
