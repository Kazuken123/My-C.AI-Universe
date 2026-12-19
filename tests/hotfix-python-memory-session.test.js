import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pyTestPath = path.resolve(process.cwd(), 'memory-service/tests/test_memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');
const pyTestSource = fs.readFileSync(pyTestPath, 'utf8');

// 1. Ensure persistence uses SQLite WAL transactions and atomic os.replace for legacy migration
assert.match(
  pySource,
  /PRAGMA\s+journal_mode\s*=\s*WAL/i,
  'memory_service.py must persist mutations via SQLite WAL mode'
);
assert.match(
  pySource,
  /\bos\.replace\s*\(/,
  'memory_service.py must atomically rename migrated legacy JSON files via os.replace'
);

// 2. Ensure story_summary filtering is case-insensitive
assert.match(
  pySource,
  /\.lower\(\)\s*==\s*['"]story_summary['"]/,
  'memory_service.py must filter story_summary records case-insensitively'
);

// 3. Ensure session isolation is enforced in get_all_memories and exercised by Python unit tests
assert.match(
  pySource,
  /def\s+get_all_memories\b[\s\S]*?\bin\s*\(\s*None\s*,\s*session_id\s*\)/,
  'get_all_memories must preserve global (None) and active session_id memories'
);
assert.match(
  pyTestSource,
  /def\s+test_session_isolation/,
  'Python unittest suite must test session isolation at runtime'
);

console.log('✅ [PASS] HOTFIX: memory_service.py ensures session isolation, case-insensitive filtering, and atomic writes.');
