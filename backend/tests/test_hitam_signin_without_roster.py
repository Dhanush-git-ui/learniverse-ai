"""Every verified @hitam.org Google account can sign in even if the roster file is missing."""
from test_session_lifecycle import session_client  # noqa: F401  (fixture)
from modules.identity import router as auth_api


def _login(client, monkeypatch, email, sub):
    monkeypatch.setattr(
        auth_api,
        "verify_google_id_token",
        lambda _tok: {"iss": "https://accounts.google.com", "sub": sub, "email": email,
                      "email_verified": True, "name": "Synthetic Student"},
    )
    return client.post("/api/auth/google-login", json={"token": "synthetic-google-id-token"})


def test_hitam_account_signs_in_when_the_roster_file_is_missing(session_client, monkeypatch, tmp_path):
    monkeypatch.setenv("STUDENT_ROSTER_PATH", str(tmp_path / "does-not-exist.json"))
    res = _login(session_client, monkeypatch, "99e51a9999@hitam.org", "sub-not-in-roster")
    assert res.status_code == 200, res.text
    assert res.json()["user"]["role"] == "student"


def test_hitam_account_signs_in_when_the_roster_file_is_unreadable(session_client, monkeypatch, tmp_path):
    broken = tmp_path / "broken.json"
    broken.write_text("{not valid json", encoding="utf-8")
    monkeypatch.setenv("STUDENT_ROSTER_PATH", str(broken))
    assert _login(session_client, monkeypatch, "99e51a9998@hitam.org", "sub-broken-roster").status_code == 200


def test_other_domains_are_still_refused_when_the_roster_is_missing(session_client, monkeypatch, tmp_path):
    monkeypatch.setenv("STUDENT_ROSTER_PATH", str(tmp_path / "does-not-exist.json"))
    res = _login(session_client, monkeypatch, "someone@gmail.com", "sub-gmail")
    assert res.status_code == 503


def test_hitam_account_not_in_a_working_roster_still_signs_in(session_client, monkeypatch):
    # The fixture's roster holds one other student only.
    assert _login(session_client, monkeypatch, "99e51a9997@hitam.org", "sub-unlisted").status_code == 200
