import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

# Ensure memory-service/ is importable regardless of current working directory
SERVICE_DIR = str(Path(__file__).resolve().parents[1])
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

import memory_service as ms  # noqa: E402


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
        mock_replace.assert_called_once_with(f'{self.memory_file}.tmp', self.memory_file)
        self.assertFalse(os.path.exists(f'{self.memory_file}.tmp'))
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


if __name__ == '__main__':
    unittest.main()
