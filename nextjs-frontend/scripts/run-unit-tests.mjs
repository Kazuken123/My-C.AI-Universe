import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultMinLines = 80;
const envMinLines = process.env.FRONTEND_COVERAGE_LINES !== undefined
  ? Number(process.env.FRONTEND_COVERAGE_LINES)
  : defaultMinLines;

if (!Number.isFinite(envMinLines) || envMinLines < 0 || envMinLines > 100) {
  console.error(`Invalid FRONTEND_COVERAGE_LINES value: ${process.env.FRONTEND_COVERAGE_LINES}`);
  process.exit(1);
}

const unitTestsDir = path.join(frontendRoot, 'tests', 'unit');
const unitTestFiles = readdirSync(unitTestsDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.posix.join('tests/unit', name));

if (unitTestFiles.length === 0) {
  console.error('No frontend unit test files found in tests/unit.');
  process.exit(1);
}

const args = [
  '--experimental-strip-types',
  '--experimental-test-coverage',
  '--test-coverage-include=lib/**/*.ts',
  '--test-coverage-include=types/**/*.ts',
  ...(envMinLines > 0 ? [`--test-coverage-lines=${envMinLines}`] : []),
  '--test',
  ...unitTestFiles
];

const result = spawnSync(process.execPath, args, {
  cwd: path.resolve(frontendRoot),
  stdio: 'inherit',
  windowsHide: true
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
