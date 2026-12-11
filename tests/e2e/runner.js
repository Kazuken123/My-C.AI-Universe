/**
 * Master E2E Test Suite Runner
 * Executes Tiers 1-4 across public seams with unified telemetry and reporting.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureServerRunning, teardownServer } from './helpers/test-client.js';
import { runTier1Tests } from './tier1-feature-coverage.test.js';
import { runTier2Tests } from './tier2-boundary-cases.test.js';
import { runTier3Tests } from './tier3-cross-feature.test.js';
import { runTier4Tests } from './tier4-real-world-workflows.test.js';

export function computeE2ESummary({ passed = 0, failed = 0, skipped = 0, durationMs = 0 } = {}) {
  const totalCount = passed + failed;
  const passRate = totalCount > 0 ? ((passed / totalCount) * 100).toFixed(1) : '0.0';
  const durationSec = (Math.max(0, Number(durationMs) || 0) / 1000).toFixed(2);
  const ok = failed === 0 && totalCount > 0;
  return {
    totalCount,
    passed,
    failed,
    skipped,
    passRate,
    durationSec,
    ok
  };
}

export async function runE2ESuite({
  tiers = [runTier1Tests, runTier2Tests, runTier3Tests, runTier4Tests],
  ensureServer = ensureServerRunning,
  teardown = teardownServer
} = {}) {
  const startTime = Date.now();
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   🌌 MY C.AI UNIVERSE — FULL 4-TIER E2E TEST RUNNER');
  console.log('══════════════════════════════════════════════════════════════════');
  console.log(`  • Target URL   : ${process.env.TEST_BASE_URL || 'in-process isolated server'}`);
  console.log(`  • Node Runtime : ${process.version}`);
  console.log(`  • Process PID  : ${process.pid}`);
  console.log(`  • Timestamp    : ${new Date().toISOString()}`);
  console.log('──────────────────────────────────────────────────────────────────\n');

  let serverInfo = null;
  try {
    serverInfo = await ensureServer();
    if (serverInfo.started) {
      console.log(`📡 In-process server initialized at ${serverInfo.url} for E2E execution.\n`);
    } else {
      console.log(`📡 Connected to active server target at ${serverInfo.url}.\n`);
    }
  } catch (err) {
    console.error('❌ Failed to establish target server connection:', err.message);
    return computeE2ESummary({ passed: 0, failed: 1, skipped: 0, durationMs: Date.now() - startTime });
  }

  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;

  try {
    for (const runTier of tiers) {
      const result = await runTier();
      totalPassed += result.passed || 0;
      totalFailed += result.failed || 0;
      totalSkipped += result.skipped || 0;
    }
  } catch (fatalErr) {
    console.error('💥 Fatal error during E2E test run:', fatalErr);
    totalFailed++;
  } finally {
    await teardown();
  }

  const summary = computeE2ESummary({
    passed: totalPassed,
    failed: totalFailed,
    skipped: totalSkipped,
    durationMs: Date.now() - startTime
  });

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log('   📊 E2E TEST EXECUTION SUMMARY');
  console.log('══════════════════════════════════════════════════════════════════');
  console.log(`  • Total Tests  : ${summary.totalCount}`);
  console.log(`  • Passed       : ${summary.passed} (${summary.passRate}%)`);
  console.log(`  • Failed       : ${summary.failed}`);
  if (summary.skipped > 0) {
    console.log(`  • Skipped      : ${summary.skipped}`);
  }
  console.log(`  • Duration     : ${summary.durationSec}s`);
  console.log('──────────────────────────────────────────────────────────────────');

  if (summary.ok) {
    console.log(`✨ [STATUS: PASSED] ${summary.passRate}% of E2E verification assertions succeeded!`);
  } else {
    console.error(`❌ [STATUS: FAILED] ${summary.failed} assertions failed (${summary.passRate}% passed).`);
  }

  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runE2ESuite()
    .then((summary) => {
      process.exit(summary.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error('Fatal unhandled error in E2E runner:', err);
      process.exit(1);
    });
}
