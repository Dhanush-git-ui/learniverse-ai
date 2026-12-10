"""LV2-021: every token must belong to a live server session."""
import pytest

from modules.identity.auth import create_access_token
from test_session_lifecycle import _google_login, session_client  # noqa: F401  (fixture)

ENDPOINT = "/api/code/algorithm?problem_id=p1"


@pytest.fixture()
def strict(monkeypatch):
    """Switch off the test-only exception so the real rule is checked."""
    monkeypatch.delenv("ALLOW_SESSIONLESS_TEST_TOKENS", raising=False)


def test_token_without_a_session_is_refused(session_client, monkeypatch, strict):
    login = _google_login(session_client, monkeypatch)
    forged = create_access_token(
        user_id=login.json()["user"]["id"], role="student", student_record_key="24E51A0501",
    )
    assert session_client.get(ENDPOINT, headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_admin_token_without_a_session_is_refused(session_client, strict):
    forged = create_access_token(user_id="admin@example.org", role="admin")
    assert session_client.get(ENDPOINT, headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_token_with_an_unknown_session_id_is_refused(session_client, monkeypatch, strict):
    login = _google_login(session_client, monkeypatch)
    forged = create_access_token(
        user_id=login.json()["user"]["id"], role="student", student_record_key="24E51A0501",
        session_id="00000000-0000-0000-0000-000000000000",
    )
    assert session_client.get(ENDPOINT, headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_real_login_token_still_works(session_client, monkeypatch, strict):
    token = _google_login(session_client, monkeypatch).json()["token"]
    res = session_client.get(ENDPOINT, headers={"Authorization": f"Bearer {token}"})
    assert res.status_code != 401


def test_the_test_only_exception_is_ignored_outside_development(session_client, monkeypatch):
    monkeypatch.setenv("ALLOW_SESSIONLESS_TEST_TOKENS", "1")
    monkeypatch.setenv("ENV", "production")
    forged = create_access_token(user_id="admin@example.org", role="admin")
    assert session_client.get(ENDPOINT, headers={"Authorization": f"Bearer {forged}"}).status_code == 401
