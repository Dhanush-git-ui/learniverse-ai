"""Phase 5: the AI tutor as a separate service, and the core's client for it."""
import httpx
import pytest
import requests
from fastapi.testclient import TestClient

from config import settings
from services.ai_tutor import client
from services.ai_tutor.app import app as tutor_app

TOKEN = "tutor-test-token-0123456789"
BUNDLE = {"answer": "A stack is LIFO.", "teacher_answer": "A stack is LIFO.", "peer_answer": "", "sources": []}


@pytest.fixture
def tutor_service(monkeypatch):
    monkeypatch.setenv("AI_TUTOR_SERVICE_TOKEN", TOKEN)

    async def fake_pipeline(**kwargs):
        assert kwargs["history"] == [{"role": "user", "content": "hi"}]
        return BUNDLE

    monkeypatch.setattr("services.ai_tutor.rag.rag_pipeline.run_rag_pipeline", fake_pipeline)
    return TestClient(tutor_app)


@pytest.fixture
def remote(monkeypatch, tutor_service):
    """Point the core at the tutor service, delivering its HTTP calls to the in-process app."""
    monkeypatch.setattr(settings, "AI_TUTOR_URL", "http://tutor.internal")
    monkeypatch.setattr(settings, "AI_TUTOR_SERVICE_TOKEN", TOKEN)
    real_client = httpx.AsyncClient
    seen = []

    def via_app(*args, **kwargs):
        seen.append(kwargs.get("timeout"))
        return real_client(transport=httpx.ASGITransport(app=tutor_app), timeout=kwargs.get("timeout"))

    monkeypatch.setattr(client.httpx, "AsyncClient", via_app)
    return seen


@pytest.fixture
def tutor_down(monkeypatch):
    monkeypatch.setattr(settings, "AI_TUTOR_URL", "http://tutor.internal")

    class Refused:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            raise httpx.ConnectError("refused")

        async def __aexit__(self, *args):
            return False

    def refused_get(*_args, **_kwargs):
        raise requests.ConnectionError("refused")

    monkeypatch.setattr(client.httpx, "AsyncClient", Refused)
    monkeypatch.setattr(client.requests, "get", refused_get)


def _core_client():
    import app as core
    from modules.identity import verify_api_key

    core.app.dependency_overrides[verify_api_key] = lambda: "test_user"
    core._limiter_was_enabled = core.app.state.limiter.enabled
    core.app.state.limiter.enabled = False
    return core


def _release(core):
    from modules.identity import verify_api_key

    core.app.dependency_overrides.pop(verify_api_key, None)
    core.app.state.limiter.enabled = core._limiter_was_enabled


def test_tutor_service_health_is_open(tutor_service):
    assert tutor_service.get("/health").json() == {"status": "ok"}


def test_tutor_service_rejects_calls_without_the_token(tutor_service):
    assert tutor_service.post("/v1/chat", json={"message": "hi"}).status_code == 401
    assert tutor_service.post("/v1/chat", json={"message": "hi"}, headers={"X-Service-Token": "no"}).status_code == 401


def test_core_chat_goes_through_the_tutor_service(remote):
    core = _core_client()
    try:
        response = TestClient(core.app).post("/api/chat", json={
            "message": "What is a stack?", "topic": "Stack", "mode": "teacher",
            "history": [{"role": "user", "content": "hi"}],
        })
    finally:
        _release(core)
    assert response.status_code == 200, response.text
    assert response.json()["answer"] == "A stack is LIFO."
    assert remote and all(remote), "every tutor call needs a timeout"


def test_tutor_outage_gives_clear_errors_and_the_core_keeps_working(tutor_down):
    from services.code_runner import engine  # noqa: F401  (core features still import fine)

    core = _core_client()
    try:
        with TestClient(core.app) as http:  # runs startup: the core must start without the tutor
            chat = http.post("/api/chat", json={"message": "What is a stack?"})
            debate = http.post("/api/debate", json={"teacher_answer": "t", "peer_answer": "p", "query": "q"})
            live = http.get("/health/live")
            health = http.get("/health")
            topics = http.get("/api/topics")
    finally:
        _release(core)
    assert chat.status_code == 503
    assert "temporarily unavailable" in chat.json()["detail"]
    assert debate.status_code == 500
    assert live.status_code == 200
    assert health.status_code == 200
    assert health.json()["checks"]["chromadb"] == "not_configured"
    assert topics.status_code == 200


def test_code_review_falls_back_when_the_tutor_is_down(tutor_down):
    import asyncio

    from modules.practice.code_routes import generate_code_review

    review = asyncio.run(generate_code_review("p1", "print(1)", "python", 2, 3))
    assert review.startswith("Code submitted successfully. Test cases passed: 2/3")


def test_tutor_runs_in_process_when_no_url_is_set(monkeypatch, tutor_service):
    import asyncio

    monkeypatch.setattr(settings, "AI_TUTOR_URL", "")

    def no_network(*_args, **_kwargs):
        raise AssertionError("in-process mode must not call the network")

    monkeypatch.setattr(client.httpx, "AsyncClient", no_network)
    bundle = asyncio.run(client.chat("q", "Stack", "DSA", [{"role": "user", "content": "hi"}], "teacher"))
    assert bundle == BUNDLE
