import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const defaultFrontendRoot = fileURLToPath(new URL('../', import.meta.url));

export function discoverFrontendUnitTests(frontendRoot = defaultFrontendRoot) {
  const unitDir = path.join(frontendRoot, 'tests', 'unit');
  return readdirSync(unitDir)
    .filter((name) => /\.test\.mjs$/.test(name))
    .sort()
    .map((name) => path.join('tests', 'unit', name));
}

export function runFrontendUnitTests(frontendRoot = defaultFrontendRoot) {
  const files = discoverFrontendUnitTests(frontendRoot);
  if (files.length === 0) {
    throw new Error('No frontend unit tests found in tests/unit');
  }

  const child = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--test', ...files],
    {
      cwd: frontendRoot,
      stdio: 'inherit',
      windowsHide: true,
    }
  );

  if (child.error) {
    throw child.error;
  }

  return child.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = runFrontendUnitTests();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
