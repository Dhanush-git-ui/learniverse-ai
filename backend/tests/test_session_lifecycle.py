import sys
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from jose import jwt
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app as app_module
from modules.identity import router as auth_api
from modules.identity import store as identity_store
from modules.identity import sessions as session_store
from modules.identity.auth import TOKEN_AUDIENCE, TOKEN_ISSUER, create_access_token


@pytest.fixture()
def session_client(tmp_path, monkeypatch):
    db_file = tmp_path / "sessions.db"
    roster = tmp_path / "roster.json"
    roster.write_text('[{"roll_number": "24E51A0501", "email": "student1@hitam.org", "name": "Student One", "branch": "CSE"}]', encoding="utf-8")

    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("API_SECRET_KEY", "synthetic-session-lifecycle-key")
    monkeypatch.setenv("STUDENT_ROSTER_PATH", str(roster))
    monkeypatch.setattr(identity_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(session_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(app_module.app.state.limiter, "reset", getattr(app_module.app.state.limiter, "reset", lambda: None))
    app_module.app.state.limiter.reset()
    return TestClient(app_module.app)


def _google_login(client: TestClient, monkeypatch, sub: str = "sub-1"):
    monkeypatch.setattr(
        auth_api,
        "verify_google_id_token",
        lambda _tok: {
            "iss": "https://accounts.google.com",
            "sub": sub,
            "email": "student1@hitam.org",
            "email_verified": True,
            "name": "Student One",
        },
    )
    return client.post("/api/auth/google-login", json={"token": "synthetic-google-id-token"})


def test_google_login_issues_short_lived_jwt_and_httponly_refresh_cookie(session_client, monkeypatch):
    res = _google_login(session_client, monkeypatch)
    assert res.status_code == 200
    body = res.json()
    assert body["expires_in"] == 900
    assert body["csrf_token"]
    assert body["session_id"]

    claims = jwt.decode(
        body["token"],
        "synthetic-session-lifecycle-key",
        algorithms=["HS256"],
        issuer=TOKEN_ISSUER,
        audience=TOKEN_AUDIENCE,
    )
    assert claims["exp"] - claims["iat"] == 900
    assert claims["sid"] == body["session_id"]
    assert claims["typ"] == "access"
    assert claims["student_identity_version"] == 2

    set_cookie_headers = res.headers.get_list("set-cookie")
    refresh_cookie_header = next(h for h in set_cookie_headers if h.startswith("learniverse_refresh="))
    assert "httponly" in refresh_cookie_header.lower()
    assert "path=/api/auth" in refresh_cookie_header.lower()


def test_refresh_requires_csrf_rotates_token_and_blocks_reuse(session_client, monkeypatch):
    login = _google_login(session_client, monkeypatch)
    csrf_1 = login.json()["csrf_token"]
    initial_refresh_cookie = session_client.cookies.get("learniverse_refresh")
    assert initial_refresh_cookie

    # Missing CSRF token is rejected
    no_csrf = session_client.post("/api/auth/refresh")
    assert no_csrf.status_code == 403

    # Disallowed Origin is rejected
    bad_origin = session_client.post(
        "/api/auth/refresh",
        headers={"X-CSRF-Token": csrf_1, "Origin": "https://evil.example.com"},
    )
    assert bad_origin.status_code == 403

    # Valid refresh rotates cookie + mints new access token
    refreshed = session_client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf_1})
    assert refreshed.status_code == 200
    new_token = refreshed.json()["token"]
    csrf_2 = refreshed.json()["csrf_token"]
    rotated_cookie = session_client.cookies.get("learniverse_refresh")
    assert rotated_cookie != initial_refresh_cookie
    assert csrf_2 != csrf_1

    # New access token works on protected endpoint
    ok = session_client.get("/api/code/algorithm?problem_id=p1", headers={"Authorization": f"Bearer {new_token}"})
    assert ok.status_code == 200

    # Replaying the previous refresh cookie triggers family revocation and denies access
    session_client.cookies.set("learniverse_refresh", initial_refresh_cookie)
    replay = session_client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf_2})
    assert replay.status_code == 401
    expired_cookies = replay.headers.get_list("set-cookie")
    assert any("learniverse_refresh=" in cookie and "Max-Age=0" in cookie for cookie in expired_cookies)
    assert any("learniverse_csrf=" in cookie and "Max-Age=0" in cookie for cookie in expired_cookies)
    assert "reuse" in replay.json()["detail"].lower()

    # The active access token from that compromised family is also immediately revoked
    revoked_check = session_client.get("/api/code/algorithm?problem_id=p1", headers={"Authorization": f"Bearer {new_token}"})
    assert revoked_check.status_code == 401


@pytest.mark.parametrize("path", ["/api/code/run", "/api/code/submit"])
def test_expired_student_access_is_not_downgraded_to_anonymous(session_client, monkeypatch, path):
    login = _google_login(session_client, monkeypatch)
    expired = create_access_token(
        user_id=login.json()["user"]["id"],
        role="student",
        student_record_key="24E51A0501",
        expires_minutes=-1,
    )
    with patch("services.code_runner.engine.execute_code_via_piston") as runner:
        response = session_client.post(
            path,
            headers={
                "X-API-Key": "synthetic-session-lifecycle-key",
                "Authorization": f"Bearer {expired}",
            },
            json={"problemId": "2", "language": "python", "code": "print(1)"},
        )
    assert response.status_code == 401
    runner.assert_not_called()


def test_logout_revokes_access_token_and_prevents_refresh_recovery(session_client, monkeypatch):
    login = _google_login(session_client, monkeypatch)
    access_token = login.json()["token"]
    csrf = login.json()["csrf_token"]
    saved_refresh_cookie = session_client.cookies.get("learniverse_refresh")

    logout_res = session_client.post(
        "/api/auth/logout",
        headers={"Authorization": f"Bearer {access_token}", "X-CSRF-Token": csrf},
    )
    assert logout_res.status_code == 200
    assert logout_res.json()["status"] == "logged_out"

    # Replaying old access token fails server-side revocation check
    after_logout = session_client.get(
        "/api/code/algorithm?problem_id=p1",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert after_logout.status_code == 401

    # Replaying old refresh cookie cannot revive a logged-out session
    session_client.cookies.set("learniverse_refresh", saved_refresh_cookie)
    refresh_after = session_client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert refresh_after.status_code == 401


def test_expired_token_and_revoke_all_enforcement(session_client, monkeypatch):
    login = _google_login(session_client, monkeypatch)
    access_token = login.json()["token"]

    expired = create_access_token(
        user_id=login.json()["user"]["id"],
        role="student",
        student_record_key="24E51A0501",
        expires_minutes=-5,
    )
    exp_res = session_client.get(
        "/api/code/algorithm?problem_id=p1",
        headers={"Authorization": f"Bearer {expired}"},
    )
    assert exp_res.status_code == 401

    revoke_all = session_client.post(
        "/api/auth/revoke-all",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert revoke_all.status_code == 200

    denied = session_client.get(
        "/api/code/algorithm?problem_id=p1",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert denied.status_code == 401


def test_production_cookies_use_secure_and_samesite_none_for_cross_origin():
    with patch.dict("os.environ", {"ENV": "production", "AUTH_COOKIE_SAMESITE": "none"}, clear=False):
        secure, samesite = auth_api._cookie_security_flags()
    assert secure is True
    assert samesite == "none"
