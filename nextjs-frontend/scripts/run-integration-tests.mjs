import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createTestEnvironment } from '../../scripts/run-tests.js';

const frontendRoot = fileURLToPath(new URL('../', import.meta.url));
const directory = mkdtempSync(path.join(tmpdir(), 'cai-frontend-integration-'));

try {
  const child = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--test', 'tests/integration/m2-adversarial-stress.test.mjs'],
    {
      cwd: frontendRoot,
      env: createTestEnvironment(directory),
      stdio: 'inherit',
      windowsHide: true,
    }
  );
  if (child.error) {
    console.error(child.error.message);
    process.exitCode = 1;
  } else {
    process.exitCode = child.status ?? 1;
  }
} finally {
  if (
    path.dirname(path.resolve(directory)) === path.resolve(tmpdir()) &&
    path.basename(directory).startsWith('cai-frontend-integration-')
  ) {
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  } else {
    console.error('Refusing cleanup outside the test temporary directory:', directory);
  }
}
