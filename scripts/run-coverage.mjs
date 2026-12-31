import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseCliArgs, runTests } from './run-tests.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

function runCoverage() {
  const { group, list } = parseCliArgs(process.argv.slice(2));
  if (list) {
    throw new Error('Usage: node scripts/run-coverage.mjs [--unit|--api|--e2e]');
  }

  const v8Dir = mkdtempSync(path.join(tmpdir(), 'cai-v8-cov-'));
  const reportDir = path.resolve(projectRoot, process.env.COVERAGE_REPORT_DIR || 'coverage');
  mkdirSync(reportDir, { recursive: true });

  try {
    const summary = runTests({
      root: projectRoot,
      group,
      reportPath: process.env.TEST_REPORT_PATH || '',
      junitPath: process.env.TEST_JUNIT_PATH || '',
      summaryPath: process.env.TEST_SUMMARY_PATH || '',
      coverageDir: v8Dir
    });

    const c8Bin = path.join(projectRoot, 'node_modules', 'c8', 'bin', 'c8.js');
    const c8Result = spawnSync(
      process.execPath,
      [
        c8Bin,
        'report',
        '--temp-directory', v8Dir,
        '--reports-dir', reportDir,
        '--reporter=text-summary',
        '--reporter=lcov',
        '--reporter=json-summary',
        '--include=server.js',
        '--include=backend/**',
        '--include=shared/**'
      ],
      {
        cwd: projectRoot,
        stdio: 'inherit',
        windowsHide: true
      }
    );

    if (c8Result.error) {
      console.error('Failed to run c8 report:', c8Result.error.message);
      process.exitCode = 1;
      return;
    }
    if (c8Result.status !== 0) {
      console.error('c8 report exited with status', c8Result.status);
      process.exitCode = 1;
      return;
    }

    process.exitCode = summary.failed ? 1 : 0;
  } finally {
    if (
      path.dirname(path.resolve(v8Dir)) === path.resolve(tmpdir()) &&
      path.basename(v8Dir).startsWith('cai-v8-cov-')
    ) {
      rmSync(v8Dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

try {
  runCoverage();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
