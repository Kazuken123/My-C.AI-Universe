import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest

# Ensure memory-service directory is importable when pytest runs from repo root or memory-service/
SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import memory_service as ms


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
    assert replace_calls == [(f"{memory_file}.tmp", memory_file)]
    assert Path(memory_file).exists()
    assert not Path(f"{memory_file}.tmp").exists()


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
