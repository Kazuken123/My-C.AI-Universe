import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '../..');

function collectSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

test('No component or app page pairs bg-accent with text-white', () => {
  const dirs = [
    path.join(FRONTEND_ROOT, 'components'),
    path.join(FRONTEND_ROOT, 'app'),
  ];
  const violations = [];

  for (const dir of dirs) {
    for (const file of collectSourceFiles(dir)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, idx) => {
        if (/\bbg-accent\b(?!\/)/.test(line) && /\btext-white\b/.test(line)) {
          violations.push(`${path.relative(FRONTEND_ROOT, file)}:${idx + 1}`);
        }
      });
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden bg-accent + text-white pairings: ${violations.join(', ')}`
  );
});

test('AccentButton enforces bg-accent text-text-on-accent hover:bg-accent-hover with cn()', async () => {
  const accentButtonSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components/ui/accent-button.tsx'),
    'utf8'
  );
  assert.match(accentButtonSource, /bg-accent text-text-on-accent hover:bg-accent-hover/);
  assert.match(accentButtonSource, /type = 'button'/);

  const { cn } = await import('../../lib/utils.ts');
  const merged = cn(
    'inline-flex items-center justify-center transition-colors disabled:opacity-50',
    'w-full flex gap-2 rounded-xl px-4 py-2.5 text-[11px] font-semibold text-white bg-black',
    'bg-accent text-text-on-accent hover:bg-accent-hover'
  );

  assert.ok(merged.includes('bg-accent'));
  assert.ok(merged.includes('text-text-on-accent'));
  assert.ok(merged.includes('hover:bg-accent-hover'));
  assert.ok(merged.includes('text-[11px]'));
  assert.ok(merged.includes('w-full'));
  assert.ok(!merged.includes('text-white'));
  assert.ok(!merged.includes('bg-black'));
});

test('Sidebar style layers inherit canonical text roles without local overrides', () => {
  const layers = [
    'app/globals.css',
    'styles/base.css',
    'styles/dashboard.css',
    'styles/studio.css',
    'styles/personas.css',
    'styles/chat.css',
    'styles/auth.css',
    'styles/orbit.css',
    'styles/atlas.css',
    'styles/atlas-scene.css',
    'styles/atlas-chat.css',
    'styles/story-studio.css',
    'styles/atlas-typography.css',
    'styles/atlas-discovery-layout.css',
    'styles/atlas-chrome.css',
    'styles/atlas-motion.css',
  ];
  let sidebarRuleCount = 0;
  for (const layer of layers) {
    const css = fs.readFileSync(path.join(FRONTEND_ROOT, layer), 'utf8');
    for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/\.sidebar(?![-\w])/.test(selector)) continue;
      sidebarRuleCount += 1;
      assert.doesNotMatch(declarations, /--text-(?:primary|muted)\s*:/, 'Sidebar rule in ' + layer + ' must inherit canonical text roles');
    }
  }
  assert.ok(sidebarRuleCount > 0, 'Expected actual sidebar style rules');
  const palette = fs.readFileSync(path.join(FRONTEND_ROOT, 'styles/atlas-palette.css'), 'utf8');
  for (const role of ['primary', 'muted']) {
    assert.equal([...palette.matchAll(new RegExp('--text-' + role + '\\s*:', 'g'))].length, 1, 'Expected one canonical --text-' + role + ' role');
  }
});
