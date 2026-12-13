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

// 2. Ensure GET /memories requires character_id and returns HTTP 400 when missing
assert.match(
  pySource,
  /def\s+get_memories\s*\(\s*\)\s*:[\s\S]*?if\s+not\s+character_id\s*:\s*return\s+jsonify\s*\(\s*\{['"]error['"]\s*:\s*['"]character_id is required['"]\}\s*\)\s*,\s*400/,
  'GET /memories must require character_id and return 400 when omitted'
);

console.log('✅ [PASS] TASK-04: Python Memory Service prevents internal error leakage and enforces character_id scoping.');
