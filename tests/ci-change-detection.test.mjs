import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyChangedFiles, detectCiChanges } from '../scripts/detect-ci-changes.mjs';
import { collectSyntaxFiles } from '../scripts/check-syntax.js';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

describe('CI change detection classification', () => {
  it('marks docs, notebooks, agent rules, markdown, .gitignore, and governance files as non-runtime', () => {
    const result = classifyChangedFiles([
      'docs/CI.md',
      'docs/adr/0001-example.md',
      'notebooks/eval.ipynb',
      '.agents/rules/anti_overconfidence.md',
      'PROGRESS.md',
      'README.md',
      'CONTRIBUTING.md',
      '.gitignore',
      '.github/ISSUE_TEMPLATE/bug_report.yml',
      '.github/PULL_REQUEST_TEMPLATE.md',
      '.github/CODEOWNERS'
    ]);

    assert.deepEqual(result, {
      runtime: false,
      backend: false,
      frontend: false,
      relay: false,
      memory_service: false
    });
  });

  it('marks gemini-relay changes as relay-only and non-Render-runtime', () => {
    const result = classifyChangedFiles([
      'gemini-relay/api/relay.js',
      'gemini-relay/lib/relay.js',
      'gemini-relay/vercel.json',
      'gemini-relay/package.json'
    ]);

    assert.deepEqual(result, {
      runtime: false,
      backend: false,
      frontend: false,
      relay: true,
      memory_service: false
    });
  });

  it('marks backend, server.js, scripts, and tests as runtime + backend', () => {
    for (const file of ['backend/app.js', 'server.js', 'scripts/run-tests.js', 'tests/api.test.js']) {
      const result = classifyChangedFiles([file]);
      assert.deepEqual(result, {
        runtime: true,
        backend: true,
        frontend: false,
        relay: false,
        memory_service: false
      }, `Unexpected classification for ${file}`);
    }
  });

  it('marks shared/ changes as runtime + backend + frontend', () => {
    const result = classifyChangedFiles(['shared/domain/text-sanitize.js']);
    assert.deepEqual(result, {
      runtime: true,
      backend: true,
      frontend: true,
      relay: false,
      memory_service: false
    });
  });

  it('marks nextjs-frontend/ changes as runtime + frontend', () => {
    const result = classifyChangedFiles(['nextjs-frontend/app/page.tsx']);
    assert.deepEqual(result, {
      runtime: true,
      backend: false,
      frontend: true,
      relay: false,
      memory_service: false
    });
  });

  it('marks root package*.json and eslint config as runtime + backend + relay', () => {
    for (const file of ['package.json', 'package-lock.json', 'eslint.config.mjs', 'scripts/check-syntax.js', 'tests/gemini-relay.test.mjs']) {
      const result = classifyChangedFiles([file]);
      assert.deepEqual(result, {
        runtime: true,
        backend: true,
        frontend: false,
        relay: true,
        memory_service: false
      }, `Unexpected classification for ${file}`);
    }
  });

  it('marks memory-service/ changes as runtime + backend + memory_service', () => {
    const result = classifyChangedFiles(['memory-service/memory_service.py']);
    assert.deepEqual(result, {
      runtime: true,
      backend: true,
      frontend: false,
      relay: false,
      memory_service: true
    });
  });

  it('marks workflow edits for full validation', () => {
    const result = classifyChangedFiles(['.github/workflows/ci-cd.yml']);
    assert.deepEqual(result, {
      runtime: true,
      backend: true,
      frontend: true,
      relay: true,
      memory_service: true
    });
  });
});

describe('CI change detection event & fallback handling', () => {
  it('defaults all outputs to true on workflow_dispatch', () => {
    const result = detectCiChanges({
      eventName: 'workflow_dispatch',
      baseSha: 'abc123',
      runGitDiff: () => {
        throw new Error('should not invoke git diff on workflow_dispatch');
      }
    });

    assert.equal(result.reason, 'workflow_dispatch');
    assert.equal(result.runtime, true);
    assert.equal(result.backend, true);
    assert.equal(result.frontend, true);
    assert.equal(result.relay, true);
    assert.equal(result.memory_service, true);
  });

  it('defaults all outputs to true when base SHA is missing or all zeros', () => {
    for (const baseSha of ['', '0000000000000000000000000000000000000000']) {
      const result = detectCiChanges({
        eventName: 'push',
        baseSha,
        runGitDiff: () => {
          throw new Error('should not invoke git diff without a valid base SHA');
        }
      });

      assert.equal(result.reason, 'missing_base_sha');
      assert.equal(result.runtime, true);
      assert.equal(result.backend, true);
      assert.equal(result.frontend, true);
      assert.equal(result.relay, true);
      assert.equal(result.memory_service, true);
    }
  });

  it('falls back to all true when git diff fails', () => {
    const result = detectCiChanges({
      eventName: 'pull_request',
      baseSha: 'deadbeef',
      runGitDiff: () => {
        throw new Error('missing commit');
      }
    });

    assert.equal(result.reason, 'git_diff_unavailable');
    assert.equal(result.runtime, true);
    assert.equal(result.backend, true);
    assert.equal(result.frontend, true);
    assert.equal(result.relay, true);
    assert.equal(result.memory_service, true);
  });
});

describe('Syntax check coverage for gemini-relay', () => {
  it('includes gemini-relay/api/relay.js and gemini-relay/lib/relay.js', () => {
    const files = collectSyntaxFiles(repoRoot).map(f => f.split(path.sep).join('/'));
    assert.ok(files.includes('gemini-relay/api/relay.js'));
    assert.ok(files.includes('gemini-relay/lib/relay.js'));
  });
});
