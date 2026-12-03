import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildNotebookLmPacks } from '../scripts/sync-notebooklm-packs.mjs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notebooklm-packs-test-'));

try {
  execFileSync('git', ['init'], { cwd: tempDir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tempDir, windowsHide: true });

  fs.mkdirSync(path.join(tempDir, 'backend'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, '.agents', 'rules'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, 'data', 'training'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, 'graphify-out'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, 'docs', 'audits', '2026-10-27'), { recursive: true });

  fs.writeFileSync(path.join(tempDir, 'README.md'), '# Sample Project\n\nOverview text.', 'utf8');
  fs.writeFileSync(path.join(tempDir, '.agents', 'rules', 'graphify.md'), '# Graphify Rule', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'graphify-out', 'GRAPH_REPORT.md'), '# Graph Report\n\nNodes.', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'SECURITY_AUDIT.md'), '# Security Audit\n\nFinding details.', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'docs', 'project-mistakes.md'), '# Project Mistakes\n\nTurso test accounts.', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'docs', 'audits', '2026-10-27', 'REPORT.md'), '# Audit Report', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'backend', 'a.js'), 'export const a = "' + 'hello world '.repeat(35) + '";\n', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'backend', 'b.js'), 'export const b = "' + 'second file '.repeat(35) + '";\n', 'utf8');
  fs.writeFileSync(path.join(tempDir, 'data', 'training', 'ignored.jsonl'), '{"prompt":"skip"}\n', 'utf8');

  execFileSync('git', ['add', '.'], { cwd: tempDir, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'init sample repo'], { cwd: tempDir, windowsHide: true });

  // Untracked non-gitignored rule file added after commit must still be included automatically.
  fs.writeFileSync(path.join(tempDir, '.agents', 'rules', 'notebooklm.md'), '# NotebookLM Rule', 'utf8');

  const first = buildNotebookLmPacks({
    repoRoot: tempDir,
    outDirName: '.notebooklm-packs',
    maxWordsPerPart: 60
  });

  const corePack = first.packs.find((p) => p.fileName === '01-core-docs-and-rules.md');
  assert.ok(corePack, 'Core docs pack should be generated');
  assert.equal(corePack.changed, true);

  const coreContent = fs.readFileSync(path.join(tempDir, '.notebooklm-packs', corePack.fileName), 'utf8');
  assert.match(coreContent, /GRAPH_REPORT\.md/, 'Should include local graphify report');
  assert.match(coreContent, /graphify\.md/, 'Should include graphify.md rule');
  assert.match(coreContent, /notebooklm\.md/, 'Should include untracked non-gitignored files');
  assert.doesNotMatch(coreContent, /ignored\.jsonl/, 'Should exclude jsonl training files');

  const auditParts = first.packs.filter((p) => p.fileName.startsWith('06-audits-mistakes-and-history'));
  assert.ok(auditParts.length >= 1, 'Audits & mistakes pack should be generated');
  const auditContent = auditParts
    .map((p) => fs.readFileSync(path.join(tempDir, '.notebooklm-packs', p.fileName), 'utf8'))
    .join('\n');
  assert.match(auditContent, /SECURITY_AUDIT\.md/, 'Should include root security audit');
  assert.match(auditContent, /project-mistakes\.md/, 'Should include project-only mistakes');
  assert.match(auditContent, /docs\/audits\/2026-10-27\/REPORT\.md/, 'Should include docs/audits reports');
  assert.match(auditContent, /init sample repo/, 'Should include git commit history');

  const backendParts = first.packs.filter((p) => p.fileName.startsWith('02-backend-code'));
  assert.equal(backendParts.length, 2, 'Backend pack should split into 2 parts when word limit is exceeded');
  assert.deepEqual(
    backendParts.map((p) => p.fileName),
    ['02-backend-code-part1.md', '02-backend-code-part2.md']
  );

  // Second run without edits must mark packs as unchanged.
  const second = buildNotebookLmPacks({
    repoRoot: tempDir,
    outDirName: '.notebooklm-packs',
    maxWordsPerPart: 60
  });
  assert.equal(second.packs.every((p) => p.changed === false), true, 'Unmodified packs should report changed=false');

  console.log('✅ [PASS] notebooklm-packs.test.mjs');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
