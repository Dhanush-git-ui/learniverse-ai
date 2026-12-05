import json
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from jose import jwt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import auth_api
import identity_store
from app import app
from auth import TOKEN_AUDIENCE, TOKEN_ISSUER, _decode_access_token
from auth_fixtures import synthetic_principal

KEY = "synthetic-test-signing-key"


@pytest.fixture
def api(monkeypatch, tmp_path):
    monkeypatch.setenv("API_SECRET_KEY", KEY)
    monkeypatch.setenv("STUDENT_ROSTER_PATH", str(tmp_path / "roster.json"))
    monkeypatch.setattr(identity_store, "DEVELOPMENT_DB", tmp_path / "identity.db")
    monkeypatch.setattr(identity_store.settings, "DATABASE_URL", None)
    monkeypatch.setattr(identity_store.settings, "IS_DEV", True)
    if getattr(app.state, "limiter", None) is not None:
        app.state.limiter.reset()
    return TestClient(app)


def google_login(api, monkeypatch, subject, email, issuer="https://accounts.google.com"):
    monkeypatch.setattr(auth_api, "verify_google_id_token", lambda _: {
        "iss": issuer, "sub": subject, "email": email, "email_verified": True,
    })
    return api.post("/api/auth/google-login", json={"credential": "synthetic"})


def auth_header(response):
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_distinct_verified_accounts_have_stable_separate_principals(api, monkeypatch):
    email_a = "synthetic.candidate.alpha@hitam.org"
    email_b = "syntheticcandidate.beta@hitam.org"
    first = google_login(api, monkeypatch, "synthetic-a", email_a)
    second = google_login(api, monkeypatch, "synthetic-b", email_b)
    returned = google_login(api, monkeypatch, "synthetic-a", email_a, issuer="accounts.google.com")
    a, b, again = [_decode_access_token(auth_header(response)["Authorization"].split()[1]) for response in (first, second, returned)]
    assert str(UUID(a["sub"])) == a["sub"]
    assert a["sub"] == again["sub"] != b["sub"]
    assert a["student_record_key"] == again["student_record_key"] != b["student_record_key"]
    assert a["student_record_key"].startswith("LU")
    assert a["student_record_key"] != a["sub"]
    with closing(sqlite3.connect(identity_store.DEVELOPMENT_DB)) as db:
        assert db.execute("SELECT COUNT(*) FROM student_principals").fetchone()[0] == 2


def test_roster_binding_requires_exact_unique_reviewed_subject(api, monkeypatch, tmp_path):
    roster = tmp_path / "roster.json"
    email = "rostered@example.invalid"
    record = {"email": email, "roll_number": "TEST0001", "name": "Synthetic Candidate"}
    roster.write_text(json.dumps([record]), encoding="utf-8")
    assert google_login(api, monkeypatch, "reviewed-a", email).status_code == 409
    record["google_subject"] = "reviewed-a"
    duplicate = {**record, "email": "other@example.invalid", "google_subject": "reviewed-b"}
    roster.write_text(json.dumps([record, duplicate]), encoding="utf-8")
    assert google_login(api, monkeypatch, "reviewed-a", email).status_code == 409
    roster.write_text(json.dumps([record]), encoding="utf-8")
    assert google_login(api, monkeypatch, "reviewed-b", email).status_code == 409
    response = google_login(api, monkeypatch, "reviewed-a", email)
    headers = auth_header(response)
    assert response.json()["user"]["id"] != "TEST0001"
    assert response.json()["student"]["roll_number"] == "TEST0001"
    assert api.get("/api/assessment/student-lookup", params={"roll_number": "TEST0001"}, headers=headers).json()["found"]
    assert api.get("/api/assessment/student-lookup", params={"roll_number": "TEST0002"}, headers=headers).status_code == 403
    reassigned = {**record, "google_subject": "reviewed-b"}
    roster.write_text(json.dumps([reassigned]), encoding="utf-8")
    assert google_login(api, monkeypatch, "reviewed-b", email).status_code == 409


def test_legacy_sessions_require_a_new_sign_in(api):
    now = datetime.now(timezone.utc)
    old_token = jwt.encode({"iss": TOKEN_ISSUER, "aud": TOKEN_AUDIENCE, "sub": "TEST0001", "role": "student",
                            "exp": now + timedelta(minutes=5), "iat": now, "jti": "synthetic-legacy"}, KEY, algorithm="HS256")
    headers = {"Authorization": f"Bearer {old_token}"}
    assert api.get("/api/analytics/dashboard", headers=headers).status_code == 401
    assert api.get("/api/assessment/student-lookup?roll_number=TEST0001", headers=headers).status_code == 401


def test_algorithm_notes_persist_by_principal_and_require_owner(api, monkeypatch):
    first = google_login(api, monkeypatch, "note-a", "notesa@hitam.org")
    other = google_login(api, monkeypatch, "note-b", "notesb@hitam.org")
    owner, second = auth_header(first), auth_header(other)
    path = "/api/code/algorithm"
    body = {"problem_id": "prob:synthetic", "context_type": "practice", "context_id": "ctx-1", "algorithm": "Walk the array."}
    params = {key: body[key] for key in ("problem_id", "context_type", "context_id")}
    owner_hint = {"student_id": first.json()["student"]["roll_number"]}
    assert api.post(path, json={**body, **owner_hint}, headers=owner).status_code == 200
    assert api.get(path, params={**params, **owner_hint}, headers=owner).json()["algorithm"] == body["algorithm"]
    assert api.get(path, params={**params, **owner_hint}, headers=second).status_code == 403
    assert api.post(path, json={**body, **owner_hint}, headers=second).status_code == 403
    assert api.get(path, params=params, headers=second).json()["exists"] is False
    assert api.post(path, json={**body, "algorithm": "Sort a copy."}, headers=second).status_code == 200
    assert TestClient(app).get(path, params=params, headers=owner).json()["algorithm"] == body["algorithm"]
    assert api.get(path, params={**params, "context_id": "ctx-2"}, headers=owner).json()["exists"] is False
    assert api.get(path, params=params, headers={"X-API-Key": KEY}).status_code == 401
    with closing(sqlite3.connect(identity_store.DEVELOPMENT_DB)) as db:
        owners = {row[0] for row in db.execute("SELECT owner_principal FROM algorithm_notes")}
    assert owners == {first.json()["user"]["id"], other.json()["user"]["id"]}
    assert synthetic_principal("unused") not in owners


def test_detect_ambiguous_identity_mappings_reports_collisions_read_only(monkeypatch):
    monkeypatch.setattr(identity_store.settings, "DATABASE_URL", None)
    roster = [
        {"email": "dup@example.invalid", "roll_number": "TEST0001", "google_subject": "sub-1"},
        {"email": "dup@example.invalid", "roll_number": "TEST0002", "google_subject": "sub-2"},
        {"email": "third@example.invalid", "roll_number": "TEST0001", "google_subject": "sub-1"},
        {"email": "unlinked@example.invalid", "roll_number": "TEST0003"},
    ]
    report = identity_store.detect_ambiguous_identity_mappings(roster)
    assert report["duplicate_roster_emails"] == ["dup@example.invalid"]
    assert report["duplicate_roster_rolls"] == ["TEST0001"]
    assert report["duplicate_roster_subjects"] == ["sub-1"]
    assert report["missing_roster_subjects"] == ["TEST0003"]
    assert report["ambiguous_db_users"] == 0
