import test from 'node:test';
import assert from 'node:assert/strict';
import { stubEnv } from './helpers/deterministic.mjs';
import { ensureServerRunning, teardownServer } from './e2e/helpers/test-client.js';
import { runTier1Tests } from './e2e/tier1-feature-coverage.test.js';
import { runTier2Tests } from './e2e/tier2-boundary-cases.test.js';
import { runTier3Tests } from './e2e/tier3-cross-feature.test.js';
import { runTier4Tests } from './e2e/tier4-real-world-workflows.test.js';

test('hermetic four-tier E2E suite', { timeout: 110000 }, async (t) => {
  stubEnv(t, {
    TEST_RATE_LIMIT_MULTIPLIER: process.env.TEST_RATE_LIMIT_MULTIPLIER || '20'
  });
  await ensureServerRunning();
  const results = {};
  try {
    results.tier1 = await runTier1Tests();
    results.tier2 = await runTier2Tests();
    results.tier3 = await runTier3Tests();
    results.tier4 = await runTier4Tests();
  } finally {
    await teardownServer();
  }
  for (const [name, result] of Object.entries(results)) {
    assert.ok(result.passed > 0, `${name} executed no assertions`);
    assert.equal(result.failed, 0, `${name} reported ${result.failed} failed assertions`);
    assert.equal(result.skipped || 0, 0, `${name} skipped ${result.skipped} assertions`);
  }
});
