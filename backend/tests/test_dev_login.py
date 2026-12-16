"""The development test sign-in (modules/identity/dev_login.py) can never work in production."""
import pytest
from fastapi.testclient import TestClient

from modules.identity.dev_login import dev_test_login_enabled


@pytest.fixture
def client():
    import app as backend_app

    return TestClient(backend_app.app)


def _login(client, roll="E2ETEST01"):
    return client.post("/api/auth/dev-login", json={"roll_number": roll, "name": "E2E Student"})


@pytest.mark.parametrize("env", ["production", "staging", "PRODUCTION", ""])
def test_disabled_outside_development_even_with_the_flag(client, monkeypatch, env):
    monkeypatch.setenv("ENABLE_DEV_TEST_LOGIN", "1")
    monkeypatch.setenv("DATABASE_URL", "")
    if env:
        monkeypatch.setenv("ENV", env)
    else:
        monkeypatch.delenv("ENV", raising=False)
    assert dev_test_login_enabled() is False
    assert _login(client).status_code == 404


def test_disabled_in_development_without_the_flag(client, monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.delenv("ENABLE_DEV_TEST_LOGIN", raising=False)
    assert _login(client).status_code == 404


def test_disabled_when_a_database_is_configured(client, monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_TEST_LOGIN", "1")
    monkeypatch.setenv("DATABASE_URL", "postgresql://synthetic.invalid/db")
    assert dev_test_login_enabled() is False
    assert _login(client).status_code == 404


def test_issues_a_student_session_for_a_synthetic_roll(client, monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_TEST_LOGIN", "1")
    monkeypatch.setenv("DATABASE_URL", "")
    response = _login(client, "e2etest02")
    assert response.status_code == 200
    body = response.json()
    assert body["student"]["roll_number"] == "E2ETEST02"
    assert body["user"]["role"] == "student"
    assert body["student"]["is_admin"] is False
    from modules.identity import decode_access_token

    claims = decode_access_token(body["token"])
    assert claims["role"] == "student"
    assert claims.get("roll_number") == "E2ETEST02"


@pytest.mark.parametrize("roll", ["21E51A0501", "ADMIN", "E2E", "E2E-12345", "E2E1234567890"])
def test_only_synthetic_roll_numbers_are_accepted(client, monkeypatch, roll):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_TEST_LOGIN", "1")
    monkeypatch.setenv("DATABASE_URL", "")
    assert _login(client, roll).status_code == 422
