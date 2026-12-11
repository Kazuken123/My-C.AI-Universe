import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkArchitecture,
  checkCssDeduplication,
  checkStaticGrepTests,
  CSS_SHIMS
} from '../scripts/check-architecture.mjs';

function makeTempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-arch-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('checkArchitecture passes on the live repository including CSS dedup and static-grep gates', () => {
  const report = checkArchitecture();
  assert.equal(report.ok, true, JSON.stringify(report, null, 2));
  assert.deepEqual(report.cssDeduplicationViolations, []);
  assert.deepEqual(report.staticGrepViolations, []);
});

test('checkStaticGrepTests blocks new unlisted readFileSync source-grep tests', t => {
  const root = makeTempRoot(t);
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });

  const readCall = 'read' + 'FileSync';

  // Behavioral test that reads a temp file is allowed
  fs.writeFileSync(
    path.join(root, 'tests', 'temp-fixture.test.js'),
    `import fs from 'node:fs';\nconst data = fs.${readCall}('/tmp/fixture.json', 'utf8');\n`
  );

  // New static source-grep test targeting backend/ must be blocked
  fs.writeFileSync(
    path.join(root, 'tests', 'new-static-grep.test.js'),
    `import fs from 'node:fs';\nconst src = fs.${readCall}('backend/services/auth.service.js', 'utf8');\n`
  );

  // New static source-grep test targeting memory-service/ via path.join must be blocked
  fs.writeFileSync(
    path.join(root, 'tests', 'new-python-grep.test.mjs'),
    `import { ${readCall} } from 'node:fs';\nimport path from 'node:path';\nconst src = ${readCall}(path.join(process.cwd(), 'memory-service', 'memory_service.py'), 'utf8');\n`
  );

  const violations = checkStaticGrepTests(root, new Set());
  assert.equal(violations.length, 2);
  assert.match(violations[0], /tests\/new-python-grep\.test\.mjs/);
  assert.match(violations[1], /tests\/new-static-grep\.test\.js/);
});

test('checkCssDeduplication detects broken CSS shims and re-added public/js mirrors', t => {
  const root = makeTempRoot(t);
  const appDir = path.join(root, 'nextjs-frontend', 'app');
  const stylesDir = path.join(root, 'nextjs-frontend', 'styles');
  const publicJsDir = path.join(root, 'nextjs-frontend', 'public', 'js');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(stylesDir, { recursive: true });
  fs.mkdirSync(publicJsDir, { recursive: true });

  for (const name of CSS_SHIMS) {
    fs.writeFileSync(path.join(stylesDir, `${name}.css`), '/* source */\n');
    fs.writeFileSync(path.join(appDir, `${name}.css`), `@import '../styles/${name}.css';\n`);
  }
  assert.deepEqual(checkCssDeduplication(root), []);

  // Break auth.css shim and re-add a forbidden public/js mirror
  fs.writeFileSync(path.join(appDir, 'auth.css'), 'body { color: red; }\n');
  fs.writeFileSync(path.join(publicJsDir, 'orbit-motion.js'), '// duplicate mirror\n');

  const violations = checkCssDeduplication(root);
  assert.equal(violations.length, 2);
  assert.match(violations[0], /nextjs-frontend\/app\/auth\.css/);
  assert.match(violations[1], /nextjs-frontend\/public\/js\/orbit-motion\.js/);
});
