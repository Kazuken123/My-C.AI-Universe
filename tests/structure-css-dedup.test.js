import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const CSS_SHIMS = [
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

for (const name of CSS_SHIMS) {
  const css = fs.readFileSync(path.resolve(process.cwd(), `nextjs-frontend/app/${name}.css`), 'utf8');
  const targetCssPath = path.resolve(process.cwd(), `nextjs-frontend/styles/${name}.css`);
  assert.equal(fs.existsSync(targetCssPath), true, `Missing stylesheet nextjs-frontend/styles/${name}.css`);
  assert.equal(
    css.trim(),
    `@import '../styles/${name}.css';`,
    `nextjs-frontend/app/${name}.css must import from ../styles/${name}.css`
  );
}

for (const jsFile of ['ambient-canvas.js', 'loading-bar.js', 'orbit-motion.js', 'universe-scene.js']) {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), `nextjs-frontend/public/js/${jsFile}`)),
    false,
    `nextjs-frontend/public/js/${jsFile} mirror must be deleted`
  );
}

console.log(`✅ [PASS] Single-source CSS shims (${CSS_SHIMS.length}/13) and zero public/js mirrors verified.`);
