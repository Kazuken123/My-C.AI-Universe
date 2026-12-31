import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkArchitecture, isAllowedDependency } from '../scripts/check-architecture.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

function makeFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'cai-arch-fixture-'));
  t.after(() => {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

function writeFile(root, relPath, content) {
  const full = path.join(root, relPath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

test('clean repository passes checkArchitecture across all subsystems with expected ratchet allowlist', () => {
  const report = checkArchitecture(repoRoot);
  assert.equal(report.ok, true, JSON.stringify({
    cycles: report.cycles,
    missingTargets: report.missingTargets,
    layerViolations: report.layerViolations,
    staleAllowlist: report.staleAllowlist
  }, null, 2));
  assert.ok(report.moduleCount > 150, `Expected >150 modules across all subsystems, got ${report.moduleCount}`);
  assert.equal(report.allowlistedViolations.length, 7);
  assert.equal(report.staleAllowlist.length, 0);
});

test('ratchet fails on unlisted controller -> repository import and on stale allowlist entry', t => {
  const root = makeFixture(t);
  writeFile(root, 'backend/repositories/index.js', 'export const repo = {};\n');
  writeFile(root, 'backend/controllers/legacy.controller.js', "import { repo } from '../repositories/index.js';\nexport const x = repo;\n");
  writeFile(root, 'backend/controllers/new.controller.js', "import { repo } from '../repositories/index.js';\nexport const y = repo;\n");
  writeFile(root, 'scripts/architecture-allowlist.json', JSON.stringify({
    edges: [
      { from: 'backend/controllers/legacy.controller.js', to: 'backend/repositories/index.js' }
    ]
  }));

  const withUnlisted = checkArchitecture(root);
  assert.equal(withUnlisted.ok, false);
  assert.equal(withUnlisted.layerViolations.length, 1);
  assert.match(withUnlisted.layerViolations[0], /new\.controller\.js/);
  assert.equal(withUnlisted.staleAllowlist.length, 0);

  // Removing the unlisted violation makes it pass with the 1 allowlisted legacy edge.
  writeFile(root, 'backend/controllers/new.controller.js', 'export const y = 1;\n');
  const cleanWithLegacy = checkArchitecture(root);
  assert.equal(cleanWithLegacy.ok, true);
  assert.equal(cleanWithLegacy.allowlistedViolations.length, 1);

  // Refactoring the legacy controller without removing its allowlist entry fails as stale.
  writeFile(root, 'backend/controllers/legacy.controller.js', 'export const x = 1;\n');
  const withStale = checkArchitecture(root);
  assert.equal(withStale.ok, false);
  assert.equal(withStale.layerViolations.length, 0);
  assert.equal(withStale.staleAllowlist.length, 1);
  assert.match(
    withStale.staleAllowlist[0],
    /backend\/controllers\/legacy\.controller\.js -> backend\/repositories\/index\.js/
  );
});

test('enforces route, middleware, gemini-relay, and nextjs-frontend boundary rules and @/ aliases', t => {
  const root = makeFixture(t);
  writeFile(root, 'backend/services/sample.service.js', 'export const svc = 1;\n');
  writeFile(root, 'backend/repositories/index.js', 'export const repo = 1;\n');
  writeFile(root, 'backend/routes/bad.route.js', "import { svc } from '../services/sample.service.js';\nexport default svc;\n");
  writeFile(root, 'backend/middlewares/bad.js', "import { repo } from '../repositories/index.js';\nexport default repo;\n");
  writeFile(root, 'gemini-relay/lib/bad.js', "import { svc } from '../../backend/services/sample.service.js';\nexport default svc;\n");
  writeFile(root, 'nextjs-frontend/lib/utils.ts', 'export const ok = true;\n');
  writeFile(root, 'nextjs-frontend/components/ok.tsx', "import { ok } from '@/lib/utils';\nexport const C = () => ok;\n");
  writeFile(root, 'nextjs-frontend/components/bad.tsx', "import { svc } from '../../backend/services/sample.service.js';\nexport const B = () => svc;\n");

  const report = checkArchitecture(root, { allowlist: [] });
  assert.equal(report.ok, false);
  assert.equal(report.missingTargets.length, 0);
  assert.equal(report.layerViolations.length, 4);
  assert.ok(report.layerViolations.some(v => v.includes('backend/routes/bad.route.js')));
  assert.ok(report.layerViolations.some(v => v.includes('backend/middlewares/bad.js')));
  assert.ok(report.layerViolations.some(v => v.includes('gemini-relay/lib/bad.js')));
  assert.ok(report.layerViolations.some(v => v.includes('nextjs-frontend/components/bad.tsx')));

  assert.equal(isAllowedDependency('nextjs-frontend/components/ok.tsx', 'nextjs-frontend/lib/utils.ts'), null);
  assert.equal(isAllowedDependency('nextjs-frontend/components/ok.tsx', 'shared/domain/ui-helpers.js'), null);
  assert.ok(isAllowedDependency('nextjs-frontend/components/bad.tsx', 'gemini-relay/lib/relay.js'));
});

test('backend/routes/response-lab.route.js has zero service.repo calls', () => {
  const routeSource = readFileSync(path.join(repoRoot, 'backend/routes/response-lab.route.js'), 'utf8');
  assert.equal(routeSource.includes('service.repo'), false);
});

test('root ESLint rejects browser globals in backend/ and gemini-relay/', () => {
  const eslintBin = path.join(repoRoot, 'node_modules', '.bin', 'eslint');
  for (const virtualFile of ['backend/controllers/probe.js', 'gemini-relay/lib/probe.js']) {
    const res = spawnSync(eslintBin, ['--stdin', '--stdin-filename', virtualFile], {
      cwd: repoRoot,
      input: 'export const probe = () => window.location.href + document.title;\n',
      encoding: 'utf8',
      timeout: 15_000
    });
    assert.notEqual(res.status, 0, `Expected ESLint to reject browser globals in ${virtualFile}`);
    assert.match(res.stdout + res.stderr, /'window' is not defined/);
    assert.match(res.stdout + res.stderr, /'document' is not defined/);
  }
});
