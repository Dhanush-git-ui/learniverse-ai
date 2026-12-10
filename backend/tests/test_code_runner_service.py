"""Phase 4: the code runner as a separate service, and the core's client for it."""
import pytest
import requests
from fastapi.testclient import TestClient

from config import settings
from services.code_runner import client, engine
from services.code_runner.app import app as runner_app

TOKEN = "runner-test-token-0123456789"
OK_RUN = {"run": {"stdout": "2", "stderr": "", "code": 0, "verdict": "Accepted"}}


@pytest.fixture
def runner(monkeypatch):
    monkeypatch.setenv("CODE_RUNNER_SERVICE_TOKEN", TOKEN)
    monkeypatch.setattr(engine, "execute_code_via_piston", lambda language, code, stdin="": OK_RUN)
    client._ready_cache.clear()
    yield TestClient(runner_app)
    client._ready_cache.clear()


@pytest.fixture
def remote(monkeypatch, runner):
    """Point the core's client at the service, delivering HTTP calls to the in-process app."""
    calls = []
    monkeypatch.setattr(settings, "CODE_RUNNER_URL", "http://runner.internal")
    monkeypatch.setattr(settings, "CODE_RUNNER_SERVICE_TOKEN", TOKEN)

    def post(url, json=None, headers=None, timeout=None):
        calls.append(("POST", url, timeout))
        return runner.post(url.replace("http://runner.internal", ""), json=json, headers=headers)

    def get(url, params=None, headers=None, timeout=None):
        calls.append(("GET", url, timeout))
        return runner.get(url.replace("http://runner.internal", ""), params=params, headers=headers)

    monkeypatch.setattr(client.requests, "post", post)
    monkeypatch.setattr(client.requests, "get", get)
    return calls


def test_service_health_is_open(runner):
    assert runner.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("headers", [{}, {"X-Service-Token": "wrong"}])
def test_service_rejects_calls_without_the_service_token(runner, headers):
    response = runner.post("/v1/execute", json={"language": "python", "code": "print(2)"}, headers=headers)
    assert response.status_code == 401


def test_service_without_a_configured_token_accepts_nothing(runner, monkeypatch):
    monkeypatch.delenv("CODE_RUNNER_SERVICE_TOKEN")
    response = runner.post("/v1/execute", json={"language": "python", "code": "print(2)"},
                           headers={"X-Service-Token": ""})
    assert response.status_code == 401


def test_service_runs_code_with_the_token(runner):
    response = runner.post("/v1/execute", json={"language": "python", "code": "print(2)"},
                           headers={"X-Service-Token": TOKEN})
    assert response.status_code == 200
    assert response.json() == {"result": OK_RUN}


def test_client_runs_in_process_when_no_url_is_set(monkeypatch, runner):
    monkeypatch.setattr(settings, "CODE_RUNNER_URL", "")

    def no_network(*_args, **_kwargs):
        raise AssertionError("in-process mode must not call the network")

    monkeypatch.setattr(client.requests, "post", no_network)
    assert client.execute("python", "print(2)") == OK_RUN
    assert client.execute_cases("python", "print(2)", ["1", "2"]) == [OK_RUN, OK_RUN]


def test_client_calls_the_service_over_http_when_url_is_set(remote):
    assert client.execute("python", "print(2)") == OK_RUN
    assert client.execute_cases("python", "print(2)", ["1", "2", "3"]) == [OK_RUN] * 3
    assert [call[0] for call in remote] == ["POST", "POST"]
    assert all(call[2] for call in remote), "every service call needs a timeout"


def test_client_reports_unavailable_when_the_service_is_down(monkeypatch):
    monkeypatch.setattr(settings, "CODE_RUNNER_URL", "http://runner.internal")
    client._ready_cache.clear()

    def down(*_args, **_kwargs):
        raise requests.ConnectionError("refused")

    monkeypatch.setattr(client.requests, "post", down)
    monkeypatch.setattr(client.requests, "get", down)
    assert client.execute("python", "print(2)") is None
    assert client.execute_cases("python", "print(2)", ["1", "2"]) == [None, None]
    assert client.execute_judge0("python", "print(2)", assessment=True) is None
    allowed, reason = client.execution_allowed()
    assert allowed is False and "unavailable" in reason.lower()
    client._ready_cache.clear()


def test_core_practice_run_goes_through_the_service(remote, monkeypatch):
    import app as core
    from modules.identity import verify_api_key
    from modules.practice import code_routes

    monkeypatch.setattr(engine, "execute_code_via_judge0", lambda *a, **k: None)
    monkeypatch.setattr("services.code_runner.policy.is_code_execution_allowed", lambda **_: (True, ""))
    monkeypatch.setattr(code_routes, "get_test_cases_for_problem",
                        lambda _pid: ([{"stdin": "1", "expected": "2"}], {}, {}))
    core.app.dependency_overrides[verify_api_key] = lambda: "test_user"
    previous = core.app.state.limiter.enabled
    core.app.state.limiter.enabled = False
    try:
        response = TestClient(core.app).post(
            "/api/code/run", json={"code": "print(int(input()) * 2)", "language": "python", "problemId": "io_double"})
    finally:
        core.app.state.limiter.enabled = previous
        core.app.dependency_overrides.pop(verify_api_key, None)
    assert response.status_code == 200, response.text
    assert response.json()["passed"] is True
    assert ("GET", "http://runner.internal/v1/ready", 5) in remote
    assert any(call[0] == "POST" and call[1].endswith("/v1/execute-cases") for call in remote)
