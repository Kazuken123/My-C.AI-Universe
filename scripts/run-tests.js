import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolveSiteOrigin } from '../shared/site-origin.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_CONCURRENCY = 4;
const SYSTEM_ENV = new Set([
  'PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR'
]);

export function discoverTests(root = projectRoot, group = 'all') {
  if (!['all', 'unit', 'api'].includes(group)) throw new Error('Unknown test group: ' + group);
  return readdirSync(path.join(root, 'tests'))
    .filter(name => /\.test\.(?:js|mjs)$/.test(name))
    .filter(name => group === 'all' || (group === 'api' ? name === 'api.test.js' : name !== 'api.test.js'))
    .sort()
    .map(name => path.join('tests', name));
}

export function createTestEnvironment(directory, inherited = process.env) {
  // Only inherit OS settings. Developer credentials and provider endpoints stay in the parent.
  const env = {};
  for (const [key, value] of Object.entries(inherited)) {
    const name = key.toUpperCase();
    if (SYSTEM_ENV.has(name)) env[name] = value;
  }
  // In-process evaluation tools also use this helper to blank existing settings.
  for (const key of [
    'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_CLIENT_ID',
    'FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET',
    'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'GMAIL_USER', 'GMAIL_APP_PASS',
    'ADMIN_USERNAMES', 'ADMIN_EMAILS', 'TEST_BASE_URL', 'NODE_OPTIONS',
    'GLM_ENDPOINT_URL', 'GLM_API_KEY', 'GLM_WEBHOOK_SECRET', 'GLM_ALLOWED_HOSTS',
    'GLM_ALLOW_LOCAL_HTTP', 'MODAL_GEMMA_ENDPOINT', 'OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL',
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
    TEST_STATIC_SITE_ORIGIN: resolveSiteOrigin(inherited.PUBLIC_BASE_URL, inherited.NEXT_PUBLIC_SITE_URL, inherited.RENDER_EXTERNAL_URL),
    PUBLIC_BASE_URL: 'http://127.0.0.1',
    PORT: '0'
  };
}

export async function runTestFile(file, { root = projectRoot, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'cai-test-'));
  const started = performance.now();
  try {
    return await new Promise(resolve => {
      execFile(process.execPath, ['--unhandled-rejections=strict', file], {
        cwd: root, env: createTestEnvironment(directory), encoding: 'utf8',
        timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, windowsHide: true
      }, (error, stdout, stderr) => {
        const status = error ? (Number.isInteger(error.code) ? error.code : null) : 0;
        const failure = typeof error?.code === 'string' ? error.code : null;
        resolve({
          file,
          passed: !error,
          status,
          signal: error?.signal ?? null,
          durationMs: Math.round(performance.now() - started),
          error: failure ?? (error?.killed ? 'ETIMEDOUT' : null),
          stdout,
          stderr
        });
      });
    });
  } finally {
    if (
      path.dirname(path.resolve(directory)) === path.resolve(tmpdir()) &&
      path.basename(directory).startsWith('cai-test-')
    ) {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    } else {
      console.error('Refusing cleanup outside the test temporary directory:', directory);
    }
  }
}

const USAGE = 'Usage: node scripts/run-tests.js [--unit|--api] [--list] [--filter <pattern>] [test-file ...]';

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
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}\n${USAGE}`);
    } else {
      files.push(arg);
    }
  }

  return { group, list, filter, files };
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
  root = projectRoot, group = 'all', files = [], filter = '', reportPath = '',
  quiet = false, concurrency = 1
} = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) {
    throw new Error(`Test concurrency must be an integer from 1 to ${MAX_CONCURRENCY}.`);
  }
  const selectedFiles = selectTests({ root, group, files, filter });
  if (selectedFiles.length === 0) {
    const qualifier = filter ? ` matching filter "${filter}"` : '';
    throw new Error(`No tests found for group: ${group}${qualifier}`);
  }
  const results = [];
  const pending = [];
  let nextFile = 0;
  async function runWorker() {
    while (nextFile < selectedFiles.length) {
      const index = nextFile++;
      const file = selectedFiles[index];
      pending[index] = await runTestFile(file, { root });

      // Publish whole file blocks in selection order, even when workers finish out of order.
      while (pending[results.length]) {
        const { stdout, stderr, ...result } = pending[results.length];
        pending[results.length] = undefined;
        results.push(result);
        if (!quiet) {
          console.log('\n--- ' + result.file + ' ---');
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
          if (result.error) console.error(result.error);
          console.log((result.passed ? 'PASS ' : 'FAIL ') + result.file + ' (' + result.durationMs + 'ms)');
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, selectedFiles.length) }, runWorker));
  const failed = results.filter(result => !result.passed).length;
  const summary = {
    node: process.version, group, total: results.length,
    passed: results.length - failed, failed,
    results
  };
  if (reportPath) {
    const destination = path.resolve(root, reportPath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, JSON.stringify(summary, null, 2) + '\n');
  }
  if (!quiet) console.log('\n' + summary.passed + '/' + summary.total + ' test files passed; ' + failed + ' failed.');
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.list) {
      const selected = selectTests({ group: parsed.group, files: parsed.files, filter: parsed.filter });
      console.log(selected.join('\n'));
    } else {
      const summary = await runTests({
        group: parsed.group,
        files: parsed.files,
        filter: parsed.filter,
        reportPath: process.env.TEST_REPORT_PATH || '',
        concurrency: Number(process.env.TEST_CONCURRENCY || '1')
      });
      process.exitCode = summary.failed ? 1 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
