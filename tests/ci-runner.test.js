import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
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
    TURSO_DATABASE_URL: 'libsql://real', GEMINI_API_KEY: 'real-key', OPENROUTER_API_KEY: 'router-key',
    OpenRouter_Base_Url: 'https://live.example', CLOUD_OSS_API_KEY: 'cloud-key',
    SMTP_PASS: 'real-password', DOTENV_CONFIG_PATH: '/real.env',
    TEST_BASE_URL: 'https://live.example', NODE_OPTIONS: '--import=real.js',
    Path: 'system-path', NEXT_PUBLIC_SITE_URL: 'https://preview.example'
  });
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.PORT, '0');
  for (const key of ['TURSO_DATABASE_URL', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY',
    'SMTP_PASS', 'TEST_BASE_URL', 'NODE_OPTIONS']) {
    assert.equal(env[key], '');
  }
  for (const key of ['OpenRouter_Base_Url', 'CLOUD_OSS_API_KEY']) {
    assert.equal(env[key], undefined);
  }
  assert.equal(env.PATH, 'system-path');
  assert.equal(env.TEST_STATIC_SITE_ORIGIN, 'https://preview.example');
  assert.equal(env.SQLITE_PATH, path.join('/isolated-test', 'universe.sqlite'));
  assert.equal(env.DOTENV_CONFIG_PATH, path.join('/isolated-test', 'unused.env'));
});

test('gives concurrent children separate database paths and removes their directories', async t => {
  const root = fixture(t);
  const file = path.join('tests', 'environment.test.mjs');
  writeFileSync(path.join(root, file), `
    import { writeFileSync } from 'node:fs';
    writeFileSync(process.env.SQLITE_PATH, 'isolated', { flag: 'wx' });
    console.log(process.env.SQLITE_PATH);
  `);
  const [first, second] = await Promise.all([runTestFile(file, { root }), runTestFile(file, { root })]);
  assert.equal(first.passed, true);
  assert.equal(second.passed, true);
  assert.notEqual(first.stdout.trim(), second.stdout.trim());
  assert.equal(existsSync(path.dirname(first.stdout.trim())), false);
  assert.equal(existsSync(path.dirname(second.stdout.trim())), false);
});

test('CI runner exits nonzero, runs each file once within the worker limit, and reports in selection order', t => {
  const root = fixture(t);
  for (const source of ['scripts/run-tests.js', 'shared/site-origin.js']) {
    mkdirSync(path.join(root, path.dirname(source)));
    copyFileSync(new URL('../' + source, import.meta.url), path.join(root, source));
  }
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  const fixtureCode = `
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    import assert from 'node:assert/strict';
    assert.equal(process.env.OPENROUTER_API_KEY, '');
    assert.equal(process.env.OPENROUTER_BASE_URL, '');
    assert.equal(process.env.CI_SYNTHETIC_SECRET, undefined);
    const name = process.argv[1].split(/[\\\\/]/).pop()[0];
    const waitFor = async file => {
      for (let attempt = 0; attempt < 100 && !existsSync(file); attempt++) await setTimeout(25);
      assert.ok(existsSync(file), 'Timed out waiting for ' + file);
    };
    writeFileSync(name + '.started', '', { flag: 'wx' });
    if (name === 'a') {
      await waitFor('c.started');
    } else if (name === 'b') {
      await waitFor('a.started');
      assert.equal(existsSync('c.started'), false);
      writeFileSync('b.finished', '');
      process.exitCode = 7;
    } else {
      assert.ok(existsSync('b.finished'));
    }
    console.log('child output ' + name);
  `;
  for (const name of ['a', 'b', 'c']) {
    writeFileSync(path.join(root, 'tests', name + '.test.mjs'), fixtureCode);
  }
  const reportPath = path.join('reports', 'results.json');
  const run = spawnSync(process.execPath, ['scripts/run-tests.js'], {
    cwd: root, encoding: 'utf8', timeout: 10_000, windowsHide: true,
    env: {
      ...process.env, TEST_REPORT_PATH: reportPath, TEST_CONCURRENCY: '2',
      OPENROUTER_API_KEY: 'synthetic-router-key', OPENROUTER_BASE_URL: 'https://synthetic-router.example',
      CI_SYNTHETIC_SECRET: 'synthetic-unrecognized-key'
    }
  });
  assert.equal(run.status, 1, run.error?.message);
  assert.match(run.stdout, /child output a[\s\S]*child output b[\s\S]*child output c/);
  const report = JSON.parse(readFileSync(path.join(root, reportPath), 'utf8'));
  assert.equal(report.total, 3);
  assert.equal(report.failed, 1);
  assert.equal(report.passed, 2);
  assert.equal(report.results[1].status, 7);
  assert.deepEqual(report.results.map(item => item.file), discoverTests(root));
  assert.doesNotMatch(JSON.stringify(report), /stdout|stderr|child output/);
  assert.doesNotMatch(run.stdout + run.stderr + JSON.stringify(report), /synthetic-(router|unrecognized)/);
});

test('a stalled test that ignores SIGTERM is killed, reported, and cleaned up', async t => {
  const root = fixture(t);
  writeFileSync(path.join(root, 'tests', 'hang.test.mjs'), `
    import { writeFileSync } from 'node:fs';
    process.on('SIGTERM', () => {});
    writeFileSync('temp-path.txt', process.env.DATA_DIR);
    setInterval(() => {}, 1000);
  `);
  const result = await runTestFile(path.join('tests', 'hang.test.mjs'), { root, timeout: 1000 });
  assert.equal(result.passed, false);
  assert.equal(result.error, 'ETIMEDOUT');
  assert.equal(result.signal, 'SIGKILL');
  assert.equal(existsSync(readFileSync(path.join(root, 'temp-path.txt'), 'utf8')), false);
});

test('an empty suite or invalid worker limit cannot produce a passing report', async t => {
  const root = fixture(t);
  await assert.rejects(runTests({ root }), /No tests found/);
  for (const concurrency of [0, 1.5, 5, NaN]) {
    await assert.rejects(runTests({ root, concurrency }), /Test concurrency/);
  }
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

  const summary = await runTests({
    root, files: ['tests/alpha.test.mjs', './tests/alpha.test.mjs'], quiet: true, concurrency: 2
  });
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
