import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  API_TEST_FILES,
  E2E_TEST_FILES,
  MAX_FAILURE_EXCERPT_BYTES,
  createTestEnvironment,
  discoverTests,
  formatGithubErrorAnnotation,
  parseArgs,
  parseCliArgs,
  runTestFile,
  runTests,
  selectTests
} from '../scripts/run-tests.js';
import { buildCombinedSummary } from '../scripts/write-ci-summary.mjs';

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

test('discovers JS and MJS regressions across unit, api, and e2e tiers while excluding manual/live scripts', t => {
  const root = fixture(t);
  for (const name of [
    'a.test.js',
    'b.test.mjs',
    'api.test.js',
    'story-api.test.mjs',
    'wiki-universe.test.mjs',
    'e2e-suite.test.mjs',
    'story-e2e.test.mjs',
    'live-character-validation.js',
    'proxy-empirical.mjs'
  ]) {
    writeFileSync(path.join(root, 'tests', name), '');
  }
  assert.equal(discoverTests(root).length, 7);
  assert.deepEqual(discoverTests(root, 'unit'), [
    path.join('tests', 'a.test.js'),
    path.join('tests', 'b.test.mjs')
  ]);
  assert.deepEqual(discoverTests(root, 'api'), [
    path.join('tests', 'api.test.js'),
    path.join('tests', 'story-api.test.mjs'),
    path.join('tests', 'wiki-universe.test.mjs')
  ]);
  assert.deepEqual(discoverTests(root, 'e2e'), [
    path.join('tests', 'e2e-suite.test.mjs'),
    path.join('tests', 'story-e2e.test.mjs')
  ]);
  assert.throws(() => discoverTests(root, 'typo'), /Unknown test group/);
});

test('real repository tiers partition all discovered suites without overlap and exclude HTTP/E2E from unit', () => {
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));
  const all = discoverTests(repoRoot, 'all');
  const unit = discoverTests(repoRoot, 'unit');
  const api = discoverTests(repoRoot, 'api');
  const e2e = discoverTests(repoRoot, 'e2e');

  assert.ok(all.length >= 79);
  assert.equal(api.length, API_TEST_FILES.size);
  assert.equal(e2e.length, E2E_TEST_FILES.size);
  assert.equal(unit.length + api.length + e2e.length, all.length);

  const combined = new Set([...unit, ...api, ...e2e]);
  assert.equal(combined.size, all.length);
  for (const apiFile of API_TEST_FILES) {
    assert.equal(unit.includes(path.join('tests', apiFile)), false);
  }
  for (const e2eFile of E2E_TEST_FILES) {
    assert.equal(unit.includes(path.join('tests', e2eFile)), false);
  }
  assert.equal(all.some(f => f.includes('live-character-validation')), false);

  assert.deepEqual(parseCliArgs(['--e2e']), { group: 'e2e', list: false });
  assert.deepEqual(parseCliArgs(['--unit', '--list']), { group: 'unit', list: true });
  assert.throws(() => parseCliArgs(['--unit', '--api']), /Usage:/);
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

test('gives each child a separate directory and removes it after execution', t => {
  const root = fixture(t);
  const file = path.join('tests', 'environment.test.mjs');
  writeFileSync(path.join(root, file), 'console.log(process.env.DATA_DIR);');
  const first = runTestFile(file, { root });
  const second = runTestFile(file, { root });
  assert.equal(first.passed, true);
  assert.equal(second.passed, true);
  assert.notEqual(first.stdout.trim(), second.stdout.trim());
  assert.equal(existsSync(first.stdout.trim()), false);
  assert.equal(existsSync(second.stdout.trim()), false);
});

test('reports bounded failure excerpts, JUnit XML, Markdown summary, and keeps passing entries compact', t => {
  const root = fixture(t);
  writeFileSync(
    path.join(root, 'tests', 'a.test.mjs'),
    'console.log("x".repeat(24000)); console.error("TAIL_FAILURE_MARKER_42"); process.exitCode = 7;'
  );
  writeFileSync(
    path.join(root, 'tests', 'b.test.mjs'),
    'console.log("ran after failure");'
  );
  const reportPath = path.join('reports', 'results.json');
  const junitPath = path.join('reports', 'junit.xml');
  const summaryPath = path.join('reports', 'summary.md');
  const result = runTests({ root, reportPath, junitPath, summaryPath, quiet: true });

  assert.equal(result.total, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.passed, 1);
  assert.equal(result.results[0].status, 7);

  const report = JSON.parse(readFileSync(path.join(root, reportPath), 'utf8'));
  assert.equal(report.failed, 1);
  assert.equal(report.results[0].stdout, undefined);
  assert.equal(report.results[0].stderr, undefined);
  assert.equal(typeof report.results[0].failureExcerpt, 'string');
  assert.ok(Buffer.byteLength(report.results[0].failureExcerpt, 'utf8') <= MAX_FAILURE_EXCERPT_BYTES);
  assert.match(report.results[0].failureExcerpt, /TAIL_FAILURE_MARKER_42/);
  assert.match(report.results[0].failureExcerpt, /\.\.\.\[truncated\]/);

  assert.equal(report.results[1].passed, true);
  assert.equal(report.results[1].stdout, undefined);
  assert.equal(report.results[1].stderr, undefined);
  assert.equal(report.results[1].failureExcerpt, undefined);

  const junit = readFileSync(path.join(root, junitPath), 'utf8');
  assert.match(junit, /<testsuites name="backend" tests="2" failures="1"/);
  assert.match(junit, /<testcase classname="backend" name="tests\/a\.test\.mjs"/);
  assert.match(junit, /<failure message="Process exited with status 7">[\s\S]*TAIL_FAILURE_MARKER_42[\s\S]*<\/failure>/);
  assert.match(junit, /<testcase classname="backend" name="tests\/b\.test\.mjs"[^>]*\/>/);

  const md = readFileSync(path.join(root, summaryPath), 'utf8');
  assert.match(md, /Backend Test Results/);
  assert.match(md, /TAIL_FAILURE_MARKER_42/);

  const annotation = formatGithubErrorAnnotation(report.results[0]);
  assert.equal(annotation, '::error file=tests/a.test.mjs::Test file failed with exit status 7');

  const combined = buildCombinedSummary({
    backendResultsPath: path.join(root, reportPath),
    frontendJunitPath: path.join(root, junitPath)
  });
  assert.match(combined, /CI Test & Coverage Summary/);
  assert.match(combined, /TAIL_FAILURE_MARKER_42/);
});

test('passes NODE_V8_COVERAGE to child processes when coverageDir is configured', t => {
  const root = fixture(t);
  const file = path.join('tests', 'cov.test.mjs');
  writeFileSync(path.join(root, file), 'export const v = 1 + 1; console.log(v);');
  const covDir = path.join(root, 'v8-cov');
  const result = runTestFile(file, { root, coverageDir: covDir });
  assert.equal(result.passed, true);
  const entries = readdirSync(covDir).filter(name => name.endsWith('.json'));
  assert.ok(entries.length > 0, 'Expected V8 coverage JSON output in coverageDir');
});

test('a stalled test is terminated and reported as failed', t => {
  const root = fixture(t);
  writeFileSync(path.join(root, 'tests', 'hang.test.mjs'), 'setInterval(() => {}, 1000);');
  const result = runTestFile(path.join('tests', 'hang.test.mjs'), { root, timeout: 500 });
  assert.equal(result.passed, false);
  assert.match(result.error, /ETIMEDOUT/);
});

test('an empty suite cannot produce a passing report', t => {
  assert.throws(() => runTests({ root: fixture(t) }), /No tests found/);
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

test('targeted test runner parses file paths and --filter options and validates against discoverTests', t => {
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

  const summary = runTests({ root, files: ['tests/alpha.test.mjs'], quiet: true });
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
