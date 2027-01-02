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

test('Space Atlas graphite/jade roles have one canonical source without old route palette overrides', () => {
  const palette = read('nextjs-frontend/styles/atlas-palette.css');
  const roles = Object.fromEntries([...palette.matchAll(/^\s*(--[\w-]+):\s*(#[\da-f]{6});/gm)].map(m=>[m[1],m[2]]));
  assert.equal(roles['--bg-canvas'], '#121212');
  assert.equal(roles['--accent'], '#8bd3c2');
  // Untinted neutrals keep the one action accent distinct, even beside authored artwork.
  for (const [role, hex] of Object.entries(roles)) if (/^--bg-|^--text-(primary|secondary|muted|faint)$|^--border-(hairline|subtle|strong)$|^--user-bubble$|^--ai-bubble$/.test(role)) assert.equal(hex.slice(1,3),hex.slice(3,5), `${role} is neutral`), assert.equal(hex.slice(3,5),hex.slice(5,7), `${role} is neutral`);
  assert.match(palette, /--bg-canvas-mesh:\s*none;/);
  assert.match(palette, /--accent-secondary:\s*var\(--accent\);/);
  assert.match(palette, /--border-control:\s*var\(--border-strong\);/);
  assert.match(palette, /--focus-ring-glow:\s*transparent;/);
  for (const name of ['base','orbit','atlas','atlas-chat']) assert.doesNotMatch(read(`nextjs-frontend/styles/${name}.css`), /rgba\(\s*(?:255,\s*165,\s*130|233,\s*200,\s*162|17,\s*27,\s*41|11,\s*18,\s*30|13,\s*21,\s*35)\s*,/, `legacy tint ${name}`);
  for (const rel of ['nextjs-frontend/app/globals.css','nextjs-frontend/styles/base.css','nextjs-frontend/styles/orbit.css']) {
    const css=read(rel);
    for (const role of Object.keys(roles)) assert.doesNotMatch(css, new RegExp('^\\s*'+role+':', 'm'), `${rel} duplicates ${role}`);
    assert.doesNotMatch(css, /#c8b5ef|#c084fc|#a855f7|200,\s*181,\s*239|#dfb66f|#f4efe4/i);
  }
  const layout=read('nextjs-frontend/app/layout.tsx');
  assert.ok(layout.indexOf("import '../styles/atlas-palette.css';") >= 0);
  assert.match(layout, /themeColor: '#121212'/);
  function lum(hex) { const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4); return c[0]*.2126+c[1]*.7152+c[2]*.0722; }
  const contrast=(a,b)=>{const x=lum(roles[a]),y=lum(roles[b]);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  for (const surface of ['--bg-canvas','--bg-core','--bg-core-elevated','--bg-card-hover','--bg-input','--user-bubble','--ai-bubble']) {
    for (const fg of ['--text-primary','--text-secondary','--text-muted','--accent','--success','--warning','--danger']) assert.ok(contrast(fg,surface)>=4.5, `${fg} on ${surface}`);
    assert.ok(contrast('--border-strong',surface)>=3, `control on ${surface}`);
    assert.ok(contrast('--focus-ring-outer',surface)>=3, `focus on ${surface}`);
    assert.ok(contrast('--accent-border',surface)>=3, `selected border on ${surface}`);
  }
  for (const accent of ['--accent','--accent-hover']) assert.ok(contrast('--text-on-accent',accent)>=4.5);
});
