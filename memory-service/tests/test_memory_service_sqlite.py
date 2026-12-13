import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import time
import unittest

import numpy as np

SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import memory_service  # noqa: E402


class DeterministicEncoder:
    """Deterministic unit-norm float32 encoder with configurable dimension."""

    def __init__(self, dim: int = 384):
        self.dim = dim

    def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
        vec = np.zeros(self.dim, dtype=np.float32)
        tokens = str(text or '').lower().split()
        if not tokens:
            vec[0] = 1.0
            return vec
        for token in tokens:
            digest = hashlib.sha256(token.encode('utf-8')).digest()
            idx = int.from_bytes(digest[:2], 'little') % self.dim
            sign = 1.0 if (digest[2] & 1) == 0 else -1.0
            vec[idx] += sign
        norm = float(np.linalg.norm(vec))
        if norm == 0.0:
            vec[0] = 1.0
        elif normalize_embeddings:
            vec = vec / norm
        return vec.astype(np.float32)


class MemoryServiceSQLiteWALTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.db_file = os.path.join(self.temp_dir.name, 'memories.sqlite')
        self.legacy_json_file = os.path.join(self.temp_dir.name, 'memories.json')
        self.encoder = DeterministicEncoder(dim=384)

    def _new_service(self, db_file=None, encoder=None):
        svc = memory_service.MemoryService(
            memory_file=db_file or self.db_file,
            model=encoder or self.encoder,
        )
        self.addCleanup(svc.close)
        return svc

    def test_sqlite_wal_pragmas_and_schema(self):
        """Initialization enables WAL mode, synchronous=NORMAL, busy_timeout=5000, and creates the memories schema."""
        svc = self._new_service()
        with svc._lock:
            journal_mode = svc._conn.execute('PRAGMA journal_mode').fetchone()[0]
            synchronous = svc._conn.execute('PRAGMA synchronous').fetchone()[0]
            busy_timeout = svc._conn.execute('PRAGMA busy_timeout').fetchone()[0]
            columns = [
                row[1]
                for row in svc._conn.execute('PRAGMA table_info(memories)').fetchall()
            ]

        self.assertEqual(journal_mode.lower(), 'wal')
        self.assertEqual(synchronous, 1)  # NORMAL == 1 in SQLite
        self.assertEqual(busy_timeout, 5000)
        self.assertEqual(
            columns,
            ['id', 'content', 'embedding', 'character_id', 'session_id', 'source', 'metadata', 'created_at'],
        )

    def test_crud_parity_and_restart_persistence(self):
        """CRUD operations persist as raw float32 BLOBs and compact JSON metadata across restarts."""
        svc = self._new_service()
        app = memory_service.create_app(service=svc)
        app.config['TESTING'] = True
        client = app.test_client()

        add_res = client.post(
            '/memories',
            json={
                'content': 'Kana loves matcha latte in Kyoto',
                'character_id': 'char-kana',
                'session_id': 'sess-1',
                'metadata': {'topic': 'drinks', 'city': 'Kyoto'},
            },
        )
        self.assertEqual(add_res.status_code, 200)
        mem_id = add_res.get_json()['memory_id']
        self.assertTrue(mem_id)

        # Verify SQLite row stores raw 384-float32 BLOB (384 * 4 = 1536 bytes) and compact JSON metadata
        with sqlite3.connect(self.db_file) as conn:
            row = conn.execute(
                'SELECT embedding, metadata FROM memories WHERE id = ?',
                (mem_id,),
            ).fetchone()
        self.assertIsNotNone(row)
        emb_blob, meta_json = row
        self.assertEqual(len(emb_blob), 384 * 4)
        self.assertNotIn(': ', meta_json)
        self.assertNotIn(', ', meta_json)
        self.assertEqual(json.loads(meta_json), {'topic': 'drinks', 'city': 'Kyoto'})

        # Restart service from disk and verify retrieval + GET /memories + DELETE parity
        svc.close()
        restarted = self._new_service()
        restarted_app = memory_service.create_app(service=restarted)
        restarted_app.config['TESTING'] = True
        restarted_client = restarted_app.test_client()

        self.assertEqual(restarted_client.get('/health').get_json(), {'status': 'healthy', 'memories_count': 1})

        get_body = restarted_client.get('/memories?character_id=char-kana&session_id=sess-1').get_json()
        self.assertEqual(get_body['count'], 1)
        self.assertEqual(get_body['memories'][0]['id'], mem_id)
        self.assertEqual(get_body['memories'][0]['metadata'], {'topic': 'drinks', 'city': 'Kyoto'})
        self.assertNotIn('embedding', get_body['memories'][0])

        ret_body = restarted_client.post(
            '/memories/retrieve',
            json={
                'query': 'matcha latte Kyoto',
                'character_id': 'char-kana',
                'session_id': 'sess-1',
                'threshold': 0.1,
                'top_k': 3,
            },
        ).get_json()
        self.assertEqual(ret_body['count'], 1)
        self.assertEqual(ret_body['memories'][0]['id'], mem_id)

        del_res = restarted_client.delete(f'/memories/{mem_id}')
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(restarted.get_memories_count(), 0)
        self.assertEqual(restarted_client.delete(f'/memories/{mem_id}').status_code, 404)

    def test_deduplication_and_concurrent_identical_inserts(self):
        """Duplicate (character_id, session_id, content) and duplicate explicit IDs never raise integrity errors."""
        svc = self._new_service()

        # Sequential deduplication (case-insensitive, whitespace-trimmed)
        first_id = svc.add_memory(
            content='  Prefers rain over sunshine  ',
            character_id='char-1',
            session_id='sess-1',
        )
        dup_id = svc.add_memory(
            content='prefers rain over sunshine',
            character_id='char-1',
            session_id='sess-1',
        )
        self.assertEqual(first_id, dup_id)
        self.assertEqual(svc.get_memories_count(), 1)

        # Explicit duplicate memory_id with different content uses INSERT OR IGNORE safely
        ignored_id = svc.add_memory(
            content='Different content same id',
            character_id='char-1',
            session_id='sess-1',
            memory_id=first_id,
        )
        self.assertEqual(ignored_id, first_id)
        self.assertEqual(svc.get_memories_count(), 1)

        # Concurrent identical writes from 4 threads
        barrier = threading.Barrier(4)
        returned_ids = []
        errors = []
        lock = threading.Lock()

        def worker():
            try:
                barrier.wait()
                mid = svc.add_memory(
                    content='Shared concurrent memory fact',
                    character_id='char-1',
                    session_id='sess-concurrent',
                )
                with lock:
                    returned_ids.append(mid)
            except Exception as exc:  # pragma: no cover
                with lock:
                    errors.append(exc)

        threads = [threading.Thread(target=worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        self.assertEqual(len(set(returned_ids)), 1)
        self.assertEqual(svc.get_memories_count(), 2)

    def test_session_and_story_summary_filtering(self):
        """Session boundaries isolate per-session memories and exclude story_summary regardless of casing."""
        svc = self._new_service()
        svc.add_memory(content='Global dragon lore', character_id='char-1', session_id=None)
        svc.add_memory(content='Session 1 dragon clue', character_id='char-1', session_id='s1')
        svc.add_memory(content='Session 2 dragon clue', character_id='char-1', session_id='s2')
        skipped = svc.add_memory(
            content='Recap of dragon battle',
            character_id='char-1',
            session_id='s1',
            source='Story_Summary',
        )
        self.assertEqual(skipped, '')

        s1_all = svc.get_all_memories(character_id='char-1', session_id='s1')
        self.assertEqual(
            {m['content'] for m in s1_all},
            {'Global dragon lore', 'Session 1 dragon clue'},
        )
        s1_ret = svc.retrieve_relevant_memories(
            query='dragon',
            character_id='char-1',
            session_id='s1',
            threshold=0.0,
            top_k=10,
        )
        self.assertEqual(
            {m['content'] for m in s1_ret},
            {'Global dragon lore', 'Session 1 dragon clue'},
        )

    def test_legacy_json_one_time_migration_and_corrupt_preservation(self):
        """Legacy memories.json migrates once into SQLite and renames to .migrated; corrupt JSON is left untouched."""
        emb = self.encoder.encode('Legacy memory about starlight').tolist()
        legacy_records = [
            {
                'id': 'legacy-1',
                'content': 'Legacy memory about starlight',
                'embedding': emb,
                'character_id': 'char-legacy',
                'session_id': 'sess-legacy',
                'source': 'conversation',
                'metadata': {'migrated_from': 'json'},
                'created_at': '2026-01-01T00:00:00',
            }
        ]
        with open(self.legacy_json_file, 'w', encoding='utf-8') as f:
            json.dump(legacy_records, f)

        svc = self._new_service()
        self.assertEqual(svc.get_memories_count(), 1)
        self.assertFalse(os.path.exists(self.legacy_json_file))
        self.assertTrue(os.path.exists(f"{self.legacy_json_file}.migrated"))

        # Verify float32 embedding round-trip matches original
        np.testing.assert_allclose(
            svc.memories[0]['embedding'],
            np.asarray(emb, dtype=np.float32),
            rtol=1e-6,
            atol=1e-6,
        )
        retrieved = svc.retrieve_relevant_memories(
            query='starlight',
            character_id='char-legacy',
            session_id='sess-legacy',
            threshold=0.1,
            top_k=3,
        )
        self.assertEqual([m['id'] for m in retrieved], ['legacy-1'])

        # Corrupt legacy JSON in a fresh directory must be left untouched without crashing startup
        corrupt_dir = os.path.join(self.temp_dir.name, 'corrupt_case')
        os.makedirs(corrupt_dir, exist_ok=True)
        corrupt_json = os.path.join(corrupt_dir, 'memories.json')
        corrupt_db = os.path.join(corrupt_dir, 'memories.sqlite')
        with open(corrupt_json, 'w', encoding='utf-8') as f:
            f.write('[{"id":"truncated"')

        corrupt_svc = self._new_service(db_file=corrupt_db)
        self.assertEqual(corrupt_svc.get_memories_count(), 0)
        self.assertTrue(os.path.exists(corrupt_json))
        self.assertFalse(os.path.exists(f"{corrupt_json}.migrated"))

    def test_40_concurrent_writes_from_4_threads_zero_errors(self):
        """40 concurrent writes across 4 threads complete with 0 errors and leave no orphaned temp files."""
        svc = self._new_service()
        num_threads = 4
        writes_per_thread = 10
        barrier = threading.Barrier(num_threads)
        errors = []
        ids = []
        lock = threading.Lock()

        def worker(tid: int):
            try:
                barrier.wait()
                for idx in range(writes_per_thread):
                    mid = svc.add_memory(
                        content=f"Concurrent thread {tid} write {idx}",
                        character_id='char-concurrent',
                        session_id=f"sess-{tid}",
                    )
                    with lock:
                        ids.append(mid)
            except Exception as exc:  # pragma: no cover
                with lock:
                    errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(num_threads)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        self.assertEqual(len(ids), 40)
        self.assertEqual(svc.get_memories_count(), 40)

        with sqlite3.connect(self.db_file) as conn:
            row_count = conn.execute('SELECT COUNT(*) FROM memories').fetchone()[0]
        self.assertEqual(row_count, 40)

        # Ensure no orphaned .tmp files exist in the directory
        tmp_files = [name for name in os.listdir(self.temp_dir.name) if name.endswith('.tmp')]
        self.assertEqual(tmp_files, [])

    def test_single_write_latency_at_5000_memories_under_100ms(self):
        """Regression guard: single add_memory at 5,000 memories (384-dim) must stay < 100 ms without rewriting full dataset."""
        base_vec = np.ones(384, dtype=np.float32) / np.sqrt(384.0)
        blob = base_vec.tobytes()

        class ConstEncoder:
            def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
                return base_vec

        svc = self._new_service(encoder=ConstEncoder())

        # Bulk-seed 5,000 rows directly into SQLite and reload to simulate a large store
        rows = [
            (
                f'seed-{i}',
                f'Seeded memory content number {i}',
                blob,
                'char-perf',
                None,
                'conversation',
                '{}',
                '2026-01-01T00:00:00',
            )
            for i in range(5000)
        ]
        with svc._lock:
            with svc._conn:
                svc._conn.executemany(
                    """
                    INSERT INTO memories
                        (id, content, embedding, character_id, session_id, source, metadata, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows,
                )
        svc.load_memories()
        self.assertEqual(svc.get_memories_count(), 5000)

        t0 = time.perf_counter()
        new_id = svc.add_memory(
            content='Single incremental write at 5000 memories',
            character_id='char-perf',
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        self.assertTrue(new_id)
        self.assertEqual(svc.get_memories_count(), 5001)
        self.assertFalse(os.path.exists(self.legacy_json_file))
        self.assertLess(
            elapsed_ms,
            100.0,
            f"Single write at 5,000 memories took {elapsed_ms:.2f} ms (limit: 100.0 ms)",
        )


if __name__ == '__main__':
    unittest.main()
