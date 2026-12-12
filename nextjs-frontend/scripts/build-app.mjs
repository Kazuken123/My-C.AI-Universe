import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const nextBin = require.resolve('next/dist/bin/next', { paths: [FRONTEND_DIR] });

const buildEnv = { ...process.env };
delete buildEnv.NEXT_EXPORT_STATIC;
buildEnv.NEXT_PUBLIC_APP_ROUTER_MODE = 'web';

const res = spawnSync(process.execPath, [nextBin, 'build'], {
  cwd: FRONTEND_DIR,
  stdio: 'inherit',
  env: buildEnv,
});

if (res.error) {
  console.error(res.error);
  process.exit(1);
}
process.exit(res.status ?? 1);
