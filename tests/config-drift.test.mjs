import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkConfigDrift } from '../scripts/check-config-drift.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

function createAlignedFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'cai-config-drift-'));
  t.after(() => {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  mkdirSync(path.join(root, 'nextjs-frontend'), { recursive: true });
  mkdirSync(path.join(root, 'gemini-relay'), { recursive: true });
  mkdirSync(path.join(root, 'memory-service'), { recursive: true });

  writeFileSync(path.join(root, '.node-version'), '22\n');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'my-c.ai-universe',
    version: '2.8.0',
    engines: { node: '>=22.0.0' },
    devDependencies: { eslint: '^10.16.0' }
  }, null, 2));
  writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({
    name: 'my-c.ai-universe',
    version: '2.8.0',
    packages: { '': { name: 'my-c.ai-universe', version: '2.8.0' } }
  }, null, 2));
  writeFileSync(path.join(root, 'nextjs-frontend', 'package.json'), JSON.stringify({
    name: 'nextjs-frontend',
    scripts: { lint: 'eslint .' },
    engines: { node: '>=22.0.0' },
    devDependencies: { '@types/node': '^22', eslint: '^10.16.0' }
  }, null, 2));
  writeFileSync(path.join(root, 'nextjs-frontend', 'eslint.config.mjs'), 'export default [];\n');
  writeFileSync(path.join(root, 'gemini-relay', 'package.json'), JSON.stringify({
    name: 'gemini-relay',
    engines: { node: '>=22' }
  }, null, 2));
  writeFileSync(path.join(root, '.github', 'workflows', 'ci-cd.yml'), [
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      node_version:',
    "        default: '22'",
    "        options: ['22', '24']",
    'steps:',
    '  - uses: actions/setup-node@v7',
    '    with:',
    '      node-version: ${{ inputs.node_version }}',
    "      node-version-file: '.node-version'"
  ].join('\n'));
  writeFileSync(path.join(root, 'README.md'), [
    '# My C.AI Universe (v2.8.0)',
    '├── memory-service/ # Optional Python Flask 2.3.3 embedding sidecar (localhost:5001)'
  ].join('\n'));
  writeFileSync(path.join(root, 'memory-service', 'requirements.txt'), 'flask==2.3.3\n');

  return root;
}

test('repository passes configuration drift check', () => {
  const result = checkConfigDrift(repoRoot);
  assert.equal(result.ok, true, `Expected no config drift errors, got: ${result.errors.join('; ')}`);
});

test('aligned synthetic fixture passes configuration drift check', t => {
  const root = createAlignedFixture(t);
  const result = checkConfigDrift(root);
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('detects engine, @types/node, CI default, ESLint 8, version, and FastAPI doc drift', t => {
  const root = createAlignedFixture(t);

  writeFileSync(path.join(root, 'nextjs-frontend', 'package.json'), JSON.stringify({
    name: 'nextjs-frontend',
    scripts: { lint: 'next lint' },
    devDependencies: { '@types/node': '^20.17.6', eslint: '^8.57.1' }
  }, null, 2));
  writeFileSync(path.join(root, 'nextjs-frontend', '.eslintrc.json'), '{}\n');
  writeFileSync(path.join(root, '.github', 'workflows', 'ci-cd.yml'), "node-version: ${{ inputs.node_version || '24' }}\n");
  writeFileSync(path.join(root, 'README.md'), '# My C.AI Universe (v2.7.0)\nmemory-service/ FastAPI\n');

  const result = checkConfigDrift(root);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => e.includes('engines.node')));
  assert.ok(result.errors.some(e => e.includes('@types/node')));
  assert.ok(result.errors.some(e => e.includes('node-version-file')));
  assert.ok(result.errors.some(e => e.includes('.eslintrc.json')));
  assert.ok(result.errors.some(e => e.includes('next lint')));
  assert.ok(result.errors.some(e => e.includes('devDependencies.eslint')));
  assert.ok(result.errors.some(e => e.includes('README.md line 1')));
  assert.ok(result.errors.some(e => e.includes('FastAPI')));
});
