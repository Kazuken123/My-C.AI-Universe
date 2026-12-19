import contextlib
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import threading
import unittest
from unittest import mock

import numpy as np

# Ensure memory-service/ is importable regardless of current working directory
SERVICE_DIR = str(Path(__file__).resolve().parents[1])
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

import memory_service  # noqa: E402
ms = memory_service


class DeterministicStubEncoder:
    """Offline deterministic float32 encoder that maps keywords onto orthogonal unit axes."""

    AXES = (
        ('coffee', 'espresso', 'latte', 'cafe'),
        ('dragon', 'sword', 'quest', 'magic'),
        ('music', 'piano', 'concert', 'song'),
        ('space', 'orbit', 'rocket', 'star'),
    )

    def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
        lower = text.lower()
        vec = np.zeros(len(self.AXES) + 1, dtype=np.float32)
        for idx, keywords in enumerate(self.AXES):
            for kw in keywords:
                if kw in lower:
                    vec[idx] += 1.0
        if np.all(vec == 0):
            vec[-1] = 1.0
        if normalize_embeddings:
            norm = np.linalg.norm(vec)
            if norm > 0:
                vec = vec / norm
        return vec.astype(np.float32)


class TestMemoryServiceUnit(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.memory_file = os.path.join(self.tmp_dir.name, 'memories.json')
        self.encoder = DeterministicStubEncoder()
        self.service = ms.MemoryService(
            memory_file=self.memory_file,
            model=self.encoder,
            eager_load=False,
        )

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_save_memories_uses_atomic_os_replace_and_compact_json(self):
        with mock.patch('memory_service.os.replace', wraps=os.replace) as mock_replace:
            mem_id = self.service.add_memory('I love espresso at dawn', character_id='char-1')

        self.assertTrue(mem_id)
        mock_replace.assert_called_once()
        src_tmp, dst_target = mock_replace.call_args.args
        self.assertEqual(dst_target, os.path.abspath(self.memory_file))
        self.assertTrue(os.path.basename(src_tmp).startswith('.memories.json.'))
        self.assertTrue(src_tmp.endswith('.tmp'))
        leftover_tmps = [name for name in os.listdir(self.tmp_dir.name) if name.endswith('.tmp')]
        self.assertEqual(leftover_tmps, [])
        self.assertTrue(os.path.exists(self.memory_file))

        raw = Path(self.memory_file).read_text(encoding='utf-8')
        # Compact JSON: no pretty-print newlines or ': ' / ', ' formatting
        self.assertNotIn('\n', raw)
        self.assertNotIn('": ', raw)
        parsed = json.loads(raw)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]['id'], mem_id)

    def test_add_memory_deduplicates_and_rejects_story_summary(self):
        summary_id = self.service.add_memory(
            'Internal story recap',
            character_id='char-1',
            source='story_summary',
        )
        self.assertEqual(summary_id, '')
        self.assertEqual(len(self.service.memories), 0)

        first_id = self.service.add_memory('  Loves piano concerts  ', character_id='char-1', session_id='sess-1')
        dup_id = self.service.add_memory('loves piano concerts', character_id='char-1', session_id='sess-1')
        self.assertEqual(first_id, dup_id)
        self.assertEqual(len(self.service.memories), 1)

        # Same content in a different session is stored separately
        other_sess_id = self.service.add_memory('loves piano concerts', character_id='char-1', session_id='sess-2')
        self.assertNotEqual(first_id, other_sess_id)
        self.assertEqual(len(self.service.memories), 2)

    def test_retrieve_float32_dot_product_ranking_and_isolation(self):
        self.service.add_memory('Enjoys espresso and latte art', character_id='char-1', session_id=None, memory_id='m-coffee')
        self.service.add_memory('Fought a dragon with a magic sword', character_id='char-1', session_id='sess-1', memory_id='m-dragon')
        self.service.add_memory('Secret coffee recipe in session 2', character_id='char-1', session_id='sess-2', memory_id='m-sess2')
        self.service.add_memory('Other character coffee preference', character_id='char-2', session_id='sess-1', memory_id='m-other-char')
        # Inject a legacy story_summary record directly to verify retrieval filtering
        self.service.memories.append({
            'id': 'm-summary',
            'content': 'coffee espresso latte story summary',
            'embedding': self.encoder.encode('coffee').tolist(),
            'character_id': 'char-1',
            'session_id': None,
            'source': 'story_summary',
            'metadata': {'source': 'story_summary'},
        })

        # Without session_id: only unscoped (None) memories for char-1 are returned
        results_unscoped = self.service.retrieve_relevant_memories(
            query='coffee',
            character_id='char-1',
            top_k=5,
            threshold=0.3,
            session_id=None,
        )
        self.assertEqual([r['id'] for r in results_unscoped], ['m-coffee'])
        self.assertAlmostEqual(results_unscoped[0]['similarity'], 1.0, places=5)

        # With session_id='sess-1': includes None + sess-1, excludes sess-2, char-2, and story_summary
        results_s1 = self.service.retrieve_relevant_memories(
            query='dragon quest',
            character_id='char-1',
            top_k=5,
            threshold=0.3,
            session_id='sess-1',
        )
        self.assertEqual([r['id'] for r in results_s1], ['m-dragon'])

        # Ranking check with mixed relevance
        self.service.add_memory('Coffee and dragon tale', character_id='char-1', session_id='sess-1', memory_id='m-mixed')
        ranked = self.service.retrieve_relevant_memories(
            query='coffee',
            character_id='char-1',
            top_k=5,
            threshold=0.3,
            session_id='sess-1',
        )
        self.assertEqual([r['id'] for r in ranked], ['m-coffee', 'm-mixed'])
        self.assertGreater(ranked[0]['similarity'], ranked[1]['similarity'])

    def test_get_all_memories_omits_embeddings_and_enforces_boundaries(self):
        self.service.add_memory('Base memory', character_id='char-1', session_id=None, memory_id='m-base')
        self.service.add_memory('Session 1 memory', character_id='char-1', session_id='sess-1', memory_id='m-s1')
        self.service.add_memory('Session 2 memory', character_id='char-1', session_id='sess-2', memory_id='m-s2')
        self.service.add_memory('Other char memory', character_id='char-2', session_id=None, memory_id='m-c2')
        self.service.memories.append({
            'id': 'm-summary',
            'content': 'Hidden story summary',
            'embedding': [0.1, 0.2],
            'character_id': 'char-1',
            'session_id': None,
            'source': 'story_summary',
            'metadata': {},
        })

        base_only = self.service.get_all_memories(character_id='char-1', session_id=None)
        self.assertEqual([m['id'] for m in base_only], ['m-base'])
        self.assertNotIn('embedding', base_only[0])

        sess1_mems = self.service.get_all_memories(character_id='char-1', session_id='sess-1')
        self.assertEqual([m['id'] for m in sess1_mems], ['m-base', 'm-s1'])
        for mem in sess1_mems:
            self.assertNotIn('embedding', mem)

    def test_delete_memory(self):
        mem_id = self.service.add_memory('Temporary note', character_id='char-1', memory_id='m-del')
        self.assertTrue(self.service.delete_memory(mem_id))
        self.assertFalse(self.service.delete_memory(mem_id))
        self.assertEqual(len(self.service.memories), 0)


class TestMemoryServiceHttpApi(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.memory_file = os.path.join(self.tmp_dir.name, 'memories.json')
        self.service = ms.MemoryService(
            memory_file=self.memory_file,
            model=DeterministicStubEncoder(),
            eager_load=False,
        )
        self.app = ms.create_app(self.service)
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_health_endpoint(self):
        res = self.client.get('/health')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json(), {'status': 'healthy', 'memories_count': 0})

    def test_post_memories_validation_and_success(self):
        # Missing content
        res = self.client.post('/memories', json={'character_id': 'char-1'})
        self.assertEqual(res.status_code, 400)

        # Missing character_id
        res = self.client.post('/memories', json={'content': 'Likes rockets'})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.get_json()['error'], 'character_id is required')

        # Valid request
        res = self.client.post('/memories', json={
            'id': 'mem-rocket',
            'content': 'Likes rockets and space orbits',
            'character_id': 'char-1',
            'session_id': 'sess-a',
        })
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json(), {'success': True, 'memory_id': 'mem-rocket'})

        health = self.client.get('/health').get_json()
        self.assertEqual(health['memories_count'], 1)

    def test_post_memories_retrieve_validation_and_session_isolation(self):
        self.client.post('/memories', json={
            'id': 'm-shared',
            'content': 'Favorite drink is espresso',
            'character_id': 'char-1',
        })
        self.client.post('/memories', json={
            'id': 'm-a',
            'content': 'Secret coffee beans in session A',
            'character_id': 'char-1',
            'session_id': 'sess-a',
        })
        self.client.post('/memories', json={
            'id': 'm-b',
            'content': 'Secret coffee beans in session B',
            'character_id': 'char-1',
            'session_id': 'sess-b',
        })

        # Missing query -> 400
        self.assertEqual(
            self.client.post('/memories/retrieve', json={'character_id': 'char-1'}).status_code,
            400,
        )
        # Missing character_id -> 400
        res_no_char = self.client.post('/memories/retrieve', json={'query': 'coffee'})
        self.assertEqual(res_no_char.status_code, 400)
        self.assertEqual(res_no_char.get_json()['error'], 'character_id is required')

        # Invalid top_k -> 400
        self.assertEqual(
            self.client.post('/memories/retrieve', json={
                'query': 'coffee',
                'character_id': 'char-1',
                'top_k': 'not-an-int',
            }).status_code,
            400,
        )

        # Valid session-scoped retrieval
        res = self.client.post('/memories/retrieve', json={
            'query': 'coffee',
            'character_id': 'char-1',
            'session_id': 'sess-a',
            'top_k': 5,
            'threshold': 0.3,
        })
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertEqual(body['count'], 2)
        returned_ids = {m['id'] for m in body['memories']}
        self.assertEqual(returned_ids, {'m-shared', 'm-a'})

    def test_get_memories_requires_character_id_and_omits_embeddings(self):
        # Missing character_id -> 400
        res_missing = self.client.get('/memories')
        self.assertEqual(res_missing.status_code, 400)
        self.assertEqual(res_missing.get_json()['error'], 'character_id is required')

        self.client.post('/memories', json={
            'id': 'm-1',
            'content': 'Plays piano every evening',
            'character_id': 'char-1',
            'session_id': 'sess-1',
        })

        # Without session_id -> session-scoped memory is not leaked
        res_none = self.client.get('/memories?character_id=char-1')
        self.assertEqual(res_none.status_code, 200)
        self.assertEqual(res_none.get_json()['count'], 0)

        # With session_id -> returned without embedding vector
        res_s1 = self.client.get('/memories?character_id=char-1&session_id=sess-1')
        self.assertEqual(res_s1.status_code, 200)
        payload = res_s1.get_json()
        self.assertEqual(payload['count'], 1)
        self.assertEqual(payload['memories'][0]['id'], 'm-1')
        self.assertNotIn('embedding', payload['memories'][0])

    def test_delete_memory_endpoint(self):
        self.client.post('/memories', json={
            'id': 'm-del-1',
            'content': 'To be deleted',
            'character_id': 'char-1',
        })
        res_ok = self.client.delete('/memories/m-del-1')
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.get_json(), {'success': True})

        res_404 = self.client.delete('/memories/m-del-1')
        self.assertEqual(res_404.status_code, 404)

    def test_internal_exceptions_return_500_without_leaking_error_details(self):
        secret_detail = 'sensitive-internal-stack-secret-999'

        with mock.patch.object(self.service, 'add_memory', side_effect=RuntimeError(secret_detail)):
            res = self.client.post('/memories', json={'content': 'hello', 'character_id': 'char-1'})
            self.assertEqual(res.status_code, 500)
            self.assertEqual(res.get_json(), {'error': 'Internal memory service error'})
            self.assertNotIn(secret_detail, res.get_data(as_text=True))

        with mock.patch.object(self.service, 'retrieve_relevant_memories', side_effect=RuntimeError(secret_detail)):
            res = self.client.post('/memories/retrieve', json={'query': 'hello', 'character_id': 'char-1'})
            self.assertEqual(res.status_code, 500)
            self.assertEqual(res.get_json(), {'error': 'Internal memory retrieval error'})
            self.assertNotIn(secret_detail, res.get_data(as_text=True))

        with mock.patch.object(self.service, 'get_all_memories', side_effect=RuntimeError(secret_detail)):
            res = self.client.get('/memories?character_id=char-1')
            self.assertEqual(res.status_code, 500)
            self.assertEqual(res.get_json(), {'error': 'Internal memory query error'})
            self.assertNotIn(secret_detail, res.get_data(as_text=True))

        with mock.patch.object(self.service, 'delete_memory', side_effect=RuntimeError(secret_detail)):
            res = self.client.delete('/memories/any-id')
            self.assertEqual(res.status_code, 500)
            self.assertEqual(res.get_json(), {'error': 'Internal memory deletion error'})
            self.assertNotIn(secret_detail, res.get_data(as_text=True))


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
        self.memory_file = os.path.join(self.temp_dir.name, 'memories.json')
        self.encoder = FakeEncoder()

    def _make_service_and_client(self, memory_file=None, model=None):
        service = memory_service.MemoryService(
            memory_file=memory_file or self.memory_file,
            model=self.encoder if model is None else model,
        )
        app = memory_service.create_app(service=service)
        app.config['TESTING'] = True
        return service, app.test_client()

    def test_import_and_init_are_lazy(self):
        """Importing memory_service and constructing MemoryService must not load SentenceTransformer."""
        self.assertNotIn('sentence_transformers', sys.modules)
        service = memory_service.MemoryService(memory_file=self.memory_file)
        self.assertIsNone(service.model)
        self.assertEqual(service.get_memories_count(), 0)

    def test_multithreaded_add_and_delete_stress(self):
        """8 concurrent threads adding and deleting memories must lose zero writes and keep valid JSON."""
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

        # Verify on-disk JSON is valid, compact, and matches in-memory state
        with open(self.memory_file, 'r', encoding='utf-8') as f:
            raw = f.read()
        self.assertNotIn('\n', raw)
        disk_memories = json.loads(raw)
        self.assertIsInstance(disk_memories, list)
        self.assertEqual(len(disk_memories), expected_count)
        self.assertEqual({m['id'] for m in disk_memories}, set(created_ids))

    def test_write_failure_rolls_back_and_returns_500_on_readonly_dir(self):
        """Writing to a read-only directory must return HTTP 500 and roll back self.memories."""
        ro_dir = os.path.join(self.temp_dir.name, 'readonly_store')
        os.makedirs(ro_dir, exist_ok=True)
        ro_file = os.path.join(ro_dir, 'memories.json')
        service, client = self._make_service_and_client(memory_file=ro_file)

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

        # Make directory read-only (restore permissions in cleanup so TemporaryDirectory can remove it)
        os.chmod(ro_dir, stat.S_IRUSR | stat.S_IXUSR)
        self.addCleanup(lambda: os.chmod(ro_dir, stat.S_IRWXU) if os.path.exists(ro_dir) else None)

        # When running as root (UID 0), POSIX chmod 0500 may still allow writes; fall back to mocking PermissionError.
        if hasattr(os, 'geteuid') and os.geteuid() == 0:
            ctx = mock.patch.object(tempfile, 'NamedTemporaryFile', side_effect=PermissionError('Read-only directory'))
        else:
            ctx = contextlib.nullcontext()

        with ctx:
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
        # Pre-populate disk with mixed-case story_summary entries and a normal memory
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

    def test_corrupt_and_non_list_memory_files_are_backed_up(self):
        """Loading {} or invalid JSON must back up the file, start empty, and allow add_memory."""
        for label, payload in (
            ('dict_json', '{}'),
            ('non_dict_list', '["not-a-dict"]'),
            ('corrupt_json', '{invalid json'),
        ):
            with self.subTest(case=label):
                case_dir = os.path.join(self.temp_dir.name, label)
                os.makedirs(case_dir, exist_ok=True)
                case_file = os.path.join(case_dir, 'memories.json')
                with open(case_file, 'w', encoding='utf-8') as f:
                    f.write(payload)

                service, client = self._make_service_and_client(memory_file=case_file)
                self.assertEqual(service.memories, [])

                backups = [
                    name for name in os.listdir(case_dir)
                    if name.startswith('memories.json.corrupt.')
                ]
                self.assertEqual(len(backups), 1, f"Expected backup file for {label}")
                with open(os.path.join(case_dir, backups[0]), 'r', encoding='utf-8') as bf:
                    self.assertEqual(bf.read(), payload)

                # Adding a new memory must succeed and write a valid list
                res = client.post(
                    '/memories',
                    json={'content': 'Fresh memory after recovery', 'character_id': 'char-1'},
                )
                self.assertEqual(res.status_code, 200)
                with open(case_file, 'r', encoding='utf-8') as f:
                    saved = json.load(f)
                self.assertIsInstance(saved, list)
                self.assertEqual(len(saved), 1)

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
