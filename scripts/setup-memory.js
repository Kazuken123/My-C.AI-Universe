#!/usr/bin/env node

/**
 * Setup script for the optional Python sentence-transformers memory microservice
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_MEMORY_SERVICE_DIR = path.join(PROJECT_ROOT, 'memory-service');

export function detectPythonCommand({ execFileSyncImpl = execFileSync, logger = console } = {}) {
  try {
    const v = execFileSyncImpl('python', ['--version'], { encoding: 'utf-8' });
    logger.log('✅ Python found:', String(v).trim());
    return 'python';
  } catch {
    try {
      const v3 = execFileSyncImpl('python3', ['--version'], { encoding: 'utf-8' });
      logger.log('✅ Python3 found:', String(v3).trim());
      return 'python3';
    } catch {
      throw new Error('Python not found. Note: Built-in Node.js semantic memory still works out-of-the-box!');
    }
  }
}

export function setupMemoryService({
  memoryServiceDir = DEFAULT_MEMORY_SERVICE_DIR,
  execFileSyncImpl = execFileSync,
  fsImpl = fs,
  logger = console
} = {}) {
  logger.log('Setting up Python memory service...');

  const pythonCmd = detectPythonCommand({ execFileSyncImpl, logger });

  if (!fsImpl.existsSync(memoryServiceDir)) {
    throw new Error('memory-service directory not found');
  }

  logger.log('Installing Python dependencies from memory-service/requirements.txt...');
  execFileSyncImpl(pythonCmd, ['-m', 'pip', 'install', '-r', 'requirements.txt'], {
    cwd: memoryServiceDir,
    stdio: 'inherit'
  });
  logger.log('✅ Python memory service dependencies installed!');
  return { pythonCmd, memoryServiceDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    setupMemoryService();
  } catch (error) {
    console.error('❌ Failed to setup Python memory service:', error.message);
    process.exit(1);
  }
}
