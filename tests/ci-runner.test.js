import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestEnvironment, discoverTests, parseArgs, runTestFile, runTests, selectTests } from '../scripts/run-tests.js';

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

test('reports a nonzero child exit as a failure and continues the suite', t => {
  const root = fixture(t);
  writeFileSync(path.join(root, 'tests', 'a.test.mjs'), 'process.exitCode = 7;');
  writeFileSync(path.join(root, 'tests', 'b.test.mjs'), 'console.log("ran after failure");');
  const reportPath = path.join('reports', 'results.json');
  const result = runTests({ root, reportPath, quiet: true });
  assert.equal(result.total, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.passed, 1);
  assert.equal(result.results[0].status, 7);
  const report = JSON.parse(readFileSync(path.join(root, reportPath), 'utf8'));
  assert.equal(report.failed, 1);
  assert.equal(report.results[1].passed, true);
  assert.equal(report.results[0].stdout, undefined);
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

test('scripts/check-syntax.js covers gemini-relay, postcss.config.mjs, and nextjs-frontend/tests/unit', async t => {
  const { fileURLToPath } = await import('node:url');
  const { collectSyntaxFiles } = await import('../scripts/check-syntax.js');
  const repoRoot = fileURLToPath(new URL('../', import.meta.url));

  const root = fixture(t);
  mkdirSync(path.join(root, 'gemini-relay', 'api'), { recursive: true });
  mkdirSync(path.join(root, 'gemini-relay', 'lib'), { recursive: true });
  mkdirSync(path.join(root, 'gemini-relay', 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(path.join(root, 'nextjs-frontend', 'tests', 'unit'), { recursive: true });
  mkdirSync(path.join(root, 'nextjs-frontend', '.next'), { recursive: true });
  mkdirSync(path.join(root, 'nextjs-frontend', 'out'), { recursive: true });
  writeFileSync(path.join(root, 'gemini-relay', 'api', 'relay.js'), 'export const ok = 1;\n');
  writeFileSync(path.join(root, 'gemini-relay', 'lib', 'relay.js'), 'export const ok = 2;\n');
  writeFileSync(path.join(root, 'gemini-relay', 'node_modules', 'pkg', 'ignored.js'), 'export const bad = ;\n');
  writeFileSync(path.join(root, 'nextjs-frontend', 'postcss.config.mjs'), 'export default {};\n');
  writeFileSync(path.join(root, 'nextjs-frontend', 'tests', 'unit', 'sample.test.mjs'), 'export const ok = 3;\n');
  writeFileSync(path.join(root, 'nextjs-frontend', '.next', 'ignored.js'), 'export const bad = ;\n');
  writeFileSync(path.join(root, 'nextjs-frontend', 'out', 'ignored.js'), 'export const bad = ;\n');

  const collected = collectSyntaxFiles(root).map(f => f.replace(/\\/g, '/'));
  assert.ok(collected.includes('gemini-relay/api/relay.js'));
  assert.ok(collected.includes('gemini-relay/lib/relay.js'));
  assert.ok(collected.includes('nextjs-frontend/postcss.config.mjs'));
  assert.ok(collected.includes('nextjs-frontend/tests/unit/sample.test.mjs'));
  assert.equal(collected.some(f => f.includes('node_modules') || f.includes('.next') || f.includes('/out/')), false);

  const repoFiles = collectSyntaxFiles(repoRoot).map(f => f.replace(/\\/g, '/'));
  assert.ok(repoFiles.includes('gemini-relay/api/relay.js'));
  assert.ok(repoFiles.includes('gemini-relay/lib/relay.js'));
  assert.ok(repoFiles.includes('nextjs-frontend/postcss.config.mjs'));
  assert.ok(repoFiles.some(f => f.startsWith('nextjs-frontend/tests/unit/') && f.endsWith('.mjs')));
});
