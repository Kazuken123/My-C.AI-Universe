import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest import mock

import numpy as np

# Ensure memory-service/ is importable regardless of working directory
SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import memory_service  # noqa: E402


class FakeEncoder:
    """Deterministic unit-norm float32 encoder that requires no ML weights."""

    def __init__(self, dim: int = 16):
        self.dim = dim
        self.calls = 0

    def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
        self.calls += 1
        vec = np.zeros(self.dim, dtype=np.float32)
        tokens = str(text or '').lower().split()
        if not tokens:
            vec[0] = 1.0
            return vec
        for token in tokens:
            digest = hashlib.sha256(token.encode('utf-8')).digest()
            idx = digest[0] % self.dim
            sign = 1.0 if (digest[1] & 1) == 0 else -1.0
            vec[idx] += sign
        norm = float(np.linalg.norm(vec))
        if norm == 0.0:
            vec[0] = 1.0
        elif normalize_embeddings:
            vec = vec / norm
        return vec.astype(np.float32)


class MemoryServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.db_file = os.path.join(self.temp_dir.name, 'memories.sqlite')
        self.memory_file = os.path.join(self.temp_dir.name, 'memories.json')
        self.encoder = FakeEncoder()

    def _make_service_and_client(self, memory_file=None, model=None):
        service = memory_service.MemoryService(
            memory_file=memory_file or self.db_file,
            model=self.encoder if model is None else model,
        )
        self.addCleanup(service.close)
        app = memory_service.create_app(service=service)
        app.config['TESTING'] = True
        return service, app.test_client()

    def test_import_and_init_are_lazy(self):
        """Importing memory_service and constructing MemoryService must not load SentenceTransformer."""
        self.assertNotIn('sentence_transformers', sys.modules)
        service = memory_service.MemoryService(memory_file=self.db_file)
        self.addCleanup(service.close)
        self.assertIsNone(service.model)
        self.assertEqual(service.get_memories_count(), 0)

    def test_multithreaded_add_and_delete_stress(self):
        """8 concurrent threads adding and deleting memories must lose zero writes and keep valid SQLite WAL state."""
        service, _ = self._make_service_and_client()
        num_threads = 8
        writes_per_thread = 10
        errors = []
        created_ids = []
        created_lock = threading.Lock()
        barrier = threading.Barrier(num_threads)

        def worker(tid: int):
            try:
                barrier.wait()
                local_ids = []
                for idx in range(writes_per_thread):
                    mid = service.add_memory(
                        content=f"thread-{tid} memory-{idx} unique fact",
                        character_id=f"char-{tid % 2}",
                        session_id=f"sess-{tid}",
                    )
                    local_ids.append(mid)
                # Delete half of this thread's memories concurrently while others write/delete
                for mid in local_ids[: writes_per_thread // 2]:
                    deleted = service.delete_memory(mid)
                    if not deleted:
                        raise AssertionError(f"Expected memory {mid} to be deleted")
                with created_lock:
                    created_ids.extend(local_ids[writes_per_thread // 2 :])
            except Exception as exc:  # pragma: no cover - captured for assertion
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(num_threads)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [], f"Concurrent operations failed: {errors}")

        expected_count = num_threads * (writes_per_thread - writes_per_thread // 2)
        self.assertEqual(service.get_memories_count(), expected_count)

        # Verify on-disk SQLite rows match in-memory state with WAL enabled
        with sqlite3.connect(self.db_file) as conn:
            journal_mode = conn.execute('PRAGMA journal_mode').fetchone()[0]
            self.assertEqual(journal_mode.lower(), 'wal')
            disk_ids = {row[0] for row in conn.execute('SELECT id FROM memories').fetchall()}
        self.assertEqual(len(disk_ids), expected_count)
        self.assertEqual(disk_ids, set(created_ids))

    def test_write_failure_rolls_back_and_returns_500_on_readonly_db(self):
        """A SQLite persistence failure must return HTTP 500 and leave self.memories intact."""
        ro_dir = os.path.join(self.temp_dir.name, 'readonly_store')
        os.makedirs(ro_dir, exist_ok=True)
        ro_db = os.path.join(ro_dir, 'memories.sqlite')
        service, client = self._make_service_and_client(memory_file=ro_db)

        # Seed one memory while writable
        seed_res = client.post(
            '/memories',
            json={
                'content': 'Existing canon memory',
                'character_id': 'char-1',
            },
        )
        self.assertEqual(seed_res.status_code, 200)
        seed_id = seed_res.get_json()['memory_id']
        self.assertEqual(service.get_memories_count(), 1)

        # Simulate a read-only SQLite database error on subsequent writes/deletes
        class ReadOnlyConnProxy:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def execute(self, *args, **kwargs):
                raise sqlite3.OperationalError('attempt to write a readonly database')

        with mock.patch.object(service, '_conn', ReadOnlyConnProxy()):
            add_res = client.post(
                '/memories',
                json={
                    'content': 'Should fail to persist',
                    'character_id': 'char-1',
                },
            )
            self.assertEqual(add_res.status_code, 500)
            self.assertEqual(add_res.get_json(), {'error': 'Internal memory service error'})
            self.assertEqual(service.get_memories_count(), 1)
            self.assertEqual([m['id'] for m in service.memories], [seed_id])

            del_res = client.delete(f'/memories/{seed_id}')
            self.assertEqual(del_res.status_code, 500)
            self.assertEqual(del_res.get_json(), {'error': 'Internal memory deletion error'})
            self.assertEqual(service.get_memories_count(), 1)
            self.assertEqual([m['id'] for m in service.memories], [seed_id])

    def test_retrieve_rejects_non_finite_thresholds(self):
        """POST /memories/retrieve must reject NaN, inf, -inf, and boolean thresholds with HTTP 400."""
        _, client = self._make_service_and_client()
        client.post('/memories', json={'content': 'Likes tea', 'character_id': 'char-1'})

        for bad_threshold in ('nan', 'NaN', 'inf', '-inf', 'infinity', True, 'not-a-number'):
            res = client.post(
                '/memories/retrieve',
                json={
                    'query': 'tea',
                    'character_id': 'char-1',
                    'threshold': bad_threshold,
                },
            )
            self.assertEqual(res.status_code, 400, f"Expected 400 for threshold={bad_threshold!r}")
            self.assertIn('error', res.get_json())

    def test_case_insensitive_story_summary_exclusion(self):
        """STORY_SUMMARY (any casing) must be excluded by add, retrieve, and get_all."""
        # Pre-populate legacy JSON with mixed-case story_summary entries and a normal memory
        normal_emb = self.encoder.encode('Loves stargazing at night').tolist()
        summary_emb = self.encoder.encode('Stargazing summary recap').tolist()
        seed_records = [
            {
                'id': 'mem-normal',
                'content': 'Loves stargazing at night',
                'embedding': normal_emb,
                'character_id': 'char-1',
                'session_id': None,
                'source': 'conversation',
                'metadata': {'source': 'conversation'},
            },
            {
                'id': 'mem-summary-top',
                'content': 'Stargazing summary recap',
                'embedding': summary_emb,
                'character_id': 'char-1',
                'session_id': None,
                'source': 'STORY_SUMMARY',
                'metadata': {},
            },
            {
                'id': 'mem-summary-meta',
                'content': 'Stargazing summary recap meta',
                'embedding': summary_emb,
                'character_id': 'char-1',
                'session_id': None,
                'source': '',
                'metadata': {'source': 'Story_Summary'},
            },
        ]
        with open(self.memory_file, 'w', encoding='utf-8') as f:
            json.dump(seed_records, f)

        service, client = self._make_service_and_client()

        # add_memory rejects STORY_SUMMARY regardless of casing
        add_res = client.post(
            '/memories',
            json={
                'content': 'New summary entry',
                'character_id': 'char-1',
                'source': 'STORY_SUMMARY',
            },
        )
        self.assertEqual(add_res.status_code, 200)
        self.assertEqual(add_res.get_json()['memory_id'], '')
        self.assertEqual(service.get_memories_count(), 3)

        # GET /memories excludes all story_summary variants and strips embeddings
        get_res = client.get('/memories?character_id=char-1')
        self.assertEqual(get_res.status_code, 200)
        body = get_res.get_json()
        self.assertEqual(body['count'], 1)
        self.assertEqual(body['memories'][0]['id'], 'mem-normal')
        self.assertNotIn('embedding', body['memories'][0])

        # POST /memories/retrieve excludes all story_summary variants
        ret_res = client.post(
            '/memories/retrieve',
            json={
                'query': 'stargazing summary recap',
                'character_id': 'char-1',
                'threshold': 0.0,
                'top_k': 10,
            },
        )
        self.assertEqual(ret_res.status_code, 200)
        ret_ids = [m['id'] for m in ret_res.get_json()['memories']]
        self.assertEqual(ret_ids, ['mem-normal'])

    def test_corrupt_and_non_list_legacy_json_is_preserved_untouched(self):
        """Corrupt or non-list legacy memories.json must stay untouched on disk and start with an empty SQLite table."""
        for label, payload in (
            ('dict_json', '{}'),
            ('non_dict_list', '["not-a-dict"]'),
            ('corrupt_json', '{invalid json'),
        ):
            with self.subTest(case=label):
                case_dir = os.path.join(self.temp_dir.name, label)
                os.makedirs(case_dir, exist_ok=True)
                case_json = os.path.join(case_dir, 'memories.json')
                case_db = os.path.join(case_dir, 'memories.sqlite')
                with open(case_json, 'w', encoding='utf-8') as f:
                    f.write(payload)

                service, client = self._make_service_and_client(memory_file=case_db)
                self.assertEqual(service.memories, [])

                # Original corrupt JSON file must remain untouched and NOT renamed to .migrated
                self.assertTrue(os.path.exists(case_json))
                self.assertFalse(os.path.exists(f"{case_json}.migrated"))
                with open(case_json, 'r', encoding='utf-8') as jf:
                    self.assertEqual(jf.read(), payload)

                # Adding a new memory must succeed and persist in SQLite without touching memories.json
                res = client.post(
                    '/memories',
                    json={'content': 'Fresh memory after recovery', 'character_id': 'char-1'},
                )
                self.assertEqual(res.status_code, 200)
                with sqlite3.connect(case_db) as conn:
                    count = conn.execute('SELECT COUNT(*) FROM memories').fetchone()[0]
                self.assertEqual(count, 1)
                with open(case_json, 'r', encoding='utf-8') as jf:
                    self.assertEqual(jf.read(), payload)

    def test_session_isolation_and_route_validation(self):
        """Session boundaries must isolate per-session memories while sharing global (None) lore."""
        _, client = self._make_service_and_client()

        # Missing character_id on GET /memories returns 400
        self.assertEqual(client.get('/memories').status_code, 400)

        # Add global memory, session A memory, and session B memory
        client.post('/memories', json={'content': 'Global canon sword', 'character_id': 'char-1'})
        client.post(
            '/memories',
            json={'content': 'Session A secret sword', 'character_id': 'char-1', 'session_id': 'sess-A'},
        )
        client.post(
            '/memories',
            json={'content': 'Session B secret sword', 'character_id': 'char-1', 'session_id': 'sess-B'},
        )

        # No session -> only global
        no_sess = client.get('/memories?character_id=char-1').get_json()['memories']
        self.assertEqual([m['content'] for m in no_sess], ['Global canon sword'])

        # Session A -> global + Session A (never Session B)
        sess_a = client.get('/memories?character_id=char-1&session_id=sess-A').get_json()['memories']
        self.assertEqual(
            {m['content'] for m in sess_a},
            {'Global canon sword', 'Session A secret sword'},
        )

        # Retrieve for Session A -> never returns Session B
        ret_a = client.post(
            '/memories/retrieve',
            json={
                'query': 'sword',
                'character_id': 'char-1',
                'session_id': 'sess-A',
                'threshold': 0.0,
                'top_k': 10,
            },
        ).get_json()['memories']
        self.assertEqual(
            {m['content'] for m in ret_a},
            {'Global canon sword', 'Session A secret sword'},
        )

        # Health check reports total stored memories
        health_res = client.get('/health')
        self.assertEqual(health_res.status_code, 200)
        self.assertEqual(health_res.get_json(), {'status': 'healthy', 'memories_count': 3})

        # Deleting unknown ID returns 404
        self.assertEqual(client.delete('/memories/does-not-exist').status_code, 404)


if __name__ == '__main__':
    unittest.main()
