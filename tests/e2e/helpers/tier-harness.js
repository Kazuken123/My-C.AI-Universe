/**
 * Shared prerequisite-aware harness for 4-tier E2E suites.
 * Prevents cascading null-reference failures when an earlier setup step fails.
 */

export function createTierHarness(state = {}) {
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  function assert(condition, message) {
    if (!condition) {
      throw new Error(message || 'Assertion failed');
    }
  }

  function missingPrerequisites(requires = []) {
    return requires.filter((key) => !state[key]);
  }

  async function test(name, fn, { requires = [] } = {}) {
    const missing = missingPrerequisites(requires);
    if (missing.length > 0) {
      console.warn(`  ⏭️  [SKIP] ${name}: missing prerequisite(s) [${missing.join(', ')}]`);
      skipped += 1;
      return false;
    }
    try {
      await fn();
      console.log(`  ✅ [PASS] ${name}`);
      passed += 1;
      return true;
    } catch (err) {
      console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
      failed += 1;
      return false;
    }
  }

  async function step(name, fn, { requires = [] } = {}) {
    const missing = missingPrerequisites(requires);
    if (missing.length > 0) {
      const err = new Error(`Missing prerequisite(s): ${missing.join(', ')}`);
      console.error(`  ❌ [FAIL] Step ${passed + failed + 1}: ${name}: ${err.message}`);
      failed += 1;
      throw err;
    }
    try {
      await fn();
      console.log(`  ✅ [PASS] Step ${passed + 1}: ${name}`);
      passed += 1;
      return true;
    } catch (err) {
      console.error(`  ❌ [FAIL] Step ${passed + failed + 1}: ${name}: ${err.message}`);
      failed += 1;
      throw err;
    }
  }

  function summary() {
    return { passed, failed, skipped };
  }

  return { state, assert, test, step, summary };
}
