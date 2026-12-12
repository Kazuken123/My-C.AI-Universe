import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');

// 1. Ensure save_memories uses compact JSON separators=(',', ':')
assert.match(
  pySource,
  /separators\s*=\s*\(\s*['"],['"]\s*,\s*['"]:['"]\s*\)/,
  'memory_service.py must serialize JSON compactly to minimize disk I/O'
);

// 2. Ensure embedding calculations use np.float32
assert.match(
  pySource,
  /dtype\s*=\s*np\.float32/,
  'memory_service.py must use np.float32 for embedding arrays'
);

// 3. Ensure get_all_memories strips embedding vectors from HTTP payloads
assert.match(
  pySource,
  /def\s+get_all_memories\b[\s\S]*?if\s+\w+\s*!=\s*['"]embedding['"]/,
  'get_all_memories must omit embedding vectors from returned memory payloads'
);

console.log('✅ [PASS] TASK-03: Verified float32 embeddings, compact JSON I/O, and embedding stripping in memory_service.py.');
