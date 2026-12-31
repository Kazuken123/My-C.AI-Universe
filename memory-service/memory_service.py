#!/usr/bin/env python3
"""
Character.AI Memory Service
Handles long-term memory storage and retrieval using sentence embeddings.
"""

import json
import logging
import math
import os
import sqlite3
import threading
from typing import Any, Dict, List, Optional
import uuid

from flask import Flask, jsonify, request
import numpy as np

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def _is_story_summary(source: Any) -> bool:
    """Case-insensitive check matching backend/ai/memory/memoryClient.js."""
    return str(source or '').strip().lower() == 'story_summary'


def _extract_session_id(memory: Dict[str, Any]) -> Any:
    """Extract session_id from a memory record or its metadata."""
    if 'session_id' in memory:
        return memory.get('session_id')
    meta = memory.get('metadata') or {}
    if isinstance(meta, dict):
        return meta.get('sessionId') or meta.get('session_id')
    return None


def _encode_metadata(metadata: Any) -> str:
    """Encode memory metadata compactly to keep per-row payloads small."""
    safe_meta = metadata if isinstance(metadata, dict) else {}
    return json.dumps(safe_meta, separators=(',', ':'), ensure_ascii=False)


def _decode_metadata(raw: Any) -> Dict[str, Any]:
    """Decode stored JSON metadata into a dictionary."""
    if not raw:
        return {}
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


class MemoryService:
    def __init__(
        self,
        model_name: str = 'all-MiniLM-L6-v2',
        memory_file: str = 'memories.sqlite',
        model: Any = None,
        legacy_json_file: Optional[str] = None,
    ):
        """
        Initialize the memory service with SQLite WAL persistence and lazy sentence transformer loading.

        Args:
            model_name: Sentence transformer model name
            memory_file: SQLite database path (or legacy .json path to derive sibling .sqlite)
            model: Optional pre-configured encoder instance (useful for testing)
            legacy_json_file: Optional legacy JSON file path for one-time migration
        """
        self.model_name = model_name
        if memory_file.endswith('.json'):
            self.db_file = f"{os.path.splitext(memory_file)[0]}.sqlite"
            self.legacy_json_file = legacy_json_file or memory_file
        else:
            self.db_file = memory_file
            self.legacy_json_file = legacy_json_file or f"{os.path.splitext(memory_file)[0]}.json"
        self.memory_file = self.db_file
        self.memories: List[Dict[str, Any]] = []
        self.model = model
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_file, check_same_thread=False)

        self._init_db()
        self.load_memories()

    def _init_db(self):
        """Configure SQLite WAL mode and create the memories table if needed."""
        with self._lock:
            self._conn.execute('PRAGMA journal_mode=WAL')
            self._conn.execute('PRAGMA synchronous=NORMAL')
            self._conn.execute('PRAGMA busy_timeout=5000')
            with self._conn:
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS memories (
                        id TEXT PRIMARY KEY,
                        content TEXT,
                        embedding BLOB,
                        character_id TEXT,
                        session_id TEXT,
                        source TEXT,
                        metadata TEXT,
                        created_at TEXT
                    )
                    """
                )

    def close(self):
        """Close the underlying SQLite connection safely."""
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    def _load_model(self):
        """Lazy load the sentence transformer model."""
        with self._lock:
            if self.model is None:
                from sentence_transformers import SentenceTransformer

                logger.info(f"Loading sentence transformer model: {self.model_name}")
                self.model = SentenceTransformer(self.model_name)
                logger.info("Model loaded successfully")

    def get_memories_count(self) -> int:
        """Return the number of stored memories safely under lock."""
        with self._lock:
            return len(self.memories)

    def _migrate_legacy_json(self):
        """Import legacy memories.json into SQLite in one transaction, preserving corrupt files untouched."""
        try:
            with open(self.legacy_json_file, 'r', encoding='utf-8') as f:
                loaded = json.load(f)
            if not isinstance(loaded, list) or not all(isinstance(item, dict) for item in loaded):
                raise ValueError("Memories file must contain a JSON list of objects")

            rows = []
            for item in loaded:
                meta = item.get('metadata') if isinstance(item.get('metadata'), dict) else {}
                resolved_session_id = _extract_session_id(item)
                resolved_source = item.get('source') or meta.get('source', 'conversation')
                raw_embedding = item.get('embedding')
                if raw_embedding is not None:
                    embedding_blob = np.asarray(raw_embedding, dtype=np.float32).tobytes()
                else:
                    embedding_blob = b''
                rows.append((
                    item.get('id') or meta.get('id') or str(uuid.uuid4()),
                    item.get('content', ''),
                    embedding_blob,
                    item.get('character_id'),
                    resolved_session_id,
                    resolved_source,
                    _encode_metadata(meta),
                    item.get('created_at') or str(np.datetime64('now')),
                ))

            with self._conn:
                self._conn.executemany(
                    """
                    INSERT OR IGNORE INTO memories
                        (id, content, embedding, character_id, session_id, source, metadata, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows,
                )

            migrated_path = f"{self.legacy_json_file}.migrated"
            os.replace(self.legacy_json_file, migrated_path)
            logger.info(
                f"Migrated {len(rows)} legacy memories from {self.legacy_json_file} to {self.db_file}"
            )
        except Exception as e:
            logger.error(f"Error migrating legacy memories from {self.legacy_json_file}: {e}")

    def load_memories(self):
        """Load memories from SQLite, migrating a legacy memories.json once if the table is empty."""
        with self._lock:
            row_count = self._conn.execute('SELECT COUNT(*) FROM memories').fetchone()[0]
            if row_count == 0 and self.legacy_json_file and os.path.exists(self.legacy_json_file):
                self._migrate_legacy_json()

            cursor = self._conn.execute(
                """
                SELECT id, content, embedding, character_id, session_id, source, metadata, created_at
                FROM memories
                """
            )
            loaded: List[Dict[str, Any]] = []
            for mem_id, content, emb_blob, character_id, session_id, source, meta_json, created_at in cursor.fetchall():
                embedding = (
                    np.frombuffer(emb_blob, dtype=np.float32).copy()
                    if emb_blob
                    else np.array([], dtype=np.float32)
                )
                loaded.append({
                    'id': mem_id,
                    'content': content,
                    'embedding': embedding,
                    'character_id': character_id,
                    'session_id': session_id,
                    'source': source if source is not None else 'conversation',
                    'metadata': _decode_metadata(meta_json),
                    'created_at': created_at,
                })

            self.memories = loaded
            logger.info(f"Loaded {len(self.memories)} memories from {self.db_file}")

    def add_memory(
        self,
        content: str,
        character_id: str = None,
        metadata: Dict = None,
        session_id: str = None,
        source: str = 'conversation',
        memory_id: str = None,
    ) -> str:
        """
        Add a new memory with normalized float32 embedding, deduplication, and single-row SQLite WAL persistence.
        """
        metadata = metadata or {}
        resolved_session_id = session_id or metadata.get('sessionId') or metadata.get('session_id')
        resolved_source = source or metadata.get('source', 'conversation')

        if _is_story_summary(resolved_source) or _is_story_summary(metadata.get('source')):
            return ''

        clean_content = content.strip()
        clean_lower = clean_content.lower()

        with self._lock:
            for existing in self.memories:
                existing_session = _extract_session_id(existing)
                if (
                    existing.get('character_id') == character_id
                    and existing_session == resolved_session_id
                    and existing.get('content', '').strip().lower() == clean_lower
                ):
                    return existing['id']

            self._load_model()
            embedding = np.asarray(
                self.model.encode(clean_content, normalize_embeddings=True),
                dtype=np.float32,
            )

            final_id = memory_id or metadata.get('id') or str(uuid.uuid4())
            created_at = str(np.datetime64('now'))
            meta_json = _encode_metadata(metadata)

            with self._conn:
                cursor = self._conn.execute(
                    """
                    INSERT OR IGNORE INTO memories
                        (id, content, embedding, character_id, session_id, source, metadata, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        final_id,
                        clean_content,
                        embedding.tobytes(),
                        character_id,
                        resolved_session_id,
                        resolved_source,
                        meta_json,
                        created_at,
                    ),
                )

            if cursor.rowcount > 0:
                self.memories.append({
                    'id': final_id,
                    'content': clean_content,
                    'embedding': embedding,
                    'character_id': character_id,
                    'session_id': resolved_session_id,
                    'source': resolved_source,
                    'metadata': metadata,
                    'created_at': created_at,
                })
                logger.info(f"Added memory [{final_id}]: {clean_content[:50]}...")

            return final_id

    def retrieve_relevant_memories(
        self,
        query: str,
        character_id: str = None,
        top_k: int = 3,
        threshold: float = 0.3,
        session_id: str = None,
    ) -> List[Dict[str, Any]]:
        """
        Retrieve relevant memories using fast float32 dot-product matrix multiplication.
        """
        with self._lock:
            memories_snapshot = list(self.memories)

        if not memories_snapshot:
            return []

        filtered_memories = []
        for m in memories_snapshot:
            if character_id and m.get('character_id') != character_id:
                continue

            meta = m.get('metadata') or {}
            mem_source = m.get('source') or (meta.get('source', 'conversation') if isinstance(meta, dict) else 'conversation')
            meta_source = meta.get('source') if isinstance(meta, dict) else None
            if _is_story_summary(mem_source) or _is_story_summary(meta_source):
                continue

            mem_session_id = _extract_session_id(m)

            if session_id:
                if mem_session_id is not None and mem_session_id != session_id:
                    continue
            else:
                if mem_session_id is not None:
                    continue

            filtered_memories.append(m)

        if not filtered_memories:
            return []

        self._load_model()
        query_embedding = np.asarray(
            self.model.encode(query, normalize_embeddings=True),
            dtype=np.float32,
        ).reshape(1, -1)
        memory_embeddings = np.asarray([m['embedding'] for m in filtered_memories], dtype=np.float32)
        similarities = np.dot(memory_embeddings, query_embedding[0])

        relevant_indices = np.argsort(similarities)[::-1][:top_k]
        relevant_memories = []

        for idx in relevant_indices:
            similarity = float(similarities[idx])
            if similarity >= threshold:
                item = filtered_memories[idx]
                relevant_memories.append({
                    'id': item.get('id'),
                    'content': item.get('content'),
                    'character_id': item.get('character_id'),
                    'session_id': item.get('session_id'),
                    'source': item.get('source', 'conversation'),
                    'similarity': similarity,
                })

        logger.info(f"Retrieved {len(relevant_memories)} relevant memories for query: {query[:50]}...")
        return relevant_memories

    def get_all_memories(self, character_id: str = None, session_id: str = None) -> List[Dict[str, Any]]:
        """Get memories without the heavy 384-float embedding vector, strictly enforcing session boundaries."""
        with self._lock:
            memories_snapshot = list(self.memories)

        source_list = (
            [m for m in memories_snapshot if m.get('character_id') == character_id]
            if character_id
            else memories_snapshot
        )
        source_list = [
            m for m in source_list
            if not _is_story_summary(m.get('source') or ((m.get('metadata') or {}).get('source') if isinstance(m.get('metadata'), dict) else None))
            and not _is_story_summary((m.get('metadata') or {}).get('source') if isinstance(m.get('metadata'), dict) else None)
        ]
        if session_id:
            source_list = [
                m for m in source_list
                if _extract_session_id(m) in (None, session_id)
            ]
        else:
            source_list = [
                m for m in source_list
                if _extract_session_id(m) is None
            ]
        return [
            {k: v for k, v in m.items() if k != 'embedding'}
            for m in source_list
        ]

    def delete_memory(self, memory_id: str) -> bool:
        """Delete a memory by ID in a single SQLite transaction, leaving in-memory state intact on failure."""
        with self._lock:
            if not any(m.get('id') == memory_id for m in self.memories):
                return False

            with self._conn:
                self._conn.execute('DELETE FROM memories WHERE id = ?', (memory_id,))

            self.memories = [m for m in self.memories if m.get('id') != memory_id]
            logger.info(f"Deleted memory: {memory_id}")
            return True


def create_app(
    service: Optional[MemoryService] = None,
    memory_file: str = 'memories.sqlite',
    model_name: str = 'all-MiniLM-L6-v2',
    model: Any = None,
) -> Flask:
    """Create and configure the Flask application with a MemoryService instance."""
    memory_service = service or MemoryService(
        model_name=model_name,
        memory_file=memory_file,
        model=model,
    )

    app = Flask(__name__)
    app.config['MEMORY_SERVICE'] = memory_service

    @app.route('/health', methods=['GET'])
    def health():
        """Health check endpoint."""
        return jsonify({
            'status': 'healthy',
            'memories_count': memory_service.get_memories_count(),
        })

    @app.route('/memories', methods=['POST'])
    def add_memory():
        """Add a new memory."""
        try:
            data = request.get_json(silent=True)

            if not data or not isinstance(data.get('content'), str) or not data['content'].strip():
                return jsonify({'error': 'Valid content string is required'}), 400

            content = data['content'].strip()[:2000]
            character_id = data.get('character_id')
            if not character_id or not isinstance(character_id, str):
                return jsonify({'error': 'character_id is required'}), 400

            session_id = data.get('session_id')
            source = data.get('source', 'conversation')
            memory_id = data.get('id')
            metadata = data.get('metadata', {}) if isinstance(data.get('metadata'), dict) else {}

            saved_id = memory_service.add_memory(
                content=content,
                character_id=character_id,
                metadata=metadata,
                session_id=session_id,
                source=source,
                memory_id=memory_id,
            )

            return jsonify({
                'success': True,
                'memory_id': saved_id,
            })

        except Exception as e:
            logger.error(f"Error adding memory: {e}")
            return jsonify({'error': 'Internal memory service error'}), 500

    @app.route('/memories/retrieve', methods=['POST'])
    def retrieve_memories():
        """Retrieve relevant memories for a query."""
        try:
            data = request.get_json(silent=True)

            if not data or not isinstance(data.get('query'), str) or not data['query'].strip():
                return jsonify({'error': 'Query is required'}), 400

            query = data['query'].strip()[:1000]
            character_id = data.get('character_id')
            if not character_id or not isinstance(character_id, str):
                return jsonify({'error': 'character_id is required'}), 400

            session_id = data.get('session_id')
            try:
                raw_top_k = data.get('top_k', 3)
                raw_threshold = data.get('threshold', 0.3)
                if isinstance(raw_top_k, bool) or isinstance(raw_threshold, bool):
                    raise ValueError('Boolean values are not valid numeric parameters')
                top_k = max(1, min(20, int(raw_top_k)))
                parsed_threshold = float(raw_threshold)
                if not math.isfinite(parsed_threshold):
                    raise ValueError('Threshold must be finite')
                threshold = max(0.0, min(1.0, parsed_threshold))
            except (ValueError, TypeError):
                return jsonify({'error': 'Invalid top_k or threshold parameter'}), 400

            relevant_memories = memory_service.retrieve_relevant_memories(
                query=query,
                character_id=character_id,
                top_k=top_k,
                threshold=threshold,
                session_id=session_id,
            )

            memories_for_chat = [
                {
                    'id': m.get('id'),
                    'content': m['content'],
                    'similarity': m['similarity'],
                }
                for m in relevant_memories
            ]

            return jsonify({
                'memories': memories_for_chat,
                'count': len(memories_for_chat),
            })

        except Exception as e:
            logger.error(f"Error retrieving memories: {e}")
            return jsonify({'error': 'Internal memory retrieval error'}), 500

    @app.route('/memories', methods=['GET'])
    def get_memories():
        """Get memories strictly scoped by character_id and optional session_id."""
        try:
            character_id = request.args.get('character_id')
            if not character_id:
                return jsonify({'error': 'character_id is required'}), 400

            session_id = request.args.get('session_id')
            memories = memory_service.get_all_memories(character_id, session_id=session_id)

            return jsonify({
                'memories': memories,
                'count': len(memories),
            })

        except Exception as e:
            logger.error(f"Error getting memories: {e}")
            return jsonify({'error': 'Internal memory query error'}), 500

    @app.route('/memories/<memory_id>', methods=['DELETE'])
    def delete_memory(memory_id):
        """Delete a memory by ID."""
        try:
            success = memory_service.delete_memory(memory_id)

            if success:
                return jsonify({'success': True})
            return jsonify({'error': 'Memory not found'}), 404

        except Exception as e:
            logger.error(f"Error deleting memory: {e}")
            return jsonify({'error': 'Internal memory deletion error'}), 500

    return app


if __name__ == '__main__':
    # Disable debug reloader so SentenceTransformer model is only loaded once into memory
    create_app().run(host='localhost', port=5001, debug=False, use_reloader=False)
