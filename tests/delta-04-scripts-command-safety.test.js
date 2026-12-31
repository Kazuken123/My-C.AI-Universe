import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyPromptToClipboard, prepareAudit } from '../scripts/prepare-audit.js';
import { detectPythonCommand, setupMemoryService } from '../scripts/setup-memory.js';

const silentLogger = { log() {}, error() {} };

test('copyPromptToClipboard passes untrusted file paths only via AUDIT_PROMPT_FILE env var', () => {
  const calls = [];
  const maliciousPath = 'C:\\tmp\\audit"; Start-Process calc.exe; #.md';

  const copied = copyPromptToClipboard(maliciousPath, {
    platform: 'win32',
    env: { EXISTING_VAR: '1' },
    logger: silentLogger,
    execFileSyncImpl: (cmd, args, options) => {
      calls.push({ cmd, args, options });
      return '';
    }
  });

  assert.equal(copied, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'powershell');
  assert.deepEqual(calls[0].args, [
    '-NoProfile',
    '-Command',
    'Get-Content -Raw -Encoding UTF8 -LiteralPath $env:AUDIT_PROMPT_FILE | Set-Clipboard'
  ]);
  // The malicious path is never interpolated into any command argument
  for (const arg of calls[0].args) {
    assert.equal(arg.includes('Start-Process'), false);
    assert.equal(arg.includes(maliciousPath), false);
  }
  assert.equal(calls[0].options.env.AUDIT_PROMPT_FILE, maliciousPath);
  assert.equal(calls[0].options.env.EXISTING_VAR, '1');
});

test('copyPromptToClipboard skips powershell on non-Windows platforms', () => {
  let called = false;
  const copied = copyPromptToClipboard('/tmp/AUDIT_PROMPT.md', {
    platform: 'linux',
    logger: silentLogger,
    execFileSyncImpl: () => {
      called = true;
    }
  });
  assert.equal(copied, false);
  assert.equal(called, false);
});

test('prepareAudit runs repomix via execFileSync argument array and writes AUDIT_PROMPT.md', t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-audit-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const calls = [];
  const result = prepareAudit({
    projectRoot: tmpDir,
    platform: 'linux',
    logger: silentLogger,
    execFileSyncImpl: (cmd, args, options) => {
      calls.push({ cmd, args, options });
      fs.writeFileSync(path.join(tmpDir, 'repomix-output.xml'), '<repo />', 'utf8');
    }
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'npx');
  assert.deepEqual(calls[0].args, ['--yes', 'repomix']);
  assert.equal(calls[0].options.cwd, tmpDir);
  assert.equal(fs.existsSync(result.repomixConfigFile), true);
  assert.equal(fs.existsSync(result.promptOutputFile), true);
});

test('detectPythonCommand and setupMemoryService use execFileSync argument arrays with python3 fallback', t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-setup-mem-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const calls = [];
  const mockExecFileSync = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    if (cmd === 'python' && args[0] === '--version') {
      throw new Error('python not found');
    }
    if (cmd === 'python3' && args[0] === '--version') {
      return 'Python 3.12.0\n';
    }
    return '';
  };

  const detected = detectPythonCommand({ execFileSyncImpl: mockExecFileSync, logger: silentLogger });
  assert.equal(detected, 'python3');

  calls.length = 0;
  const result = setupMemoryService({
    memoryServiceDir: tmpDir,
    execFileSyncImpl: mockExecFileSync,
    logger: silentLogger
  });

  assert.equal(result.pythonCmd, 'python3');
  const pipCall = calls[calls.length - 1];
  assert.equal(pipCall.cmd, 'python3');
  assert.deepEqual(pipCall.args, ['-m', 'pip', 'install', '-r', 'requirements.txt']);
  assert.equal(pipCall.options.cwd, tmpDir);

  assert.throws(
    () => setupMemoryService({
      memoryServiceDir: path.join(tmpDir, 'missing-dir'),
      execFileSyncImpl: mockExecFileSync,
      logger: silentLogger
    }),
    /memory-service directory not found/
  );
});
