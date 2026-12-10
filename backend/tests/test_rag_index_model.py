"""LV2-013: the tutor never searches an index built with a different embedding model."""
from types import SimpleNamespace
import sys

import pytest

from services.ai_tutor.rag import retriever


class _Client:
    def __init__(self, metadata):
        self._metadata = metadata

    def get_collection(self, name):
        return SimpleNamespace(metadata=self._metadata, count=lambda: 1)


@pytest.fixture
def fake_index(tmp_path, monkeypatch):
    import sqlite3
    chroma = tmp_path / "chroma_db"
    chroma.mkdir()
    with sqlite3.connect(chroma / "chroma.sqlite3") as conn:
        conn.execute("CREATE TABLE collections (name TEXT)")
        conn.execute("INSERT INTO collections VALUES ('dsa_books')")
    monkeypatch.setattr(retriever, "CHROMA_DIR", tmp_path / "chroma_db")
    monkeypatch.setattr(retriever, "_chroma_client", None)
    monkeypatch.setattr(retriever, "_dsa_collection", None)

    def use(metadata):
        monkeypatch.setitem(sys.modules, "chromadb", SimpleNamespace(PersistentClient=lambda path: _Client(metadata)))
    return use


def test_index_from_another_model_is_refused(fake_index, monkeypatch):
    fake_index({"embedding_model": "models/text-embedding-004"})
    with pytest.raises(LookupError):
        retriever.get_chroma_collection()
    monkeypatch.setattr(retriever, "get_gemini_embedding", lambda q: pytest.fail("must not embed"))
    assert retriever.retrieve_context("What is an AVL tree?") == []


def test_index_without_a_recorded_model_is_refused(fake_index):
    fake_index(None)
    with pytest.raises(LookupError):
        retriever.get_chroma_collection()


def test_index_from_the_current_model_is_used(fake_index):
    fake_index({"embedding_model": retriever.settings.EMBEDDING_MODEL})
    _, collection = retriever.get_chroma_collection()
    assert collection.metadata["embedding_model"] == retriever.settings.EMBEDDING_MODEL
