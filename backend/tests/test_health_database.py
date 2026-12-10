"""LV2-018: /health must report a database outage instead of claiming to be healthy."""
from contextlib import contextmanager

from fastapi.testclient import TestClient

import app as app_module
import health


class _BrokenCursor:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, *_args):
        raise RuntimeError("server closed the connection unexpectedly")


class _BrokenConnection:
    def cursor(self):
        return _BrokenCursor()

    def rollback(self):
        pass


def test_health_returns_503_when_the_database_query_fails(monkeypatch):
    @contextmanager
    def broken():
        yield _BrokenConnection()

    monkeypatch.setattr(health, "get_db_connection", broken)
    response = TestClient(app_module.app).get("/health")
    assert response.status_code == 503
    assert response.json()["checks"]["database"] == "error"
