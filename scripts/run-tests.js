import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { resolveSiteOrigin } from '../shared/site-origin.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { collectV8LineCoverage } from './coverage-utils.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const MAX_DEFAULT_CONCURRENCY = 8;

export function discoverTests(root = projectRoot, group = 'all') {
  if (!['all', 'unit', 'api'].includes(group)) throw new Error('Unknown test group: ' + group);
  return readdirSync(path.join(root, 'tests'))
    .filter(name => /\.test\.(?:js|mjs)$/.test(name))
    .filter(name => group === 'all' || (group === 'api' ? name === 'api.test.js' : name !== 'api.test.js'))
    .sort()
    .map(name => path.join('tests', name));
}

export function createTestEnvironment(directory, inherited = process.env) {
  const env = { ...inherited };
  // Never consume developer/cloud databases, email credentials, or paid AI keys.
  for (const key of [
    'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_CLIENT_ID',
    'FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET',
    'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'GMAIL_USER', 'GMAIL_APP_PASS',
    'ADMIN_USERNAMES', 'ADMIN_EMAILS', 'TEST_BASE_URL', 'NODE_OPTIONS',
    'GLM_ENDPOINT_URL', 'GLM_API_KEY', 'GLM_WEBHOOK_SECRET', 'GLM_ALLOWED_HOSTS',
    'GLM_ALLOW_LOCAL_HTTP', 'MODAL_GEMMA_ENDPOINT', 'NODE_V8_COVERAGE',
    'ARIZE_SPACE_ID', 'ARIZE_API_KEY', 'ARIZE_PROJECT_NAME', 'ARIZE_OTLP_ENDPOINT'
  ]) env[key] = '';
  return {
    ...env,
    NODE_ENV: 'test',
    DOTENV_CONFIG_PATH: path.join(directory, 'unused.env'),
    DOTENV_CONFIG_QUIET: 'true',
    DOTENV_CONFIG_OVERRIDE: 'false',
    SQLITE_PATH: path.join(directory, 'universe.sqlite'),
    DATA_DIR: directory,
    JWT_SECRET: 'ci-only-isolated-test-secret-never-use-in-production',
    AI_PROVIDER: 'gemini',
    MEMORY_SERVICE_URL: 'http://127.0.0.1:1',
    OLLAMA_URL: 'http://127.0.0.1:1',
    // The static export uses the build environment, not the isolated HTTP server's origin.
    TEST_STATIC_SITE_ORIGIN: resolveSiteOrigin(env.PUBLIC_BASE_URL, env.NEXT_PUBLIC_SITE_URL, env.RENDER_EXTERNAL_URL),
    PUBLIC_BASE_URL: 'http://127.0.0.1',
    PORT: '0'
  };
}

function safeRemoveTempDir(directory, prefix) {
  if (
    path.dirname(path.resolve(directory)) === path.resolve(tmpdir()) &&
    path.basename(directory).startsWith(prefix)
  ) {
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  } else {
    console.error('Refusing cleanup outside the test temporary directory:', directory);
  }
}

export function resolveConcurrency(requested, totalFiles) {
  const envConcurrency = process.env.TEST_CONCURRENCY ? Number(process.env.TEST_CONCURRENCY) : NaN;
  const fallback = Math.min(MAX_DEFAULT_CONCURRENCY, Math.max(1, availableParallelism()));
  const raw = requested ?? (Number.isFinite(envConcurrency) && envConcurrency > 0 ? envConcurrency : fallback);
  const parsed = Math.floor(Number(raw));
  const bounded = Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
  return Math.max(1, Math.min(totalFiles, bounded));
}

export async function runTestFile(file, { root = projectRoot, timeout = DEFAULT_TIMEOUT_MS, coverageDir = '' } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'cai-test-'));
  const started = Date.now();
  const env = createTestEnvironment(directory);
  if (coverageDir) {
    env.NODE_V8_COVERAGE = coverageDir;
  }

  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, ['--unhandled-rejections=strict', file], {
        cwd: root,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      let stdout = '';
      let stderr = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let spawnError = null;
      let killTimer = null;

      child.stdout.on('data', (chunk) => {
        if (stdoutBytes < MAX_BUFFER_BYTES) {
          const slice = chunk.subarray(0, MAX_BUFFER_BYTES - stdoutBytes);
          stdout += slice.toString('utf8');
          stdoutBytes += slice.length;
        }
      });

      child.stderr.on('data', (chunk) => {
        if (stderrBytes < MAX_BUFFER_BYTES) {
          const slice = chunk.subarray(0, MAX_BUFFER_BYTES - stderrBytes);
          stderr += slice.toString('utf8');
          stderrBytes += slice.length;
        }
      });

      const timer = timeout > 0
        ? setTimeout(() => {
            timedOut = true;
            try { child.kill('SIGTERM'); } catch {}
            killTimer = setTimeout(() => {
              try { child.kill('SIGKILL'); } catch {}
            }, 1000);
            killTimer.unref?.();
          }, timeout)
        : null;
      timer?.unref?.();

      child.on('error', (err) => {
        spawnError = err;
      });

      child.on('close', (status, signal) => {
        if (timer) clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        const errorMessage = timedOut
          ? `ETIMEDOUT: Test file ${file} timed out after ${timeout}ms`
          : (spawnError?.message || null);
        resolve({
          file,
          passed: status === 0 && !spawnError && !timedOut,
          status,
          signal,
          durationMs: Date.now() - started,
          error: errorMessage,
          stdout,
          stderr
        });
      });
    });
  } finally {
    safeRemoveTempDir(directory, 'cai-test-');
  }
}

const USAGE = 'Usage: node scripts/run-tests.js [--unit|--api] [--list] [--filter <pattern>] [--concurrency=N] [--coverage] [--min-coverage=N] [test-file ...]';

function normalizeTestPath(inputPath, root = projectRoot) {
  const cleaned = String(inputPath || '').trim();
  if (!cleaned) return '';
  const resolved = path.isAbsolute(cleaned) ? path.relative(root, cleaned) : cleaned;
  return path.normalize(resolved).replace(/^\.[\\/]/, '');
}

export function parseArgs(argv = []) {
  let group = 'all';
  let groupSet = false;
  let list = false;
  let filter = '';
  const files = [];
  let concurrency;
  let coverage;
  let minLineCoverage;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--unit' || arg === '--api') {
      const nextGroup = arg === '--unit' ? 'unit' : 'api';
      if (groupSet && group !== nextGroup) {
        throw new Error(`Cannot combine --unit and --api. ${USAGE}`);
      }
      group = nextGroup;
      groupSet = true;
    } else if (arg === '--list') {
      list = true;
    } else if (arg === '--filter') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new Error(`--filter requires a pattern argument. ${USAGE}`);
      }
      filter = value;
      i += 1;
    } else if (arg.startsWith('--filter=')) {
      const value = arg.slice('--filter='.length);
      if (!value) {
        throw new Error(`--filter requires a pattern argument. ${USAGE}`);
      }
      filter = value;
    } else if (arg === '--coverage') {
      coverage = true;
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = Number(arg.slice('--concurrency='.length));
      if (!Number.isFinite(concurrency) || concurrency < 1) {
        throw new Error('Invalid --concurrency value: ' + arg);
      }
    } else if (arg.startsWith('--min-coverage=')) {
      minLineCoverage = Number(arg.slice('--min-coverage='.length));
      coverage = true;
      if (!Number.isFinite(minLineCoverage) || minLineCoverage < 0 || minLineCoverage > 100) {
        throw new Error('Invalid --min-coverage value: ' + arg);
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}\n${USAGE}`);
    } else {
      files.push(arg);
    }
  }

  return {
    group,
    list,
    filter,
    files,
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(coverage !== undefined ? { coverage } : {}),
    ...(minLineCoverage !== undefined ? { minLineCoverage } : {})
  };
}

export function selectTests({ root = projectRoot, group = 'all', files = [], filter = '' } = {}) {
  const discovered = discoverTests(root, group);
  const discoveredByNorm = new Map(discovered.map(file => [normalizeTestPath(file, root), file]));
  let selected = discovered;

  if (files.length > 0) {
    const matched = [];
    const seen = new Set();
    for (const rawFile of files) {
      const norm = normalizeTestPath(rawFile, root);
      const canonical = discoveredByNorm.get(norm);
      if (!canonical) {
        throw new Error(`Unknown or undiscovered test file: ${rawFile}`);
      }
      if (!seen.has(canonical)) {
        seen.add(canonical);
        matched.push(canonical);
      }
    }
    selected = matched;
  }

  if (filter) {
    const needle = String(filter).toLowerCase();
    selected = selected.filter(file => file.toLowerCase().includes(needle));
  }

  return selected;
}

export async function runTests({
  root = projectRoot,
  group = 'all',
  files = [],
  filter = '',
  reportPath = '',
  quiet = false,
  concurrency,
  timeout = DEFAULT_TIMEOUT_MS,
  coverage = false,
  minLineCoverage = 0,
  coverageIncludePrefixes,
  coverageIncludeFiles
} = {}) {
  const selectedFiles = selectTests({ root, group, files, filter });
  if (selectedFiles.length === 0) {
    const qualifier = filter ? ` matching filter "${filter}"` : '';
    throw new Error(`No tests found for group: ${group}${qualifier}`);
  }

  const workerCount = resolveConcurrency(concurrency, selectedFiles.length);
  const enableCoverage = Boolean(coverage || minLineCoverage > 0);
  const coverageDir = enableCoverage ? mkdtempSync(path.join(tmpdir(), 'cai-cov-')) : '';
  const suiteStarted = Date.now();
  const results = new Array(selectedFiles.length);
  let nextIndex = 0;

  try {
    if (!quiet) {
      console.log(`Running ${selectedFiles.length} test file(s) with concurrency=${workerCount}${enableCoverage ? ' (V8 coverage enabled)' : ''}...`);
    }

    async function worker() {
      while (true) {
        const index = nextIndex;
        if (index >= selectedFiles.length) return;
        nextIndex += 1;
        const file = selectedFiles[index];
        const result = await runTestFile(file, { root, timeout, coverageDir });
        results[index] = result;
        if (!quiet) {
          const header = `\n--- ${file} ---\n`;
          const footer = `${result.passed ? 'PASS ' : 'FAIL '}${file} (${result.durationMs}ms)\n`;
          process.stdout.write(header);
          if (result.stdout) process.stdout.write(result.stdout);
          if (result.stderr) process.stderr.write(result.stderr);
          if (result.error) console.error(result.error);
          process.stdout.write(footer);
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const failed = results.filter(result => !result.passed).length;
    const summary = {
      node: process.version,
      group,
      concurrency: workerCount,
      durationMs: Date.now() - suiteStarted,
      total: results.length,
      passed: results.length - failed,
      failed,
      results: results.map(({ stdout, stderr, ...result }) => result)
    };

    if (enableCoverage) {
      summary.coverage = collectV8LineCoverage({
        coverageDir,
        root,
        ...(coverageIncludePrefixes ? { includePrefixes: coverageIncludePrefixes } : {}),
        ...(coverageIncludeFiles ? { includeFiles: coverageIncludeFiles } : {}),
        minLineCoverage
      });
    }

    if (reportPath) {
      const destination = path.resolve(root, reportPath);
      mkdirSync(path.dirname(destination), { recursive: true });
      writeFileSync(destination, JSON.stringify(summary, null, 2) + '\n');
    }

    if (!quiet) {
      console.log(
        `\n${summary.passed}/${summary.total} test files passed; ${failed} failed (${(summary.durationMs / 1000).toFixed(2)}s, concurrency=${workerCount}).`
      );
      if (summary.coverage) {
        const cov = summary.coverage;
        console.log(
          `V8 Line Coverage: ${cov.linePct.toFixed(2)}% (${cov.coveredLines}/${cov.totalLines} lines across ${cov.files} files)` +
          (cov.minLineCoverage > 0 ? ` [threshold: >= ${cov.minLineCoverage}%]` : '')
        );
        if (!cov.passed) {
          console.error(
            `Coverage gate failed: ${cov.linePct.toFixed(2)}% is below the configured minimum of ${cov.minLineCoverage}%.`
          );
        }
      }
    }

    return summary;
  } finally {
    if (coverageDir) {
      safeRemoveTempDir(coverageDir, 'cai-cov-');
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    const envCoverage = process.env.TEST_COVERAGE === '1' || process.env.TEST_COVERAGE === 'true';
    const envMinLines = process.env.TEST_COVERAGE_LINES ? Number(process.env.TEST_COVERAGE_LINES) : 0;
    const coverage = parsed.coverage ?? envCoverage;
    const minLineCoverage = parsed.minLineCoverage ?? envMinLines;
    if (parsed.list) {
      const selected = selectTests({ group: parsed.group, files: parsed.files, filter: parsed.filter });
      console.log(selected.join('\n'));
    } else {
      const summary = await runTests({
        group: parsed.group,
        files: parsed.files,
        filter: parsed.filter,
        reportPath: process.env.TEST_REPORT_PATH || '',
        concurrency: parsed.concurrency,
        coverage,
        minLineCoverage
      });
      const coverageFailed = summary.coverage && !summary.coverage.passed;
      process.exitCode = (summary.failed || coverageFailed) ? 1 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
