import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const componentPath = path.resolve(
  __dirname,
  '../../components/characters/studio/synthesis-accelerators.tsx'
);

test('SynthesisAccelerators constrains both DoubleBezel grid tracks with min-w-0', () => {
  const source = fs.readFileSync(componentPath, 'utf8');
  const doubleBezelMatches = source.match(/<DoubleBezel\b[^>]*>/g) ?? [];
  assert.equal(doubleBezelMatches.length, 2, 'expected two DoubleBezel synthesis cards');
  for (const tag of doubleBezelMatches) {
    assert.match(tag, /className="[^"]*\bmin-w-0\b[^"]*"/, `expected min-w-0 on ${tag}`);
  }
});

test('SynthesisAccelerators stacks rows below sm and shrinks inputs without clipping controls', () => {
  const source = fs.readFileSync(componentPath, 'utf8');

  const rowMatches = source.match(/className="flex flex-col sm:flex-row gap-2"/g) ?? [];
  assert.equal(rowMatches.length, 2, 'expected both synthesis rows to use flex-col sm:flex-row gap-2');

  const inputClassMatches = [...source.matchAll(/<input[\s\S]*?className="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(inputClassMatches.length, 2, 'expected two synthesis input elements');
  for (const classes of inputClassMatches) {
    assert.match(classes, /\bflex-1\b/);
    assert.match(classes, /\bmin-w-0\b/);
    assert.match(classes, /\bw-full\b/);
  }

  const actionButtonMatches = [
    ...source.matchAll(/<(AccentButton|button)\b[\s\S]*?className="([^"]+)"/g),
  ];
  assert.equal(actionButtonMatches.length, 2, 'expected two synthesis action buttons');
  const accentButtonSource = fs.readFileSync(
    path.resolve(__dirname, '../../components/ui/accent-button.tsx'),
    'utf8'
  );
  for (const [, tagName, classes] of actionButtonMatches) {
    assert.match(classes, /\bshrink-0\b/);
    assert.match(classes, /\bw-full\b/);
    assert.match(classes, /\bsm:w-auto\b/);
    if (tagName === 'AccentButton') {
      assert.match(accentButtonSource, /\bjustify-center\b/);
    } else {
      assert.match(classes, /\bjustify-center\b/);
    }
  }

  assert.doesNotMatch(
    source,
    /\boverflow-hidden\b/,
    'must not hide overflow with overflow-hidden (WCAG Failure F102)'
  );
});
