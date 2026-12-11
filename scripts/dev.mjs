#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

export function createLinePrefixer(prefix, write) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += String(chunk);
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        write(`${prefix}${line}\n`);
      }
    },
    flush() {
      if (buffer.length > 0) {
        write(`${prefix}${buffer}\n`);
        buffer = '';
      }
    }
  };
}

export function buildDevCommands(platform = process.platform, execPath = process.execPath) {
  const npmCmd = platform === 'win32' ? 'npm.cmd' : 'npm';
  return [
    {
      name: 'backend',
      prefix: '[backend] ',
      command: execPath,
      args: ['--watch', 'server.js']
    },
    {
      name: 'frontend',
      prefix: '[frontend] ',
      command: npmCmd,
      args: ['--prefix', 'nextjs-frontend', 'run', 'dev']
    }
  ];
}

export function runDev({ root = projectRoot } = {}) {
  const childEnv = {
    ...process.env,
    NODE_ENV: 'development'
  };

  const isPosix = process.platform !== 'win32';
  const specs = buildDevCommands();
  const children = [];
  let shuttingDown = false;
  let exitCode = 0;

  function signalChild(child, signal) {
    if (child.exitCode !== null || child.killed) return;
    try {
      if (isPosix && child.pid) {
        process.kill(-child.pid, signal);
      } else {
        child.kill(signal);
      }
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Ignore already-exited child processes
      }
    }
  }

  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      signalChild(child, signal);
    }
    const forceTimer = setTimeout(() => {
      for (const child of children) {
        signalChild(child, 'SIGKILL');
      }
    }, 3000);
    forceTimer.unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  let remaining = specs.length;

  for (const spec of specs) {
    const child = spawn(spec.command, spec.args, {
      cwd: root,
      env: childEnv,
      detached: isPosix,
      stdio: ['inherit', 'pipe', 'pipe']
    });

    const outPrefixer = createLinePrefixer(spec.prefix, text => process.stdout.write(text));
    const errPrefixer = createLinePrefixer(spec.prefix, text => process.stderr.write(text));

    child.stdout?.on('data', chunk => outPrefixer.push(chunk));
    child.stderr?.on('data', chunk => errPrefixer.push(chunk));

    child.on('error', err => {
      errPrefixer.flush();
      process.stderr.write(`${spec.prefix}Failed to start: ${err.message}\n`);
      exitCode = 1;
      shutdown('SIGTERM');
    });

    child.on('exit', (code, signal) => {
      outPrefixer.flush();
      errPrefixer.flush();
      remaining -= 1;

      if (!shuttingDown) {
        if (code && code !== 0) {
          exitCode = code;
        } else if (signal) {
          exitCode = 1;
        }
        shutdown('SIGTERM');
      }

      if (remaining === 0) {
        process.exitCode = exitCode;
      }
    });

    children.push(child);
  }

  return children;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDev();
}
