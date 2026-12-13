import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminController } from '../backend/controllers/admin.controller.js';

const adminSource = fs.readFileSync(
  path.resolve(process.cwd(), 'backend/controllers/admin.controller.js'),
  'utf8'
);
const cropperSource = fs.readFileSync(
  path.resolve(process.cwd(), 'nextjs-frontend/components/profile/avatar-uploader.tsx'),
  'utf8'
);

// 1. Reuse #collectRateLimiterStats in getRateLimitStatus
const rateLimitMethodMatch = adminSource.match(/getRateLimitStatus\(_req,\s*res\)\s*\{[\s\S]*?\n {2}\}/);
assert.notEqual(rateLimitMethodMatch, null);
assert.equal(
  rateLimitMethodMatch[0].includes('this.#collectRateLimiterStats()'),
  true,
  'getRateLimitStatus must reuse this.#collectRateLimiterStats()'
);

// Runtime verification of getRateLimitStatus
let statusPayload = null;
const mockRes = {
  status(code) { this.statusCode = code; return this; },
  json(data) { statusPayload = data; return this; }
};
adminController.getRateLimitStatus({}, mockRes);
assert.equal(typeof statusPayload.global, 'object');
assert.equal(typeof statusPayload.auth, 'object');
assert.equal(typeof statusPayload.sensitiveAi, 'object');

// 2. Ensure Next.js AvatarUploader resets cropper state on close and enforces 10MB file size guard
assert.equal(
  cropperSource.includes('resetCropper()'),
  true,
  'AvatarUploader must reset cropper state when closing or reloading'
);
assert.equal(
  cropperSource.includes('file.size > 10 * 1024 * 1024'),
  true,
  'AvatarUploader.processFile must reject oversized image files before reading'
);

console.log('✅ [PASS] DELTA-01: AdminController and Next.js AvatarUploader lifecycle checks passed.');
