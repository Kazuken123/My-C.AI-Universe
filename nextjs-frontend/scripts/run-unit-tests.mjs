import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createTestEnvironment } from '../../scripts/run-tests.js';

const frontendDir = fileURLToPath(new URL('../', import.meta.url));
const unitDir = path.join(frontendDir, 'tests', 'unit');

const unitFiles = readdirSync(unitDir)
  .filter((name) => /\.test\.mjs$/.test(name))
  .sort()
  .map((name) => path.join('tests', 'unit', name));

if (unitFiles.length === 0) {
  console.error('No frontend unit test files found in tests/unit/');
  process.exit(1);
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'cai-frontend-unit-'));
try {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--test', ...unitFiles],
    {
      cwd: frontendDir,
      env: createTestEnvironment(tempDir),
      stdio: 'inherit',
      windowsHide: true,
    }
  );
  if (result.error) {
    console.error(result.error.message);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
} finally {
  if (
    path.dirname(path.resolve(tempDir)) === path.resolve(tmpdir()) &&
    path.basename(tempDir).startsWith('cai-frontend-unit-')
  ) {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
  }
}
