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

// 3. Ensure unused get_all_memories is removed and retrieve_relevant_memories omits embedding vectors
assert.equal(
  pySource.includes('def get_all_memories'),
  false,
  'unused get_all_memories method must remain removed'
);
assert.match(
  pySource,
  /def\s+retrieve_relevant_memories\b[\s\S]*?['"]similarity['"]\s*:\s*similarity/,
  'retrieve_relevant_memories must return compact memory payloads with similarity scores'
);
assert.doesNotMatch(
  pySource,
  /relevant_memories\.append\s*\(\s*\{[\s\S]*?['"]embedding['"]/,
  'retrieve_relevant_memories must omit raw embedding vectors from returned memory payloads'
);

console.log('✅ [PASS] TASK-03: Verified float32 embeddings, compact JSON I/O, and embedding stripping in memory_service.py.');
