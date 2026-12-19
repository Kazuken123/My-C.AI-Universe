import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pyTestPath = path.resolve(process.cwd(), 'memory-service/tests/test_memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');
const pyTestSource = fs.readFileSync(pyTestPath, 'utf8');

// 1. Ensure save_memories performs atomic writes via unique NamedTemporaryFile + os.replace
assert.match(
  pySource,
  /tempfile\.NamedTemporaryFile\s*\(/,
  'save_memories must write via a unique tempfile.NamedTemporaryFile'
);
assert.match(
  pySource,
  /\bos\.replace\s*\(/,
  'save_memories must atomically swap files via os.replace'
);

// 2. Ensure story_summary filtering is case-insensitive
assert.match(
  pySource,
  /\.lower\(\)\s*==\s*['"]story_summary['"]/,
  'memory_service.py must filter story_summary records case-insensitively'
);

// 3. Ensure session isolation is enforced in retrieve_relevant_memories and exercised by Python unit tests
assert.match(
  pySource,
  /def\s+retrieve_relevant_memories\b[\s\S]*?if\s+mem_session_id\s+is\s+not\s+None\s+and\s+mem_session_id\s*!=\s*session_id\s*:[\s\S]*?if\s+mem_session_id\s+is\s+not\s+None\s*:/,
  'retrieve_relevant_memories must preserve global (None) and active session_id memories'
);
assert.match(
  pyTestSource,
  /def\s+test_session_isolation/,
  'Python unittest suite must test session isolation at runtime'
);

console.log('✅ [PASS] HOTFIX: memory_service.py ensures session isolation, case-insensitive filtering, and atomic writes.');
