#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

/**
 * Ensures a local .env file exists at root by copying .env.example if absent
 * and guaranteeing NODE_ENV=development is set in newly created files.
 */
export function ensureEnvFile(root = projectRoot) {
  const envPath = path.join(root, '.env');
  const examplePath = path.join(root, '.env.example');

  if (existsSync(envPath)) {
    return { created: false, envPath };
  }

  let content = existsSync(examplePath) ? readFileSync(examplePath, 'utf8') : '';
  if (/^\s*NODE_ENV\s*=/m.test(content)) {
    content = content.replace(/^\s*NODE_ENV\s*=.*$/m, 'NODE_ENV=development');
  } else {
    content = `NODE_ENV=development\n${content}`;
  }

  writeFileSync(envPath, content, 'utf8');
  return { created: true, envPath };
}

export function runDevSetup({ root = projectRoot, stdio = 'inherit' } = {}) {
  const { created, envPath } = ensureEnvFile(root);
  if (created) {
    console.log(`[dev:setup] Created ${path.relative(root, envPath) || '.env'} from .env.example with NODE_ENV=development.`);
  } else {
    console.log(`[dev:setup] Keeping existing ${path.relative(root, envPath) || '.env'}.`);
  }

  const initScript = path.join(root, 'scripts', 'init-database.js');
  const child = spawnSync(process.execPath, [initScript], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV || 'development'
    },
    stdio
  });

  if (child.error) {
    throw child.error;
  }

  return {
    created,
    status: child.status ?? 1
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runDevSetup();
    process.exitCode = result.status;
  } catch (error) {
    console.error('[dev:setup] Failed:', error.message);
    process.exitCode = 1;
  }
}
