"""Sentence embeddings with fastembed: the model the server runs (all-MiniLM-L6-v2 as ONNX,
Qdrant/all-MiniLM-L6-v2-onnx), L2-normalised, float32. Cached per event under data/raw/embeddings/.
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Sequence
from pathlib import Path

import numpy as np

from .humaid import Message
from .paths import EMBED_CACHE, FASTEMBED_CACHE

MODEL = "sentence-transformers/all-MiniLM-L6-v2"
ONNX_SOURCE = "Qdrant/all-MiniLM-L6-v2-onnx"
DIM = 384


def runtime() -> str:
    from importlib.metadata import version

    return f"fastembed {version('fastembed')} (Python), onnxruntime {version('onnxruntime')}"


class Embedder:
    def __init__(self, model: str = MODEL, cache_dir: Path = FASTEMBED_CACHE) -> None:
        # The Xet transfer host is not reachable from every build machine; plain HTTPS downloads are.
        os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
        from fastembed import TextEmbedding

        self.model = model
        self._impl = TextEmbedding(model, cache_dir=str(cache_dir))

    def embed(self, texts: Sequence[str]) -> np.ndarray:
        vectors = np.asarray(list(self._impl.embed(list(texts), batch_size=256)), dtype=np.float32)
        return vectors.reshape(len(texts), -1)


def _key(messages: Sequence[Message]) -> str:
    h = hashlib.sha256()
    for m in messages:
        h.update(m.id.encode())
        h.update(b"\0")
        h.update(m.text.encode())
        h.update(b"\0")
    return h.hexdigest()[:16]


def cached_embeddings(
    event: str, messages: Sequence[Message], embedder: Embedder | None = None, cache: Path = EMBED_CACHE
) -> np.ndarray:
    """Embeddings of one event's messages in order, computed once and cached by content hash."""
    path = cache / "minilm" / f"{event}-{_key(messages)}.npy"
    if path.exists():
        return np.load(path)
    embedder = embedder or Embedder()
    vectors = embedder.embed([m.text for m in messages])
    path.parent.mkdir(parents=True, exist_ok=True)
    np.save(path, vectors)
    return vectors
