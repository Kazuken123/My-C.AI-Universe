import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('RootLayout pre-paint motion bootstrap resolves all 3 motion states + explicit Play override before hydration', () => {
  const layoutSrc = read('nextjs-frontend/app/layout.tsx');
  const scriptMatch = layoutSrc.match(/const MOTION_BOOTSTRAP_SCRIPT\s*=\s*`([^`]+)`/);
  assert.ok(scriptMatch, 'Expected inline MOTION_BOOTSTRAP_SCRIPT in app/layout.tsx');
  assert.match(layoutSrc, /import '\.\/atlas-motion\.css';/);

  const runBootstrap = ({ stored = null, osReduce = false }) => {
    const documentElement = { dataset: {} };
    const sandbox = {
      localStorage: {
        getItem: (key) => (key === 'ambient_motion_disabled' ? stored : null),
      },
      document: { documentElement },
      window: {
        matchMedia: (q) => ({
          matches: q === '(prefers-reduced-motion: reduce)' ? osReduce : false,
        }),
      },
    };
    vm.runInNewContext(scriptMatch[1], sandbox);
    return documentElement.dataset.orbitMotion;
  };

  // 1. Ordinary motion: OS normal, no override -> running
  assert.equal(runBootstrap({ stored: null, osReduce: false }), 'running');
  // 2. Saved in-app Pause with OS normal -> paused (zero first-frame flash)
  assert.equal(runBootstrap({ stored: 'true', osReduce: false }), 'paused');
  // 3. Clean profile with OS Reduce (no override) -> paused (zero first-frame flash)
  assert.equal(runBootstrap({ stored: null, osReduce: true }), 'paused');
  // 4. Explicit Play override with OS Reduce -> running (manual Play wins over OS)
  assert.equal(runBootstrap({ stored: 'false', osReduce: true }), 'running');
});

test('atlas-motion.css enforces paused and OS-reduced motion without breaking explicit Play override', () => {
  const motionCss = read('nextjs-frontend/styles/atlas-motion.css');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');
  const chatCss = read('nextjs-frontend/styles/atlas-chat.css');

  assert.match(motionCss, /\[data-orbit-motion="paused"\][\s\S]*animation:\s*none\s*!important;/);
  assert.match(motionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*:root:not\(\[data-orbit-motion="running"\]\)/);
  assert.match(motionCss, /\[data-enter-dir\]/);
  assert.match(motionCss, /\[data-leave-dir\]/);

  // Ensure atlas.css and atlas-chat.css do not contain unguarded prefers-reduced-motion blocks that defeat explicit Play
  const checkGuardedMedia = (css, label) => {
    const matches = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/g)];
    for (const [, block] of matches) {
      assert.match(
        block,
        /:root:not\(\[data-orbit-motion="running"\]\)/,
        `${label} prefers-reduced-motion block must scope under :root:not([data-orbit-motion="running"])`
      );
    }
  };
  checkGuardedMedia(atlasCss, 'atlas.css');
  checkGuardedMedia(chatCss, 'atlas-chat.css');
});

test('Space Atlas ink-blue & warm-ivory palette tokens are unified across globals, base, and orbit CSS', () => {
  for (const rel of [
    'nextjs-frontend/app/globals.css',
    'nextjs-frontend/styles/base.css',
    'nextjs-frontend/styles/orbit.css',
  ]) {
    const css = read(rel);
    assert.match(css, /--bg-canvas:\s*#0a101b;/, `${rel} must use Space Atlas #0a101b canvas`);
    assert.match(css, /--bg-core:\s*#111b29;/, `${rel} must use Space Atlas #111b29 core surface`);
    assert.match(css, /--text-primary:\s*#f4efe4;/, `${rel} must use Space Atlas #f4efe4 warm ivory text`);
    assert.match(css, /--accent:\s*#dfb66f;/, `${rel} must use Space Atlas #dfb66f accretion-brass accent`);
    assert.doesNotMatch(css, /#c8b5ef|#c084fc|#a855f7|200,\s*181,\s*239/i, `${rel} must not contain deprecated purple accent tokens`);
    assert.match(css, /--focus-ring-outer:\s*#f4efe4;/, `${rel} must use unified #f4efe4 focus ring`);
  }
});
