/**
 * Root postinstall hook.
 * On Render, the backend service also serves the unified Next.js UI via SSR, so the
 * Next.js server build (nextjs-frontend/.next) must exist after dependency installation.
 * Everywhere else (local dev, CI, tests) this is a no-op.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function shouldBuildFrontend(env = process.env) {
  if (env.SKIP_FRONTEND_BUILD === '1') return false;
  return env.RENDER === 'true';
}

export function getFrontendBuildEnv(env = process.env) {
  return {
    ...env,
    SKIP_NEXT_BUILD_CHECKS: '1',
  };
}

function run(command, args, cwd, env = process.env) {
  console.log(`[render-postinstall] ${command} ${args.join(' ')}`);
  const res = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) {
    console.error(`[render-postinstall] failed: ${command} ${args.join(' ')} (exit ${res.status})`);
    process.exit(res.status ?? 1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!shouldBuildFrontend()) {
    process.exit(0);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const frontend = path.join(root, 'nextjs-frontend');
  run('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], frontend);
  run('npm', ['run', 'build:app'], frontend, getFrontendBuildEnv());
}
