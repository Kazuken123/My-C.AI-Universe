import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolveSiteOrigin } from '../shared/site-origin.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 120_000;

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
    'GLM_ALLOW_LOCAL_HTTP', 'MODAL_GEMMA_ENDPOINT',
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

export function runTestFile(file, { root = projectRoot, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'cai-test-'));
  const started = Date.now();
  try {
    const child = spawnSync(process.execPath, ['--unhandled-rejections=strict', file], {
      cwd: root, env: createTestEnvironment(directory), encoding: 'utf8',
      timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true
    });
    return {
      file,
      passed: child.status === 0 && !child.error,
      status: child.status,
      signal: child.signal,
      durationMs: Date.now() - started,
      error: child.error?.message || null,
      stdout: child.stdout || '',
      stderr: child.stderr || ''
    };
  } finally {
    if (
      path.dirname(path.resolve(directory)) === path.resolve(tmpdir()) &&
      path.basename(directory).startsWith('cai-test-')
    ) {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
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

export function runTests({ root = projectRoot, group = 'all', files = [], filter = '', reportPath = '', quiet = false } = {}) {
  const selectedFiles = selectTests({ root, group, files, filter });
  if (selectedFiles.length === 0) {
    const qualifier = filter ? ` matching filter "${filter}"` : '';
    throw new Error(`No tests found for group: ${group}${qualifier}`);
  }
  const results = [];
  for (const file of selectedFiles) {
    if (!quiet) console.log('\n--- ' + file + ' ---');
    const result = runTestFile(file, { root });
    results.push(result);
    if (!quiet) {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      if (result.error) console.error(result.error);
      console.log((result.passed ? 'PASS ' : 'FAIL ') + file + ' (' + result.durationMs + 'ms)');
    }
  }
  const failed = results.filter(result => !result.passed).length;
  const summary = {
    node: process.version, group, total: results.length,
    passed: results.length - failed, failed,
    results: results.map(({ stdout, stderr, ...result }) => result)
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
      const summary = runTests({
        group: parsed.group,
        files: parsed.files,
        filter: parsed.filter,
        reportPath: process.env.TEST_REPORT_PATH || ''
      });
      process.exitCode = summary.failed ? 1 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
