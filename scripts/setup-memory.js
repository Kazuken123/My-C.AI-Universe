#!/usr/bin/env node

/**
 * Setup script for the optional Python sentence-transformers memory microservice.
 * Creates an isolated virtual environment at memory-service/.venv and installs dependencies.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const MEMORY_SERVICE_DIR = path.join(PROJECT_ROOT, 'memory-service');

export function getVenvDir(serviceDir = MEMORY_SERVICE_DIR) {
  return path.join(serviceDir, '.venv');
}

export function getVenvPythonPath(serviceDir = MEMORY_SERVICE_DIR, platform = process.platform) {
  const venvDir = getVenvDir(serviceDir);
  return platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python');
}

export function detectSystemPython(platform = process.platform, runner = execFileSync) {
  const candidates = platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    try {
      const version = runner(cmd, ['--version'], { encoding: 'utf-8' });
      return { cmd, version: String(version).trim() };
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export function setupMemoryService({
  serviceDir = MEMORY_SERVICE_DIR,
  platform = process.platform,
  runner = execFileSync
} = {}) {
  console.log('Setting up Python memory service...');

  const detected = detectSystemPython(platform, runner);
  if (!detected) {
    console.error('❌ Python not found. Note: Built-in Node.js semantic memory still works out-of-the-box!');
    return false;
  }
  console.log(`✅ Python found (${detected.cmd}): ${detected.version}`);

  if (!fs.existsSync(serviceDir)) {
    console.error('❌ memory-service directory not found');
    return false;
  }

  const venvDir = getVenvDir(serviceDir);
  const venvPython = getVenvPythonPath(serviceDir, platform);

  if (!fs.existsSync(venvPython)) {
    console.log(`Creating Python virtual environment at ${venvDir}...`);
    runner(detected.cmd, ['-m', 'venv', venvDir], {
      cwd: serviceDir,
      stdio: 'inherit'
    });
  } else {
    console.log(`✅ Reusing existing virtual environment at ${venvDir}`);
  }

  console.log('Installing Python dependencies into memory-service/.venv from requirements.txt...');
  runner(venvPython, ['-m', 'pip', 'install', '-r', 'requirements.txt'], {
    cwd: serviceDir,
    stdio: 'inherit'
  });
  console.log('✅ Python memory service dependencies installed in memory-service/.venv!');
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const ok = setupMemoryService();
    if (!ok) process.exit(1);
  } catch (error) {
    console.error('❌ Failed to set up Python memory service:', error.message);
    process.exit(1);
  }
}
