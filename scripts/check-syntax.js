import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const DEFAULT_TIMEOUT_MS = 15_000;
const IGNORED_RELATIVE_DIRS = new Set([
  path.normalize('scripts/eval/results')
]);

function resolveSyntaxConcurrency(explicit, envValue = process.env.SYNTAX_CONCURRENCY) {
  const raw = explicit !== undefined && explicit !== null && explicit !== '' ? explicit : envValue;
  if (raw === undefined || raw === null || raw === '') {
    return Math.max(1, Math.min(availableParallelism(), 4));
  }
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw >= 1) return raw;
    throw new Error('Invalid syntax concurrency: ' + raw);
  }
  const text = String(raw).trim();
  if (!/^[1-9]\d*$/.test(text)) {
    throw new Error('Invalid syntax concurrency: ' + raw);
  }
  return Number.parseInt(text, 10);
}

export function collectSyntaxFiles(root = defaultRoot) {
  function collect(directory) {
    const absDir = path.join(root, directory);
    if (!existsSync(absDir)) return [];
    return readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap(entry => {
        const relative = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (IGNORED_RELATIVE_DIRS.has(path.normalize(relative))) return [];
          return collect(relative);
        }
        return /\.(?:js|mjs)$/.test(entry.name) ? [relative] : [];
      });
  }

  return [
    ...['server.js', 'eslint.config.mjs', 'nextjs-frontend/next.config.mjs'].filter(f => existsSync(path.join(root, f))),
    ...['backend', 'shared', 'gemini-relay', 'cloud_training', 'nextjs-frontend/lib/scene', 'nextjs-frontend/scripts', 'nextjs-frontend/tests', 'scripts', 'tests'].flatMap(collect)
  ];
}

export function runSyntaxCheck(root = process.env.SYNTAX_CHECK_ROOT || defaultRoot) {
  const files = collectSyntaxFiles(root);
  let failures = 0;
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], {
      cwd: root, encoding: 'utf8', timeout: DEFAULT_TIMEOUT_MS, windowsHide: true
    });
    if (result.status !== 0 || result.error) {
      failures++;
      console.error('Syntax check failed: ' + file + '\n' + (result.stderr || result.error || result.signal));
    }
  }
  console.log('Checked ' + files.length + ' JavaScript files; ' + failures + ' failed.');
  return { checked: files.length, failures };
}

function checkSingleFileAsync(file, { root, timeout }) {
  return new Promise(resolve => {
    let settled = false;
    let timedOut = false;
    let spawnError = null;
    let killTimer = null;
    const stderrChunks = [];

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      const passed = !timedOut && !spawnError && code === 0;
      const detail = timedOut
        ? `spawn ETIMEDOUT: ${file} timed out after ${timeout}ms`
        : (stderr || spawnError?.message || signal || `Exit code ${code}`);
      resolve({ file, passed, detail });
    };

    const child = spawn(process.execPath, ['--check', file], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true
    });

    child.stderr.on('data', chunk => {
      stderrChunks.push(chunk);
    });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (!settled) child.kill('SIGKILL');
      }, 500);
      killTimer.unref();
    }, timeout);
    timeoutTimer.unref();

    child.on('error', err => {
      spawnError = err;
      finish(null, null);
    });

    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

export async function runSyntaxCheckAsync(
  root = process.env.SYNTAX_CHECK_ROOT || defaultRoot,
  { concurrency, timeout = DEFAULT_TIMEOUT_MS, quiet = false } = {}
) {
  const files = collectSyntaxFiles(root);
  const workerCount = Math.min(resolveSyntaxConcurrency(concurrency), files.length);
  const results = new Array(files.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < files.length) {
      const index = nextIndex++;
      results[index] = await checkSingleFileAsync(files[index], { root, timeout });
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  let failures = 0;
  for (const result of results) {
    if (!result.passed) {
      failures++;
      if (!quiet) {
        console.error('Syntax check failed: ' + result.file + '\n' + result.detail);
      }
    }
  }
  if (!quiet) {
    console.log('Checked ' + files.length + ' JavaScript files; ' + failures + ' failed.');
  }
  return { checked: files.length, failures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { failures } = await runSyntaxCheckAsync();
    process.exitCode = failures ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
