import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolveSiteOrigin } from '../shared/site-origin.js';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_FAILURE_EXCERPT_BYTES = 16 * 1024;

export const API_TEST_FILES = new Set([
  'api.test.js',
  'chat-feedback-and-access.test.js',
  'chat-request-allowlist.test.js',
  'colab-glm.test.mjs',
  'expression-ownership-and-uniqueness.test.mjs',
  'google-auth.test.mjs',
  'high-capacity-backend.test.mjs',
  'response-lab.test.mjs',
  'response-tournament.test.mjs',
  'static-export-serving.test.mjs',
  'story-api.test.mjs',
  'wiki-universe.test.mjs'
]);

export const E2E_TEST_FILES = new Set([
  'e2e-suite.test.mjs',
  'story-e2e.test.mjs'
]);

export function classifyTestFile(name) {
  if (E2E_TEST_FILES.has(name) || /(?:^|-)e2e(?:[-.]|$)/.test(name)) return 'e2e';
  if (API_TEST_FILES.has(name) || /(?:^|-)api\.test\.(?:js|mjs)$/.test(name)) return 'api';
  return 'unit';
}

export function discoverTests(root = projectRoot, group = 'all') {
  if (!['all', 'unit', 'api', 'e2e'].includes(group)) throw new Error('Unknown test group: ' + group);
  return readdirSync(path.join(root, 'tests'))
    .filter(name => /\.test\.(?:js|mjs)$/.test(name))
    .filter(name => group === 'all' || classifyTestFile(name) === group)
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

function truncateTailBytes(text, maxBytes = MAX_FAILURE_EXCERPT_BYTES) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  const prefix = '...[truncated]\n';
  const prefixBytes = Buffer.byteLength(prefix, 'utf8');
  const budget = Math.max(0, maxBytes - prefixBytes);
  let start = buf.length - budget;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  return prefix + buf.subarray(start).toString('utf8');
}

export function buildFailureExcerpt(result, maxBytes = MAX_FAILURE_EXCERPT_BYTES) {
  const parts = [];
  if (result.error) parts.push('[error]\n' + String(result.error).trimEnd());
  if (result.stdout && result.stdout.trim()) parts.push('[stdout]\n' + result.stdout.trimEnd());
  if (result.stderr && result.stderr.trim()) parts.push('[stderr]\n' + result.stderr.trimEnd());
  if (parts.length === 0) {
    const signalNote = result.signal ? ` (signal ${result.signal})` : '';
    parts.push(`Process exited with status ${result.status}${signalNote}`);
  }
  return truncateTailBytes(parts.join('\n\n'), maxBytes);
}

function stripInvalidXmlChars(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      out += text[i];
    }
  }
  return out;
}

function escapeXml(value) {
  return stripInvalidXmlChars(String(value))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeWorkflowCommand(value) {
  return String(value)
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

export function formatGithubErrorAnnotation(result) {
  const normalizedFile = String(result.file).replace(/\\/g, '/');
  const detail = result.error
    ? result.error
    : `Test file failed with exit status ${result.status}${result.signal ? ` (signal ${result.signal})` : ''}`;
  return `::error file=${normalizedFile}::${escapeWorkflowCommand(detail)}`;
}

export function formatJUnitXml(summary) {
  const totalTimeSec = (
    summary.results.reduce((acc, item) => acc + (item.durationMs || 0), 0) / 1000
  ).toFixed(3);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="backend" tests="${summary.total}" failures="${summary.failed}" errors="0" time="${totalTimeSec}">`,
    `  <testsuite name="${escapeXml(summary.group)}" tests="${summary.total}" failures="${summary.failed}" errors="0" time="${totalTimeSec}">`
  ];
  for (const item of summary.results) {
    const normalizedFile = String(item.file).replace(/\\/g, '/');
    const timeSec = ((item.durationMs || 0) / 1000).toFixed(3);
    if (item.passed) {
      lines.push(`    <testcase classname="backend" name="${escapeXml(normalizedFile)}" time="${timeSec}"/>`);
    } else {
      const message = item.error
        ? item.error
        : `Process exited with status ${item.status}${item.signal ? ` (signal ${item.signal})` : ''}`;
      lines.push(`    <testcase classname="backend" name="${escapeXml(normalizedFile)}" time="${timeSec}">`);
      lines.push(`      <failure message="${escapeXml(message)}">${escapeXml(item.failureExcerpt || message)}</failure>`);
      lines.push('    </testcase>');
    }
  }
  lines.push('  </testsuite>');
  lines.push('</testsuites>');
  return lines.join('\n') + '\n';
}

export function formatMarkdownSummary(summary) {
  const totalTimeSec = (
    summary.results.reduce((acc, item) => acc + (item.durationMs || 0), 0) / 1000
  ).toFixed(1);
  const lines = [
    '### Backend Test Results',
    '',
    '| Group | Node | Total | Passed | Failed | Duration |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
    `| \`${summary.group}\` | \`${summary.node}\` | ${summary.total} | ${summary.passed} | ${summary.failed} | ${totalTimeSec}s |`,
    ''
  ];
  const failures = summary.results.filter(item => !item.passed);
  if (failures.length > 0) {
    lines.push('#### Failed Backend Test Files', '');
    for (const item of failures) {
      const normalizedFile = String(item.file).replace(/\\/g, '/');
      const statusLabel = item.error
        ? item.error
        : `exit ${item.status}${item.signal ? ` (${item.signal})` : ''}`;
      const excerpt = (item.failureExcerpt || statusLabel).replace(/```/g, '`\u200b``');
      lines.push(`<details><summary><code>${normalizedFile}</code> (${statusLabel}, ${item.durationMs}ms)</summary>`, '');
      lines.push('```text');
      lines.push(excerpt);
      lines.push('```', '');
      lines.push('</details>', '');
    }
  }
  return lines.join('\n');
}

export function runTestFile(file, { root = projectRoot, timeout = DEFAULT_TIMEOUT_MS, coverageDir = '' } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'cai-test-'));
  const started = Date.now();
  try {
    const env = createTestEnvironment(directory);
    if (coverageDir) {
      const resolvedCoverageDir = path.resolve(root, coverageDir);
      mkdirSync(resolvedCoverageDir, { recursive: true });
      env.NODE_V8_COVERAGE = resolvedCoverageDir;
    }
    const child = spawnSync(process.execPath, ['--unhandled-rejections=strict', file], {
      cwd: root, env, encoding: 'utf8',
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

const USAGE = 'Usage: node scripts/run-tests.js [--unit|--api|--e2e] [--list] [--filter <pattern>] [test-file ...]';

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
    if (arg === '--unit' || arg === '--api' || arg === '--e2e') {
      const nextGroup = arg.slice(2);
      if (groupSet && group !== nextGroup) {
        throw new Error(`Cannot combine --${group} and --${nextGroup}. ${USAGE}`);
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

export function runTests({
  root = projectRoot,
  group = 'all',
  files = [],
  filter = '',
  reportPath = '',
  junitPath = '',
  summaryPath = '',
  coverageDir = '',
  githubActions = process.env.GITHUB_ACTIONS === 'true',
  quiet = false
} = {}) {
  const selectedFiles = selectTests({ root, group, files, filter });
  if (selectedFiles.length === 0) {
    const qualifier = filter ? ` matching filter "${filter}"` : '';
    throw new Error(`No tests found for group: ${group}${qualifier}`);
  }
  const results = [];
  for (const file of selectedFiles) {
    if (!quiet) console.log('\n--- ' + file + ' ---');
    const result = runTestFile(file, { root, coverageDir });
    results.push(result);
    if (!quiet) {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      if (result.error) console.error(result.error);
      if (!result.passed && githubActions) {
        console.log(formatGithubErrorAnnotation(result));
      }
      console.log((result.passed ? 'PASS ' : 'FAIL ') + file + ' (' + result.durationMs + 'ms)');
    }
  }
  const failed = results.filter(result => !result.passed).length;
  const summary = {
    node: process.version,
    group,
    total: results.length,
    passed: results.length - failed,
    failed,
    results: results.map(({ stdout, stderr, ...result }) => {
      if (result.passed) return result;
      return { ...result, failureExcerpt: buildFailureExcerpt({ ...result, stdout, stderr }) };
    })
  };
  if (reportPath) {
    const destination = path.resolve(root, reportPath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, JSON.stringify(summary, null, 2) + '\n');
  }
  if (junitPath) {
    const destination = path.resolve(root, junitPath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, formatJUnitXml(summary));
  }
  if (summaryPath) {
    const destination = path.resolve(root, summaryPath);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, formatMarkdownSummary(summary));
  }
  if (!quiet) console.log('\n' + summary.passed + '/' + summary.total + ' test files passed; ' + failed + ' failed.');
  return summary;
}

export function parseCliArgs(args) {
  let group = null;
  let list = false;
  for (const arg of args) {
    if (arg === '--list') {
      if (list) throw new Error('Usage: node scripts/run-tests.js [--unit|--api|--e2e] [--list]');
      list = true;
    } else if (arg === '--unit' || arg === '--api' || arg === '--e2e') {
      if (group) throw new Error('Usage: node scripts/run-tests.js [--unit|--api|--e2e] [--list]');
      group = arg.slice(2);
    } else {
      throw new Error('Usage: node scripts/run-tests.js [--unit|--api|--e2e] [--list]');
    }
  }
  return { group: group || 'all', list };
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
        reportPath: process.env.TEST_REPORT_PATH || '',
        junitPath: process.env.TEST_JUNIT_PATH || '',
        summaryPath: process.env.TEST_SUMMARY_PATH || '',
        coverageDir: process.env.TEST_COVERAGE_DIR || process.env.NODE_V8_COVERAGE || ''
      });
      process.exitCode = summary.failed ? 1 : 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
