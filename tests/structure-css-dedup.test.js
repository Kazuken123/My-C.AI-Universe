import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REMOVED_APP_SHIMS = [
  'admin',
  'auth',
  'cropper',
  'base',
  'chat',
  'atlas',
  'atlas-chat',
  'atlas-scene',
  'dashboard',
  'orbit',
  'personas',
  'response-lab',
  'story-studio',
  'studio',
  'styles',
];

const REMOVED_DEAD_STYLES = ['voice-picker', 'cropper', 'styles'];

const ACTIVE_GLOBAL_STYLES = [
  'base',
  'dashboard',
  'studio',
  'personas',
  'chat',
  'auth',
  'orbit',
  'atlas',
  'atlas-scene',
  'atlas-chat',
  'story-studio',
];

for (const name of REMOVED_APP_SHIMS) {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), `nextjs-frontend/app/${name}.css`)),
    false,
    `nextjs-frontend/app/${name}.css forwarding shim must be deleted`
  );
}

for (const name of REMOVED_DEAD_STYLES) {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), `nextjs-frontend/styles/${name}.css`)),
    false,
    `nextjs-frontend/styles/${name}.css unimported stylesheet must be deleted`
  );
}

const layoutSrc = fs.readFileSync(path.resolve(process.cwd(), 'nextjs-frontend/app/layout.tsx'), 'utf8');
for (const name of ACTIVE_GLOBAL_STYLES) {
  const targetCssPath = path.resolve(process.cwd(), `nextjs-frontend/styles/${name}.css`);
  assert.equal(fs.existsSync(targetCssPath), true, `Missing stylesheet nextjs-frontend/styles/${name}.css`);
  assert.ok(
    layoutSrc.includes(`../styles/${name}.css`),
    `nextjs-frontend/app/layout.tsx must import ../styles/${name}.css directly`
  );
}

for (const jsFile of ['ambient-canvas.js', 'loading-bar.js', 'orbit-motion.js', 'universe-scene.js']) {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), `nextjs-frontend/public/js/${jsFile}`)),
    false,
    `nextjs-frontend/public/js/${jsFile} mirror must be deleted`
  );
}

console.log(`✅ [PASS] Direct styles/ imports (${ACTIVE_GLOBAL_STYLES.length}), zero app/*.css shims, zero dead stylesheets, and zero public/js mirrors verified.`);
