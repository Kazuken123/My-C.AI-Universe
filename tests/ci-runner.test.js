import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestEnvironment, discoverTests, parseArgs, runTestFile, runTests, selectTests } from '../scripts/run-tests.js';
import { computeE2ESummary } from './e2e/runner.js';
import { runTier1Tests } from './e2e/tier1-feature-coverage.test.js';
import { runTier2Tests } from './e2e/tier2-boundary-cases.test.js';
import { runTier3Tests } from './e2e/tier3-cross-feature.test.js';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'cai-runner-fixture-'));
  mkdirSync(path.join(root, 'tests'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('cai-runner-fixture-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

test('discovers JS and MJS regressions while excluding manual/live scripts', t => {
  const root = fixture(t);
  for (const name of ['a.test.js', 'b.test.mjs', 'api.test.js', 'live-character-validation.js', 'proxy-empirical.mjs']) {
    writeFileSync(path.join(root, 'tests', name), '');
  }
  assert.equal(discoverTests(root).length, 3);
  assert.equal(discoverTests(root, 'unit').length, 2);
  assert.deepEqual(discoverTests(root, 'api'), [path.join('tests', 'api.test.js')]);
  assert.throws(() => discoverTests(root, 'typo'), /Unknown test group/);
});

test('replaces developer credentials, dotenv paths, and database paths', () => {
  const env = createTestEnvironment('/isolated-test', {
    NODE_ENV: 'production', SQLITE_PATH: '/important.sqlite',
    TURSO_DATABASE_URL: 'libsql://real', GEMINI_API_KEY: 'real-key',
    SMTP_PASS: 'real-password', DOTENV_CONFIG_PATH: '/real.env',
    TEST_BASE_URL: 'https://live.example', NODE_OPTIONS: '--import=real.js'
  });
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.PORT, '0');
  for (const key of ['TURSO_DATABASE_URL', 'GEMINI_API_KEY', 'SMTP_PASS', 'TEST_BASE_URL', 'NODE_OPTIONS']) {
    assert.equal(env[key], '');
  }
  assert.equal(env.SQLITE_PATH, path.join('/isolated-test', 'universe.sqlite'));
  assert.equal(env.DOTENV_CONFIG_PATH, path.join('/isolated-test', 'unused.env'));
});

test('gives each child a separate directory and removes it after execution', async t => {
  const root = fixture(t);
  const file = path.join('tests', 'environment.test.mjs');
  writeFileSync(path.join(root, file), 'console.log(process.env.DATA_DIR);');
  const first = await runTestFile(file, { root });
  const second = await runTestFile(file, { root });
  assert.equal(first.passed, true);
  assert.equal(second.passed, true);
  assert.notEqual(first.stdout.trim(), second.stdout.trim());
  assert.equal(existsSync(first.stdout.trim()), false);
  assert.equal(existsSync(second.stdout.trim()), false);
});

test('reports a nonzero child exit as a failure and continues the suite', async t => {
  const root = fixture(t);
  writeFileSync(path.join(root, 'tests', 'a.test.mjs'), 'process.exitCode = 7;');
  writeFileSync(path.join(root, 'tests', 'b.test.mjs'), 'console.log("ran after failure");');
  const reportPath = path.join('reports', 'results.json');
  const result = await runTests({ root, reportPath, quiet: true, concurrency: 2 });
  assert.equal(result.total, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.passed, 1);
  assert.equal(result.results[0].status, 7);
  const report = JSON.parse(readFileSync(path.join(root, reportPath), 'utf8'));
  assert.equal(report.failed, 1);
  assert.equal(report.results[1].passed, true);
  assert.equal(report.results[0].stdout, undefined);
});

test('a stalled test is terminated and reported as failed', async t => {
  const root = fixture(t);
  writeFileSync(path.join(root, 'tests', 'hang.test.mjs'), 'setInterval(() => {}, 1000);');
  const result = await runTestFile(path.join('tests', 'hang.test.mjs'), { root, timeout: 500 });
  assert.equal(result.passed, false);
  assert.match(result.error, /ETIMEDOUT/);
});

test('an empty suite cannot produce a passing report', async t => {
  await assert.rejects(() => runTests({ root: fixture(t) }), /No tests found/);
});

test('schedules test files concurrently with bounded worker pool and deterministic result order', async t => {
  const root = fixture(t);
  const markerDir = path.join(root, 'markers');
  mkdirSync(markerDir);

  // Two files that rendezvous via filesystem markers: if run sequentially, the first would time out.
  const workerScript = (name, peer) => `
    import { existsSync, writeFileSync } from 'node:fs';
    import path from 'node:path';
    const dir = ${JSON.stringify(markerDir)};
    writeFileSync(path.join(dir, ${JSON.stringify(name)}), String(process.pid));
    const deadline = Date.now() + 5000;
    while (!existsSync(path.join(dir, ${JSON.stringify(peer)}))) {
      if (Date.now() > deadline) {
        console.error('Peer did not run concurrently');
        process.exit(2);
      }
      await new Promise((r) => setTimeout(r, 15));
    }
  `;

  writeFileSync(path.join(root, 'tests', '01-alpha.test.mjs'), workerScript('alpha', 'beta'));
  writeFileSync(path.join(root, 'tests', '02-beta.test.mjs'), workerScript('beta', 'alpha'));
  writeFileSync(path.join(root, 'tests', '03-gamma.test.mjs'), 'console.log("gamma");');

  const summary = await runTests({ root, quiet: true, concurrency: 2 });
  assert.equal(summary.concurrency, 2);
  assert.equal(summary.total, 3);
  assert.equal(summary.passed, 3);
  assert.equal(summary.failed, 0);
  assert.deepEqual(
    summary.results.map((r) => r.file),
    [
      path.join('tests', '01-alpha.test.mjs'),
      path.join('tests', '02-beta.test.mjs'),
      path.join('tests', '03-gamma.test.mjs')
    ]
  );
});

test('collects V8 line coverage across child processes and enforces minimum thresholds', async t => {
  const root = fixture(t);
  mkdirSync(path.join(root, 'backend'));
  writeFileSync(
    path.join(root, 'backend', 'sample.js'),
    [
      'export function halfCovered(flag) {',
      '  if (flag) {',
      '    const a = 1;',
      '    const b = 2;',
      '    return a + b;',
      '  }',
      '  const c = 10;',
      '  const d = 20;',
      '  const e = 30;',
      '  return c + d + e;',
      '}',
      ''
    ].join('\n')
  );
  writeFileSync(
    path.join(root, 'tests', 'cov.test.mjs'),
    `import assert from 'node:assert/strict';\nimport { halfCovered } from '../backend/sample.js';\nassert.equal(halfCovered(true), 3);\n`
  );

  const passing = await runTests({
    root,
    quiet: true,
    coverage: true,
    minLineCoverage: 40
  });
  assert.equal(passing.failed, 0);
  assert.ok(passing.coverage);
  assert.equal(passing.coverage.files, 1);
  assert.ok(passing.coverage.linePct >= 40 && passing.coverage.linePct < 95, `Unexpected linePct=${passing.coverage.linePct}`);
  assert.equal(passing.coverage.passed, true);

  const failing = await runTests({
    root,
    quiet: true,
    coverage: true,
    minLineCoverage: 95
  });
  assert.equal(failing.failed, 0);
  assert.equal(failing.coverage.passed, false);
});

test('computeE2ESummary reports exact pass percentages for passing, failing, and empty runs', () => {
  const allPass = computeE2ESummary({ passed: 20, failed: 0, durationMs: 1250 });
  assert.equal(allPass.totalCount, 20);
  assert.equal(allPass.passRate, '100.0');
  assert.equal(allPass.ok, true);

  const partial = computeE2ESummary({ passed: 3, failed: 1, skipped: 4, durationMs: 2500 });
  assert.equal(partial.totalCount, 4);
  assert.equal(partial.passRate, '75.0');
  assert.equal(partial.skipped, 4);
  assert.equal(partial.ok, false);

  const empty = computeE2ESummary({ passed: 0, failed: 0, durationMs: 10 });
  assert.equal(empty.totalCount, 0);
  assert.equal(empty.passRate, '0.0');
  assert.equal(empty.ok, false);
});

test('simulated setup failure in E2E Tiers 1-3 skips dependent assertions cleanly without cascading failures', async () => {
  const failingSetupRequest = async (endpoint) => {
    if (endpoint === '/api/health') return { ok: true, status: 200, data: { status: 'ok', database: 'sqlite' } };
    if (endpoint === '/api/system/ping') return { ok: true, status: 200, data: { status: 'ok', version: 'test' } };
    if (endpoint.startsWith('/api/characters')) return { ok: true, status: 200, data: [{ id: 'c1' }] };
    if (endpoint === '/api/auth/register') return { ok: false, status: 500, data: { error: 'simulated setup failure' } };
    throw new Error(`Dependent endpoint should not have been invoked: ${endpoint}`);
  };
  const noopCleanup = async () => {};

  const t1 = await runTier1Tests({ request: failingSetupRequest, cleanup: noopCleanup });
  assert.equal(t1.failed, 1, 'Only registration setup should fail in Tier 1');
  assert.ok(t1.skipped >= 10, `Expected dependent Tier 1 tests to be skipped, got ${t1.skipped}`);

  const t2 = await runTier2Tests({
    request: async (endpoint, opts) => {
      if (endpoint === '/api/auth/register' && opts?.body?.username?.startsWith('spec_bva_')) {
        return { ok: false, status: 500, data: { error: 'simulated setup failure' } };
      }
      if (endpoint === '/api/auth/register') {
        return { ok: false, status: 400, data: { error: 'validation error' } };
      }
      throw new Error(`Dependent endpoint should not have been invoked: ${endpoint}`);
    },
    cleanup: noopCleanup
  });
  assert.equal(t2.failed, 1, 'Only fixture registration should fail in Tier 2');
  assert.ok(t2.skipped >= 10, `Expected dependent Tier 2 tests to be skipped, got ${t2.skipped}`);

  const t3 = await runTier3Tests({ request: failingSetupRequest, cleanup: noopCleanup });
  assert.equal(t3.failed, 1, 'Only T3-INT-01 registration should fail in Tier 3');
  assert.equal(t3.skipped, 7, 'All 7 dependent Tier 3 interactions should be skipped');
});

test('EBAP-03: scripts/check-syntax.js includes all packages while skipping gitignored scripts/eval/results artifacts', async t => {
  const { fileURLToPath } = await import('node:url');
  const { collectSyntaxFiles, runSyntaxCheck } = await import('../scripts/check-syntax.js');
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));

  const root = fixture(t);
  mkdirSync(path.join(root, 'scripts', 'eval', 'results', 'run-1'), { recursive: true });
  mkdirSync(path.join(root, 'gemini-relay', 'api'), { recursive: true });
  mkdirSync(path.join(root, 'cloud_training'), { recursive: true });
  mkdirSync(path.join(root, 'nextjs-frontend', 'tests', 'unit'), { recursive: true });
  writeFileSync(path.join(root, 'scripts', 'valid.mjs'), 'export const ok = 1;\n');
  writeFileSync(path.join(root, 'gemini-relay', 'api', 'relay.js'), 'export const relay = true;\n');
  writeFileSync(path.join(root, 'cloud_training', 'prepare.js'), 'export const train = true;\n');
  writeFileSync(path.join(root, 'nextjs-frontend', 'tests', 'unit', 'sample.test.mjs'), 'export const sample = true;\n');
  writeFileSync(path.join(root, 'scripts', 'eval', 'results', 'run-1', 'broken-artifact.mjs'), 'const x = "unterminated;\n');

  const collected = collectSyntaxFiles(root);
  assert.deepEqual(collected, [
    path.join('gemini-relay', 'api', 'relay.js'),
    path.join('cloud_training', 'prepare.js'),
    path.join('nextjs-frontend', 'tests', 'unit', 'sample.test.mjs'),
    path.join('scripts', 'valid.mjs'),
  ]);

  const checkResult = runSyntaxCheck(root);
  assert.equal(checkResult.checked, 4);
  assert.equal(checkResult.failures, 0);

  const repoFiles = collectSyntaxFiles(repoRoot);
  assert.equal(
    repoFiles.some(f => path.normalize(f).startsWith(path.normalize('scripts/eval/results'))),
    false
  );
  assert.equal(
    repoFiles.some(f => path.normalize(f).startsWith(path.normalize('gemini-relay/'))),
    true
  );
  assert.equal(
    repoFiles.some(f => path.normalize(f).startsWith(path.normalize('cloud_training/'))),
    true
  );
  assert.equal(
    repoFiles.some(f => path.normalize(f).startsWith(path.normalize('nextjs-frontend/tests/'))),
    true
  );
});

test('targeted test runner parses file paths and --filter options and validates against discoverTests', async t => {
  const root = fixture(t);
  for (const name of ['alpha.test.mjs', 'beta-lab.test.mjs', 'gamma-lab.test.js', 'api.test.js']) {
    writeFileSync(path.join(root, 'tests', name), 'console.log("ok");');
  }

  assert.deepEqual(parseArgs(['tests/alpha.test.mjs']), {
    group: 'all',
    list: false,
    filter: '',
    files: ['tests/alpha.test.mjs']
  });
  assert.deepEqual(parseArgs(['--unit', '--filter', 'lab']), {
    group: 'unit',
    list: false,
    filter: 'lab',
    files: []
  });
  assert.deepEqual(parseArgs(['--list', '--filter=lab']), {
    group: 'all',
    list: true,
    filter: 'lab',
    files: []
  });
  assert.throws(() => parseArgs(['--unit', '--api']), /Cannot combine --unit and --api/);
  assert.throws(() => parseArgs(['--filter']), /--filter requires a pattern/);
  assert.throws(() => parseArgs(['--unknown']), /Unknown option/);

  assert.deepEqual(
    selectTests({ root, files: ['./tests/alpha.test.mjs', 'tests/beta-lab.test.mjs'] }),
    [path.join('tests', 'alpha.test.mjs'), path.join('tests', 'beta-lab.test.mjs')]
  );
  assert.deepEqual(
    selectTests({ root, filter: 'lab' }),
    [path.join('tests', 'beta-lab.test.mjs'), path.join('tests', 'gamma-lab.test.js')]
  );
  assert.throws(
    () => selectTests({ root, files: ['tests/does-not-exist.test.mjs'] }),
    /Unknown or undiscovered test file/
  );

  const summary = await runTests({ root, files: ['tests/alpha.test.mjs'], quiet: true });
  assert.equal(summary.total, 1);
  assert.equal(summary.passed, 1);
  assert.equal(summary.failed, 0);
});

test('dev-setup ensureEnvFile creates .env with NODE_ENV=development and preserves existing .env', async t => {
  const { ensureEnvFile } = await import('../scripts/dev-setup.mjs');
  const root = fixture(t);
  writeFileSync(path.join(root, '.env.example'), 'PORT=3000\nAI_PROVIDER=gemini\n', 'utf8');

  const first = ensureEnvFile(root);
  assert.equal(first.created, true);
  const createdContent = readFileSync(path.join(root, '.env'), 'utf8');
  assert.match(createdContent, /^NODE_ENV=development$/m);
  assert.match(createdContent, /^PORT=3000$/m);

  writeFileSync(path.join(root, '.env'), 'NODE_ENV=development\nPORT=4567\n', 'utf8');
  const second = ensureEnvFile(root);
  assert.equal(second.created, false);
  assert.match(readFileSync(path.join(root, '.env'), 'utf8'), /PORT=4567/);
});

test('dev launcher line prefixer and command specs format output cleanly', async () => {
  const { createLinePrefixer, buildDevCommands } = await import('../scripts/dev.mjs');
  const chunks = [];
  const prefixer = createLinePrefixer('[backend] ', line => chunks.push(line));
  prefixer.push('hello ');
  prefixer.push('world\nsecond line\r\ntrailing');
  prefixer.flush();
  assert.deepEqual(chunks, [
    '[backend] hello world\n',
    '[backend] second line\n',
    '[backend] trailing\n'
  ]);

  const unixCmds = buildDevCommands('linux', '/usr/bin/node');
  assert.equal(unixCmds.length, 2);
  assert.deepEqual(unixCmds[0].args, ['--watch', 'server.js']);
  assert.equal(unixCmds[1].command, 'npm');
  assert.deepEqual(unixCmds[1].args, ['--prefix', 'nextjs-frontend', 'run', 'dev']);

  const winCmds = buildDevCommands('win32', 'node.exe');
  assert.equal(winCmds[1].command, 'npm.cmd');
});
