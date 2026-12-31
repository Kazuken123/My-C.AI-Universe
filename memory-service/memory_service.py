#!/usr/bin/env python3
"""
Character.AI Memory Service
Handles long-term memory storage and retrieval using sentence embeddings.
"""

from datetime import datetime, timezone
import json
import logging
import math
import os
import tempfile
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


class MemoryService:
    def __init__(
        self,
        model_name: str = 'all-MiniLM-L6-v2',
        memory_file: str = 'memories.json',
        model: Any = None,
        eager_load: bool = False,
    ):
        """
        Initialize the memory service with lazy sentence transformer loading or an injected encoder.

        Args:
            model_name: Sentence transformer model name
            memory_file: File to store memories
            model: Optional pre-configured encoder exposing `.encode(text, normalize_embeddings=True)`
            eager_load: Whether to eagerly load SentenceTransformer during __init__
        """
        self.model_name = model_name
        self.memory_file = memory_file
        self.memories: List[Dict[str, Any]] = []
        self.model = model
        self._lock = threading.RLock()

        # Load memories from file
        self.load_memories()

        # Initialize model eagerly only when requested and no encoder was injected
        if eager_load and self.model is None:
            self._load_model()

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

    def _backup_corrupt_file(self) -> Optional[str]:
        """Move a corrupt or structurally invalid memory file to a timestamped backup."""
        timestamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        backup_file = f"{self.memory_file}.corrupt.{timestamp}"
        if os.path.exists(backup_file):
            backup_file = f"{backup_file}.{uuid.uuid4().hex[:8]}"
        try:
            os.replace(self.memory_file, backup_file)
            logger.warning(f"Backed up invalid memory file to {backup_file}")
            return backup_file
        except OSError as backup_err:
            logger.error(f"Failed to back up invalid memory file {self.memory_file}: {backup_err}")
            return None

    def load_memories(self):
        """Load memories from JSON file, backing up corrupt or non-list files."""
        with self._lock:
            if os.path.exists(self.memory_file):
                try:
                    with open(self.memory_file, 'r', encoding='utf-8') as f:
                        loaded = json.load(f)
                    if not isinstance(loaded, list) or not all(isinstance(item, dict) for item in loaded):
                        raise ValueError("Memories file must contain a JSON list of objects")
                    self.memories = loaded
                    logger.info(f"Loaded {len(self.memories)} memories from {self.memory_file}")
                except Exception as e:
                    logger.error(f"Error loading memories from {self.memory_file}: {e}")
                    self._backup_corrupt_file()
                    self.memories = []
            else:
                logger.info(f"No existing memory file found at {self.memory_file}")
                self.memories = []

    def save_memories(self):
        """Save memories to JSON file atomically using a unique temporary file, fsync, and os.replace."""
        with self._lock:
            target_path = os.path.abspath(self.memory_file)
            target_dir = os.path.dirname(target_path) or '.'
            temp_file = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode='w',
                    encoding='utf-8',
                    dir=target_dir,
                    prefix=f".{os.path.basename(target_path)}.",
                    suffix='.tmp',
                    delete=False,
                ) as f:
                    temp_file = f.name
                    json.dump(self.memories, f, separators=(',', ':'), ensure_ascii=False)
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(temp_file, target_path)
                temp_file = None
                logger.info(f"Saved {len(self.memories)} memories to {self.memory_file}")
            except Exception as e:
                logger.error(f"Error saving memories: {e}")
                if temp_file and os.path.exists(temp_file):
                    try:
                        os.remove(temp_file)
                    except OSError:
                        pass
                raise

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
        Add a new memory with normalized float32 embedding, deduplication, and session boundary metadata.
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
            ).tolist()

            final_id = memory_id or metadata.get('id') or str(uuid.uuid4())
            memory = {
                'id': final_id,
                'content': clean_content,
                'embedding': embedding,
                'character_id': character_id,
                'session_id': resolved_session_id,
                'source': resolved_source,
                'metadata': metadata,
                'created_at': str(np.datetime64('now')),
            }

            self.memories.append(memory)
            try:
                self.save_memories()
            except Exception:
                self.memories.pop()
                raise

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
            if not self.memories:
                return []

            filtered_memories = []
            for m in self.memories:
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
            source_list = (
                [m for m in self.memories if m.get('character_id') == character_id]
                if character_id
                else list(self.memories)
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
        """Delete a memory by ID, rolling back in-memory state if persistence fails."""
        with self._lock:
            previous_memories = list(self.memories)
            remaining = [m for m in self.memories if m.get('id') != memory_id]

            if len(remaining) < len(previous_memories):
                self.memories = remaining
                try:
                    self.save_memories()
                except Exception:
                    self.memories = previous_memories
                    raise
                logger.info(f"Deleted memory: {memory_id}")
                return True
            return False

# Lazy global memory service singleton (avoids loading SentenceTransformer on import)
_default_memory_service: Optional[MemoryService] = None


def get_memory_service() -> MemoryService:
    """Return the shared default MemoryService instance, initializing lazily on first use."""
    global _default_memory_service
    if _default_memory_service is None:
        _default_memory_service = MemoryService(eager_load=False)
    return _default_memory_service


def create_app(
    service: Optional[MemoryService] = None,
    memory_file: str = 'memories.json',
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
