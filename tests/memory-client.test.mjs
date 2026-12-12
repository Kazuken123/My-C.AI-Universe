import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { memoryClient } from '../backend/ai/memory/memoryClient.js';
import { getVenvPythonPath, setupMemoryService } from '../scripts/setup-memory.js';

test('MemoryClient.resolvePythonPath prefers memory-service/.venv binary when it exists', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-mem-venv-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // Without .venv, falls back to system python3 / python
  assert.equal(memoryClient.resolvePythonPath(tmpDir, 'linux'), 'python3');
  assert.equal(memoryClient.resolvePythonPath(tmpDir, 'win32'), 'python');

  // With POSIX .venv/bin/python present, prefers the venv binary
  const posixBin = path.join(tmpDir, '.venv', 'bin', 'python');
  fs.mkdirSync(path.dirname(posixBin), { recursive: true });
  fs.writeFileSync(posixBin, '');
  assert.equal(memoryClient.resolvePythonPath(tmpDir, 'linux'), posixBin);

  // With Windows .venv/Scripts/python.exe present, prefers the venv binary
  const winBin = path.join(tmpDir, '.venv', 'Scripts', 'python.exe');
  fs.mkdirSync(path.dirname(winBin), { recursive: true });
  fs.writeFileSync(winBin, '');
  assert.equal(memoryClient.resolvePythonPath(tmpDir, 'win32'), winBin);
});

test('MemoryClient.isAllowedServiceUrl enforces strict loopback-only SSRF allowlist', () => {
  assert.equal(memoryClient.isAllowedServiceUrl('http://localhost:5001'), true);
  assert.equal(memoryClient.isAllowedServiceUrl('http://127.0.0.1:5001'), true);
  assert.equal(memoryClient.isAllowedServiceUrl('http://[::1]:5001'), true);
  assert.equal(memoryClient.isAllowedServiceUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(memoryClient.isAllowedServiceUrl('https://evil.example.com:5001'), false);
  assert.equal(memoryClient.isAllowedServiceUrl('file:///etc/passwd'), false);
});

test('setupMemoryService creates memory-service/.venv and installs requirements inside the venv', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-setup-mem-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const calls = [];
  const fakeRunner = (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts?.cwd });
    if (args[0] === '--version') return 'Python 3.12.4\n';
    return '';
  };

  const ok = setupMemoryService({
    serviceDir: tmpDir,
    platform: 'linux',
    runner: fakeRunner
  });

  assert.equal(ok, true);
  const expectedVenvDir = path.join(tmpDir, '.venv');
  const expectedVenvPython = getVenvPythonPath(tmpDir, 'linux');
  assert.deepEqual(calls, [
    { cmd: 'python3', args: ['--version'], cwd: undefined },
    { cmd: 'python3', args: ['-m', 'venv', expectedVenvDir], cwd: tmpDir },
    { cmd: expectedVenvPython, args: ['-m', 'pip', 'install', '-r', 'requirements.txt'], cwd: tmpDir }
  ]);
});
