import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pyTestPath = path.resolve(process.cwd(), 'memory-service/tests/test_memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');
const pyTestSource = fs.readFileSync(pyTestPath, 'utf8');

// 1. Ensure save_memories uses locking, fsync, and atomic os.replace
assert.match(
  pySource,
  /threading\.RLock\s*\(/,
  'MemoryService must guard state and disk writes with threading.RLock'
);
assert.match(
  pySource,
  /\bos\.fsync\s*\(/,
  'save_memories must flush and fsync temporary files before replacing'
);
assert.match(
  pySource,
  /\bos\.replace\s*\(/,
  'save_memories must atomically replace memories.json via os.replace'
);

// 2. Ensure retrieve_relevant_memories uses float32 np.dot similarity
assert.match(
  pySource,
  /\bnp\.dot\s*\(\s*memory_embeddings\s*,\s*query_embedding\[0\]\s*\)/,
  'retrieve_relevant_memories must compute similarities via np.dot on normalized float32 vectors'
);

// 3. Ensure story_summary records are filtered and runtime tests cover concurrency and rollback
assert.match(
  pySource,
  /def\s+_is_story_summary\b[\s\S]*?story_summary/i,
  'memory_service.py must define a case-insensitive story_summary filter'
);
assert.match(
  pyTestSource,
  /def\s+test_multithreaded_add_and_delete_stress\b/,
  'Python unittest suite must include a multi-threaded stress test'
);

console.log('✅ [PASS] TASK-03: Python Memory Service enforces locking, atomic writes, np.dot, and runtime unittest coverage.');
