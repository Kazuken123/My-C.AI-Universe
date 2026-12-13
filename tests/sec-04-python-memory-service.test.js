import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');

// 1. Ensure raw exception strings str(e) are never returned in JSON responses
assert.doesNotMatch(
  pySource,
  /jsonify\s*\(\s*\{[^}]*str\s*\(\s*e\s*\)/,
  'memory_service.py must not leak raw str(e) exception text in HTTP responses'
);

// 2. Ensure unused GET /memories is removed and POST /memories + POST /memories/retrieve require character_id
assert.equal(
  pySource.includes("@app.route('/memories', methods=['GET'])"),
  false,
  'Unused GET /memories endpoint must remain removed'
);
const charIdChecks = pySource.match(
  /if\s+not\s+character_id\s+or\s+not\s+isinstance\s*\(\s*character_id\s*,\s*str\s*\)\s*:\s*return\s+jsonify\s*\(\s*\{['"]error['"]\s*:\s*['"]character_id is required['"]\}\s*\)\s*,\s*400/g
) || [];
assert.equal(
  charIdChecks.length >= 2,
  true,
  'POST /memories and POST /memories/retrieve must require a valid character_id and return 400 when omitted'
);

console.log('✅ [PASS] TASK-04: Python Memory Service prevents internal error leakage and enforces character_id scoping.');
