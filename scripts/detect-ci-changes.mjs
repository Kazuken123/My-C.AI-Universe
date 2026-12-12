import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALL_TRUE = Object.freeze({
  runtime: true,
  backend: true,
  frontend: true,
  relay: true,
  memory_service: true
});

const ALL_FALSE = Object.freeze({
  runtime: false,
  backend: false,
  frontend: false,
  relay: false,
  memory_service: false
});

const ZERO_SHA_RE = /^0+$/;

const NON_RUNTIME_DOC_OR_GOVERNANCE_PATTERNS = [
  /^docs\//,
  /^notebooks\//,
  /^\.agents\//,
  /\.md$/i,
  /^\.gitignore$/,
  /^\.github\/ISSUE_TEMPLATE\//,
  /^\.github\/PULL_REQUEST_TEMPLATE\.md$/i,
  /^\.github\/CODEOWNERS$/
];

const RELAY_PATTERN = /^gemini-relay\//;
const FRONTEND_PATTERN = /^nextjs-frontend\//;
const SHARED_PATTERN = /^shared\//;
const MEMORY_SERVICE_PATTERN = /^memory-service\//;
const WORKFLOW_PATTERN = /^\.github\/workflows\//;
const BACKEND_ONLY_PATTERNS = [
  /^backend\//,
  /^server\.js$/,
  /^scripts\//,
  /^tests\//,
  /^\.node-version$/,
  /^\.env\.example$/
];
const BACKEND_AND_RELAY_FILES = new Set([
  'package.json',
  'package-lock.json',
  'eslint.config.mjs',
  'scripts/check-syntax.js',
  'tests/gemini-relay.test.mjs'
]);

export function normalizeChangedPath(filePath) {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function isNonRuntimeDocOrGovernance(filePath) {
  const normalized = normalizeChangedPath(filePath);
  if (!normalized) return true;
  return NON_RUNTIME_DOC_OR_GOVERNANCE_PATTERNS.some(re => re.test(normalized));
}

export function classifyChangedFiles(files) {
  const result = { ...ALL_FALSE };

  for (const rawFile of files || []) {
    const file = normalizeChangedPath(rawFile);
    if (!file) continue;

    if (isNonRuntimeDocOrGovernance(file)) {
      continue;
    }

    if (RELAY_PATTERN.test(file)) {
      result.relay = true;
      continue;
    }

    // All remaining paths affect the Render runtime or CI pipeline.
    result.runtime = true;

    if (WORKFLOW_PATTERN.test(file)) {
      result.backend = true;
      result.frontend = true;
      result.relay = true;
      result.memory_service = true;
      continue;
    }

    if (SHARED_PATTERN.test(file)) {
      result.backend = true;
      result.frontend = true;
      continue;
    }

    if (FRONTEND_PATTERN.test(file)) {
      result.frontend = true;
      continue;
    }

    if (MEMORY_SERVICE_PATTERN.test(file)) {
      result.memory_service = true;
      result.backend = true;
      continue;
    }

    if (BACKEND_AND_RELAY_FILES.has(file)) {
      result.backend = true;
      result.relay = true;
      continue;
    }

    if (BACKEND_ONLY_PATTERNS.some(re => re.test(file))) {
      result.backend = true;
      continue;
    }

    // Fail-safe: unrecognized non-doc paths trigger full validation.
    result.backend = true;
    result.frontend = true;
    result.relay = true;
    result.memory_service = true;
  }

  return result;
}

function defaultRunGitDiff({ baseSha, headSha, eventName, cwd }) {
  execFileSync('git', ['cat-file', '-e', `${baseSha}^{commit}`], { cwd, stdio: 'ignore' });
  execFileSync('git', ['cat-file', '-e', `${headSha}^{commit}`], { cwd, stdio: 'ignore' });
  const range = eventName === 'pull_request' ? `${baseSha}...${headSha}` : `${baseSha}..${headSha}`;
  const stdout = execFileSync('git', ['diff', '--name-only', range], { cwd, encoding: 'utf8' });
  return stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

export function detectCiChanges({
  eventName = process.env.GITHUB_EVENT_NAME || '',
  baseSha = process.env.CI_BASE_SHA || '',
  headSha = process.env.CI_HEAD_SHA || 'HEAD',
  cwd = process.cwd(),
  runGitDiff = defaultRunGitDiff
} = {}) {
  if (eventName === 'workflow_dispatch') {
    return { ...ALL_TRUE, reason: 'workflow_dispatch', files: [] };
  }

  const trimmedBase = String(baseSha || '').trim();
  if (!trimmedBase || ZERO_SHA_RE.test(trimmedBase)) {
    return { ...ALL_TRUE, reason: 'missing_base_sha', files: [] };
  }

  try {
    const files = runGitDiff({ baseSha: trimmedBase, headSha, eventName, cwd });
    const flags = classifyChangedFiles(files);
    return { ...flags, reason: 'git_diff', files };
  } catch {
    return { ...ALL_TRUE, reason: 'git_diff_unavailable', files: [] };
  }
}

export function writeGitHubOutputs(outputs, outputPath = process.env.GITHUB_OUTPUT) {
  if (!outputPath) return;
  const lines = ['runtime', 'backend', 'frontend', 'relay', 'memory_service']
    .map(key => `${key}=${outputs[key] ? 'true' : 'false'}`)
    .join('\n') + '\n';
  appendFileSync(outputPath, lines, 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = detectCiChanges();
  writeGitHubOutputs(result);
  console.log(JSON.stringify({
    reason: result.reason,
    changedFiles: result.files.length,
    outputs: {
      runtime: result.runtime,
      backend: result.backend,
      frontend: result.frontend,
      relay: result.relay,
      memory_service: result.memory_service
    }
  }, null, 2));
}
