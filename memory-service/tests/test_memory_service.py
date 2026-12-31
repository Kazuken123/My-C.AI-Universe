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
import pytest

# Ensure memory-service directory is importable when pytest runs from repo root or memory-service/
SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import memory_service  # noqa: E402
ms = memory_service


class DeterministicFloat32Encoder:
    """
    Offline deterministic float32 stub encoder.
    Produces normalized 16-dimensional float32 unit vectors based on token hashing
    so identical/overlapping texts score high cosine similarity without network calls.
    """

    def __init__(self, dim: int = 16):
        self.dim = dim
        self.calls = []

    def encode(self, text: str, normalize_embeddings: bool = True) -> np.ndarray:
        self.calls.append((text, normalize_embeddings))
        vec = np.zeros(self.dim, dtype=np.float32)
        tokens = [t.strip(".,!?;:\"'()[]{}").lower() for t in str(text).split()]
        tokens = [t for t in tokens if t]
        if not tokens:
            vec[0] = 1.0
            return vec
        for token in tokens:
            idx = sum(ord(ch) * (i + 1) for i, ch in enumerate(token)) % self.dim
            vec[idx] += 1.0
        if normalize_embeddings:
            norm = float(np.linalg.norm(vec))
            if norm > 0:
                vec = (vec / norm).astype(np.float32)
        return vec.astype(np.float32)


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


@pytest.fixture
def encoder():
    return DeterministicFloat32Encoder()


@pytest.fixture
def service_and_client(tmp_path, encoder):
    memory_file = str(tmp_path / "memories.json")
    service = ms.MemoryService(memory_file=memory_file, model=encoder)
    app = ms.create_app(service=service)
    app.config["TESTING"] = True
    return service, app.test_client(), memory_file


def test_deferred_model_loading_does_not_load_on_init_or_health(tmp_path):
    memory_file = str(tmp_path / "memories.json")
    service = ms.MemoryService(memory_file=memory_file)
    assert service.model is None

    app = ms.create_app(service=service)
    client = app.test_client()
    res = client.get("/health")
    assert res.status_code == 200
    assert res.get_json() == {"status": "healthy", "memories_count": 0}
    assert service.model is None


def test_add_memory_validation_and_deduplication(service_and_client, encoder):
    service, client, memory_file = service_and_client

    # Missing content
    assert client.post("/memories", json={"character_id": "char_1"}).status_code == 400
    # Blank content
    assert client.post("/memories", json={"content": "   ", "character_id": "char_1"}).status_code == 400
    # Missing character_id
    assert client.post("/memories", json={"content": "User likes ramen"}).status_code == 400
    # Non-string character_id
    assert client.post("/memories", json={"content": "User likes ramen", "character_id": 123}).status_code == 400

    # Valid add
    res1 = client.post(
        "/memories",
        json={
            "id": "mem_1",
            "content": "  User loves spicy miso ramen  ",
            "character_id": "char_kana",
            "session_id": "sess_a",
        },
    )
    assert res1.status_code == 200
    assert res1.get_json() == {"success": True, "memory_id": "mem_1"}
    assert len(encoder.calls) == 1

    # Duplicate content (case-insensitive, trimmed) in same character + session returns existing ID without re-encoding
    res2 = client.post(
        "/memories",
        json={
            "id": "mem_dup",
            "content": "user loves spicy miso ramen",
            "character_id": "char_kana",
            "session_id": "sess_a",
        },
    )
    assert res2.status_code == 200
    assert res2.get_json() == {"success": True, "memory_id": "mem_1"}
    assert len(encoder.calls) == 1
    assert len(service.memories) == 1

    # Health count reflects stored memories
    health = client.get("/health").get_json()
    assert health == {"status": "healthy", "memories_count": 1}

    # Verify compact JSON serialization on disk (separators=(',', ':'))
    raw_disk = Path(memory_file).read_text(encoding="utf-8")
    assert '": ' not in raw_disk
    assert "\n" not in raw_disk
    parsed = json.loads(raw_disk)
    assert len(parsed) == 1
    assert parsed[0]["id"] == "mem_1"


def test_story_summary_excluded_from_add_get_and_retrieve(service_and_client):
    service, client, _ = service_and_client

    # Adding a story_summary returns empty memory_id and stores nothing
    res = client.post(
        "/memories",
        json={
            "content": "Chapter 1 summary: the heroes entered the castle.",
            "character_id": "char_kana",
            "session_id": "sess_1",
            "source": "story_summary",
        },
    )
    assert res.status_code == 200
    assert res.get_json() == {"success": True, "memory_id": ""}
    assert len(service.memories) == 0

    # Even if a legacy story_summary record already exists in memory storage, GET and retrieve exclude it
    service.memories.append(
        {
            "id": "legacy_summary",
            "content": "Legacy summary record",
            "embedding": service.model.encode("Legacy summary record", normalize_embeddings=True).tolist(),
            "character_id": "char_kana",
            "session_id": None,
            "source": "story_summary",
            "metadata": {"source": "story_summary"},
        }
    )

    get_res = client.get("/memories?character_id=char_kana")
    assert get_res.status_code == 200
    assert get_res.get_json() == {"memories": [], "count": 0}

    ret_res = client.post(
        "/memories/retrieve",
        json={"query": "Legacy summary record", "character_id": "char_kana", "threshold": 0.0},
    )
    assert ret_res.status_code == 200
    assert ret_res.get_json() == {"memories": [], "count": 0}


def test_atomic_writes_use_os_replace_and_leave_no_tmp_file(service_and_client, monkeypatch):
    service, client, memory_file = service_and_client
    replace_calls = []
    real_replace = os.replace

    def spy_replace(src, dst):
        replace_calls.append((src, dst))
        return real_replace(src, dst)

    monkeypatch.setattr(ms.os, "replace", spy_replace)

    res = client.post(
        "/memories",
        json={"id": "mem_atomic", "content": "Atomic persistence check", "character_id": "char_1"},
    )
    assert res.status_code == 200
    assert len(replace_calls) == 1
    src_tmp, dst_target = replace_calls[0]
    assert dst_target == os.path.abspath(memory_file)
    assert src_tmp.endswith(".tmp")
    assert Path(memory_file).exists()
    assert not any(p.name.endswith(".tmp") for p in Path(memory_file).parent.iterdir())


def test_session_isolation_and_character_scoping_on_get_and_retrieve(service_and_client):
    _, client, _ = service_and_client

    # GET /memories requires character_id
    missing_char = client.get("/memories")
    assert missing_char.status_code == 400
    assert missing_char.get_json()["error"] == "character_id is required"

    # Seed global memory (session_id=None), session A, session B, and another character
    client.post(
        "/memories",
        json={"id": "m_global", "content": "astronomy telescope nebula", "character_id": "char_a"},
    )
    client.post(
        "/memories",
        json={
            "id": "m_sess1",
            "content": "astronomy comet orbit",
            "character_id": "char_a",
            "session_id": "sess_1",
        },
    )
    client.post(
        "/memories",
        json={
            "id": "m_sess2",
            "content": "astronomy pulsar secret",
            "character_id": "char_a",
            "session_id": "sess_2",
        },
    )
    client.post(
        "/memories",
        json={
            "id": "m_other_char",
            "content": "astronomy telescope nebula",
            "character_id": "char_b",
            "session_id": "sess_1",
        },
    )

    # GET without session_id returns ONLY global (session_id=None) memories for char_a, stripped of embeddings
    res_global = client.get("/memories?character_id=char_a")
    assert res_global.status_code == 200
    body_global = res_global.get_json()
    assert [m["id"] for m in body_global["memories"]] == ["m_global"]
    assert "embedding" not in body_global["memories"][0]

    # GET with session_id=sess_1 returns global + sess_1, never sess_2 or char_b
    res_s1 = client.get("/memories?character_id=char_a&session_id=sess_1")
    assert res_s1.status_code == 200
    assert {m["id"] for m in res_s1.get_json()["memories"]} == {"m_global", "m_sess1"}
    for mem in res_s1.get_json()["memories"]:
        assert "embedding" not in mem

    # Retrieve for sess_1 sees global + sess_1, never sess_2 or char_b
    ret_s1 = client.post(
        "/memories/retrieve",
        json={
            "query": "astronomy pulsar secret",
            "character_id": "char_a",
            "session_id": "sess_1",
            "top_k": 5,
            "threshold": 0.0,
        },
    )
    assert ret_s1.status_code == 200
    ret_ids = {m["id"] for m in ret_s1.get_json()["memories"]}
    assert ret_ids == {"m_global", "m_sess1"}
    assert "m_sess2" not in ret_ids
    assert "m_other_char" not in ret_ids

    # Retrieve without session_id sees ONLY global memories
    ret_global = client.post(
        "/memories/retrieve",
        json={
            "query": "astronomy comet orbit",
            "character_id": "char_a",
            "top_k": 5,
            "threshold": 0.0,
        },
    )
    assert ret_global.status_code == 200
    assert [m["id"] for m in ret_global.get_json()["memories"]] == ["m_global"]


def test_retrieve_float32_dot_product_ranking_threshold_and_validation(service_and_client, monkeypatch):
    _, client, _ = service_and_client

    # Validation errors
    assert client.post("/memories/retrieve", json={"character_id": "char_a"}).status_code == 400
    assert client.post("/memories/retrieve", json={"query": "hi"}).status_code == 400
    assert (
        client.post(
            "/memories/retrieve",
            json={"query": "hi", "character_id": "char_a", "top_k": "not-an-int"},
        ).status_code
        == 400
    )

    client.post(
        "/memories",
        json={"id": "m_match", "content": "coffee espresso latte", "character_id": "char_a"},
    )
    client.post(
        "/memories",
        json={"id": "m_other", "content": "quantum mechanics relativity", "character_id": "char_a"},
    )

    dot_dtypes = []
    real_dot = np.dot

    def spy_dot(a, b):
        dot_dtypes.append((a.dtype, b.dtype))
        return real_dot(a, b)

    monkeypatch.setattr(ms.np, "dot", spy_dot)

    res = client.post(
        "/memories/retrieve",
        json={
            "query": "coffee espresso latte",
            "character_id": "char_a",
            "top_k": 1,
            "threshold": 0.9,
        },
    )
    assert res.status_code == 200
    payload = res.get_json()
    assert payload["count"] == 1
    assert payload["memories"][0]["id"] == "m_match"
    assert payload["memories"][0]["similarity"] == pytest.approx(1.0, abs=1e-5)
    assert dot_dtypes == [(np.float32, np.float32)]


def test_delete_memory_and_404(service_and_client):
    _, client, memory_file = service_and_client

    client.post(
        "/memories",
        json={"id": "mem_del", "content": "Temporary note", "character_id": "char_a"},
    )

    res_ok = client.delete("/memories/mem_del")
    assert res_ok.status_code == 200
    assert res_ok.get_json() == {"success": True}

    res_missing = client.delete("/memories/mem_del")
    assert res_missing.status_code == 404
    assert res_missing.get_json() == {"error": "Memory not found"}

    assert json.loads(Path(memory_file).read_text(encoding="utf-8")) == []


def test_sanitized_http_500_responses_never_leak_exception_text():
    secret_msg = "SUPER_SECRET_INTERNAL_STACK_PATH_/etc/shadow"

    class FailingService:
        memories = []

        def get_memories_count(self):
            return 0

        def add_memory(self, **kwargs):
            raise RuntimeError(secret_msg)

        def retrieve_relevant_memories(self, **kwargs):
            raise RuntimeError(secret_msg)

        def get_all_memories(self, *args, **kwargs):
            raise RuntimeError(secret_msg)

        def delete_memory(self, *args, **kwargs):
            raise RuntimeError(secret_msg)

    app = ms.create_app(service=FailingService())
    client = app.test_client()

    r_add = client.post("/memories", json={"content": "hello", "character_id": "c1"})
    assert r_add.status_code == 500
    assert secret_msg not in r_add.get_data(as_text=True)
    assert r_add.get_json() == {"error": "Internal memory service error"}

    r_ret = client.post("/memories/retrieve", json={"query": "hello", "character_id": "c1"})
    assert r_ret.status_code == 500
    assert secret_msg not in r_ret.get_data(as_text=True)
    assert r_ret.get_json() == {"error": "Internal memory retrieval error"}

    r_get = client.get("/memories?character_id=c1")
    assert r_get.status_code == 500
    assert secret_msg not in r_get.get_data(as_text=True)
    assert r_get.get_json() == {"error": "Internal memory query error"}

    r_del = client.delete("/memories/m1")
    assert r_del.status_code == 500
    assert secret_msg not in r_del.get_data(as_text=True)
    assert r_del.get_json() == {"error": "Internal memory deletion error"}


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
