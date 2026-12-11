import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkArchitecture,
  classifyNode,
  isAllowedDependency
} from '../scripts/check-architecture.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

function createFixture(t, files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'cai-arch-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('cai-arch-fixture-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(root, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }
  return root;
}

test('classifyNode classifies all backend layers, app, shared, and nextjs-frontend without legacy-ui', () => {
  assert.equal(classifyNode('server.js'), 'app');
  assert.equal(classifyNode('backend/app.js'), 'app');
  assert.equal(classifyNode('backend/config/env.js'), 'backend/config');
  assert.equal(classifyNode('backend/core/logger.js'), 'backend/core');
  assert.equal(classifyNode('backend/models/user.js'), 'backend/models');
  assert.equal(classifyNode('backend/db/database.js'), 'backend/db');
  assert.equal(classifyNode('backend/repositories/user.repo.js'), 'backend/repositories');
  assert.equal(classifyNode('backend/ai/gateway.js'), 'backend/ai');
  assert.equal(classifyNode('backend/services/auth.service.js'), 'backend/services');
  assert.equal(classifyNode('backend/middlewares/auth.js'), 'backend/middlewares');
  assert.equal(classifyNode('backend/controllers/auth.controller.js'), 'backend/controllers');
  assert.equal(classifyNode('backend/routes/auth.route.js'), 'backend/routes');
  assert.equal(classifyNode('backend/scripts/seed.js'), 'backend/scripts');
  assert.equal(classifyNode('shared/domain/rules.js'), 'shared/domain');
  assert.equal(classifyNode('shared/client/sdk.js'), 'shared/client');
  assert.equal(classifyNode('shared/index.js'), 'shared');
  assert.equal(classifyNode('nextjs-frontend/app/page.tsx'), 'nextjs-frontend');
  assert.equal(classifyNode('frontend/legacy.js'), 'other');
});

test('clean layered fixture covering backend, shared, app, and nextjs-frontend passes', (t) => {
  const root = createFixture(t, {
    'server.js': "import './backend/app.js';\n",
    'backend/app.js': "import './routes/user.route.js';\nimport './config/env.js';\n",
    'backend/config/env.js': "import '../core/logger.js';\nimport '../../shared/domain/constants.js';\n",
    'backend/core/logger.js': "import '../../shared/domain/constants.js';\n",
    'backend/models/user.js': "import '../core/logger.js';\nimport '../config/env.js';\nimport '../../shared/domain/constants.js';\n",
    'backend/db/database.js': "import '../config/env.js';\nimport '../core/logger.js';\n",
    'backend/repositories/user.repo.js': "import '../db/database.js';\nimport '../models/user.js';\n",
    'backend/ai/provider.js': "import '../core/logger.js';\nimport '../config/env.js';\n",
    'backend/services/user.service.js': "import '../repositories/user.repo.js';\nimport '../ai/provider.js';\n",
    'backend/middlewares/auth.js': "import '../services/user.service.js';\nimport '../core/logger.js';\nimport '../config/env.js';\nimport '../../shared/domain/constants.js';\n",
    'backend/controllers/user.controller.js': "import '../services/user.service.js';\nimport '../ai/provider.js';\nimport '../models/user.js';\nimport '../middlewares/auth.js';\nimport '../../shared/client/sdk.js';\n",
    'backend/routes/user.route.js': "import '../controllers/user.controller.js';\nimport '../middlewares/auth.js';\nimport '../core/logger.js';\nimport '../../shared/domain/constants.js';\n",
    'backend/scripts/seed.js': "import '../services/user.service.js';\nimport '../repositories/user.repo.js';\nimport '../db/database.js';\n",
    'shared/domain/constants.js': 'export const APP_NAME = "universe";\n',
    'shared/client/sdk.js': "import '../domain/constants.js';\nexport const sdk = {};\n",
    'nextjs-frontend/tsconfig.json': JSON.stringify({
      compilerOptions: {
        paths: {
          '@/*': ['./*']
        }
      }
    }),
    'nextjs-frontend/lib/utils.ts': "export const fmt = (s: string) => s.trim();\n",
    'nextjs-frontend/components/card/index.tsx': "import { fmt } from '@/lib/utils';\nexport const Card = () => fmt('ok');\n",
    'nextjs-frontend/app/page.tsx': [
      "import { Card } from '@/components/card';",
      "import { fmt } from '../lib/utils';",
      "import { APP_NAME } from '../../shared/domain/constants.js';",
      'export default function Page() { return [Card, fmt, APP_NAME]; }'
    ].join('\n'),
    'nextjs-frontend/node_modules/pkg/index.js': "import '../../../backend/db/database.js';\n",
    'nextjs-frontend/.next/types/gen.ts': "import '../../../backend/db/database.js';\n",
    'nextjs-frontend/out/bundle.js': "import '../../../backend/db/database.js';\n"
  });

  const report = checkArchitecture(root);
  assert.equal(report.ok, true);
  assert.equal(report.cycles.length, 0);
  assert.equal(report.missingTargets.length, 0);
  assert.equal(report.layerViolations.length, 0);
  assert.equal(report.staleBaselineEntries.length, 0);
  assert.equal(report.moduleCount, 18);
  assert.ok(report.edgeCount >= 24);
});

test('enforces outbound rules for every classified backend layer, app, shared, and nextjs-frontend', (t) => {
  const root = createFixture(t, {
    'server.js': "import './nextjs-frontend/lib/ui.ts';\n",
    'backend/app.js': "import '../nextjs-frontend/lib/ui.ts';\n",
    'backend/config/env.js': "import '../services/user.service.js';\n",
    'backend/middlewares/auth.js': "import '../repositories/user.repo.js';\n",
    'backend/controllers/a.controller.js': "import '../repositories/user.repo.js';\nimport '../db/database.js';\nimport '../routes/a.route.js';\n",
    'backend/routes/a.route.js': "import '../services/user.service.js';\nimport '../ai/provider.js';\nimport '../repositories/user.repo.js';\nimport '../db/database.js';\nimport '../models/user.js';\n",
    'backend/scripts/job.js': "import '../controllers/a.controller.js';\nimport '../routes/a.route.js';\nimport '../../nextjs-frontend/lib/ui.ts';\n",
    'backend/services/user.service.js': 'export const svc = 1;\n',
    'backend/ai/provider.js': 'export const ai = 1;\n',
    'backend/repositories/user.repo.js': 'export const repo = 1;\n',
    'backend/db/database.js': 'export const db = 1;\n',
    'backend/models/user.js': 'export const model = 1;\n',
    'nextjs-frontend/lib/ui.ts': "import '../../backend/services/user.service.js';\nimport '../../server.js';\nexport const ui = 1;\n"
  });

  const report = checkArchitecture(root);
  assert.equal(report.ok, false);
  assert.equal(report.missingTargets.length, 0);

  const violations = report.layerViolations;
  assert.ok(violations.some((v) => v.includes('server.js') && v.includes('nextjs-frontend/lib/ui.ts')));
  assert.ok(violations.some((v) => v.includes('backend/app.js') && v.includes('nextjs-frontend/lib/ui.ts')));
  assert.ok(violations.some((v) => v.includes('backend/config/env.js') && v.includes('backend/services/user.service.js')));
  assert.ok(violations.some((v) => v.includes('backend/middlewares/auth.js') && v.includes('backend/repositories/user.repo.js')));
  assert.ok(violations.some((v) => v.includes('backend/controllers/a.controller.js') && v.includes('backend/repositories/user.repo.js')));
  assert.ok(violations.some((v) => v.includes('backend/controllers/a.controller.js') && v.includes('backend/db/database.js')));
  assert.ok(violations.some((v) => v.includes('backend/controllers/a.controller.js') && v.includes('backend/routes/a.route.js')));
  assert.ok(violations.some((v) => v.includes('backend/routes/a.route.js') && v.includes('backend/services/user.service.js')));
  assert.ok(violations.some((v) => v.includes('backend/routes/a.route.js') && v.includes('backend/ai/provider.js')));
  assert.ok(violations.some((v) => v.includes('backend/routes/a.route.js') && v.includes('backend/repositories/user.repo.js')));
  assert.ok(violations.some((v) => v.includes('backend/routes/a.route.js') && v.includes('backend/db/database.js')));
  assert.ok(violations.some((v) => v.includes('backend/routes/a.route.js') && v.includes('backend/models/user.js')));
  assert.ok(violations.some((v) => v.includes('backend/scripts/job.js') && v.includes('backend/controllers/a.controller.js')));
  assert.ok(violations.some((v) => v.includes('backend/scripts/job.js') && v.includes('backend/routes/a.route.js')));
  assert.ok(violations.some((v) => v.includes('backend/scripts/job.js') && v.includes('nextjs-frontend/lib/ui.ts')));
  assert.ok(violations.some((v) => v.includes('nextjs-frontend/lib/ui.ts') && v.includes('backend/services/user.service.js')));
  assert.ok(violations.some((v) => v.includes('nextjs-frontend/lib/ui.ts') && v.includes('server.js')));
  assert.equal(violations.length, 17);
});

test('isAllowedDependency enforces remaining backend and shared rules', () => {
  assert.ok(isAllowedDependency('shared/domain/a.js', 'shared/client/b.js'));
  assert.equal(isAllowedDependency('shared/client/b.js', 'shared/domain/a.js'), null);
  assert.ok(isAllowedDependency('shared/client/b.js', 'backend/core/c.js'));
  assert.ok(isAllowedDependency('backend/core/a.js', 'backend/services/b.js'));
  assert.ok(isAllowedDependency('backend/models/a.js', 'backend/db/b.js'));
  assert.ok(isAllowedDependency('backend/repositories/a.js', 'backend/services/b.js'));
  assert.ok(isAllowedDependency('backend/db/a.js', 'backend/ai/b.js'));
  assert.ok(isAllowedDependency('backend/ai/a.js', 'backend/controllers/b.js'));
  assert.ok(isAllowedDependency('backend/services/a.js', 'backend/routes/b.js'));
});

test('detects circular dependencies and missing local import targets across backend and frontend', (t) => {
  const root = createFixture(t, {
    'backend/services/a.js': "import './b.js';\n",
    'backend/services/b.js': "import './a.js';\n",
    'nextjs-frontend/lib/x.ts': "import './y';\nimport '@/lib/does-not-exist';\n",
    'nextjs-frontend/lib/y.ts': "import '@/lib/x';\n"
  });

  const report = checkArchitecture(root);
  assert.equal(report.ok, false);
  assert.equal(report.cycles.length, 2);
  assert.equal(report.missingTargets.length, 1);
  assert.match(report.missingTargets[0], /nextjs-frontend\/lib\/x\.ts -> @\/lib\/does-not-exist/);
});

test('baseline ratchet allows listed legacy violations, blocks unlisted violations, and fails on stale entries', (t) => {
  const baseline = {
    allowedViolations: [
      {
        from: 'backend/controllers/legacy.controller.js',
        to: 'backend/repositories/index.js'
      }
    ]
  };

  // 1. Active baselined violation passes.
  const activeRoot = createFixture(t, {
    'backend/repositories/index.js': 'export const repos = {};\n',
    'backend/controllers/legacy.controller.js': "import '../repositories/index.js';\n",
    'scripts/architecture-baseline.json': JSON.stringify(baseline)
  });
  const activeReport = checkArchitecture(activeRoot);
  assert.equal(activeReport.ok, true);
  assert.equal(activeReport.layerViolations.length, 0);
  assert.equal(activeReport.baselinedViolations.length, 1);
  assert.equal(activeReport.staleBaselineEntries.length, 0);

  // 2. Adding a new unlisted violation fails.
  const newViolationRoot = createFixture(t, {
    'backend/repositories/index.js': 'export const repos = {};\n',
    'backend/controllers/legacy.controller.js': "import '../repositories/index.js';\n",
    'backend/controllers/new.controller.js': "import '../repositories/index.js';\n",
    'scripts/architecture-baseline.json': JSON.stringify(baseline)
  });
  const newViolationReport = checkArchitecture(newViolationRoot);
  assert.equal(newViolationReport.ok, false);
  assert.equal(newViolationReport.baselinedViolations.length, 1);
  assert.equal(newViolationReport.layerViolations.length, 1);
  assert.match(newViolationReport.layerViolations[0], /backend\/controllers\/new\.controller\.js/);

  // 3. Removing the legacy import without removing its baseline entry fails with a stale entry error.
  const staleRoot = createFixture(t, {
    'backend/repositories/index.js': 'export const repos = {};\n',
    'backend/controllers/legacy.controller.js': 'export const clean = true;\n',
    'scripts/architecture-baseline.json': JSON.stringify(baseline)
  });
  const staleReport = checkArchitecture(staleRoot);
  assert.equal(staleReport.ok, false);
  assert.equal(staleReport.layerViolations.length, 0);
  assert.equal(staleReport.baselinedViolations.length, 0);
  assert.equal(staleReport.staleBaselineEntries.length, 1);
  assert.match(
    staleReport.staleBaselineEntries[0],
    /backend\/controllers\/legacy\.controller\.js -> backend\/repositories\/index\.js/
  );
});

test('repository passes checkArchitecture with the checked-in 9-entry baseline', () => {
  const report = checkArchitecture(repoRoot);
  assert.equal(report.ok, true, JSON.stringify(report, null, 2));
  assert.equal(report.cycles.length, 0);
  assert.equal(report.missingTargets.length, 0);
  assert.equal(report.layerViolations.length, 0);
  assert.equal(report.staleBaselineEntries.length, 0);
  assert.equal(report.baselinedViolations.length, 9);
  assert.ok(report.moduleCount >= 240, `expected backend + shared + nextjs-frontend modules, got ${report.moduleCount}`);
});
