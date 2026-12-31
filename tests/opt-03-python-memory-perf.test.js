import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');

// 1. Ensure SQLite WAL mode is configured with NORMAL sync and busy_timeout
assert.match(
  pySource,
  /\bimport\s+sqlite3\b/,
  'memory_service.py must use standard library sqlite3 for persistence'
);
assert.match(
  pySource,
  /PRAGMA\s+journal_mode\s*=\s*WAL/i,
  'memory_service.py must enable SQLite WAL mode'
);
assert.match(
  pySource,
  /PRAGMA\s+synchronous\s*=\s*NORMAL/i,
  'memory_service.py must configure PRAGMA synchronous=NORMAL'
);
assert.match(
  pySource,
  /PRAGMA\s+busy_timeout\s*=\s*5000/i,
  'memory_service.py must configure PRAGMA busy_timeout=5000'
);

// 2. Ensure monolithic memories.json.tmp / full-file JSON rewrites are absent
assert.doesNotMatch(
  pySource,
  /memories\.json\.tmp/,
  'memory_service.py must not rewrite a monolithic memories.json.tmp file'
);
assert.doesNotMatch(
  pySource,
  /json\.dump\s*\(\s*self\.memories\b/,
  'memory_service.py must not serialize the entire self.memories list to JSON on writes'
);

// 3. Ensure per-row metadata JSON is encoded compactly
assert.match(
  pySource,
  /separators\s*=\s*\(\s*['"],['"]\s*,\s*['"]:['"]\s*\)/,
  'memory_service.py must serialize metadata JSON compactly'
);

// 4. Ensure embedding calculations and BLOB storage use np.float32
assert.match(
  pySource,
  /dtype\s*=\s*np\.float32/,
  'memory_service.py must use np.float32 for embedding arrays'
);
assert.match(
  pySource,
  /np\.frombuffer\s*\([^)]*dtype\s*=\s*np\.float32/,
  'memory_service.py must load SQLite embedding BLOBs via np.frombuffer(..., dtype=np.float32)'
);

// 5. Ensure get_all_memories strips embedding vectors from HTTP payloads
assert.match(
  pySource,
  /def\s+get_all_memories\b[\s\S]*?if\s+\w+\s*!=\s*['"]embedding['"]/,
  'get_all_memories must omit embedding vectors from returned memory payloads'
);

console.log('✅ [PASS] TASK-03: Verified SQLite WAL persistence, absence of full-file JSON rewrites, float32 embeddings, and embedding stripping in memory_service.py.');
