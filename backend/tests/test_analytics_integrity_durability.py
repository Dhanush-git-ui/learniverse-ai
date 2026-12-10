import re
import sqlite3
import sys
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.analytics import service as analytics_service
import app as app_module
from modules.practice import receipts as execution_receipts
from modules.identity import store as identity_store
from modules.identity import sessions as session_store
from modules.identity.auth import create_access_token


class AnalyticsCursor:
    def __init__(self, cursor):
        self.cursor = cursor

    def execute(self, sql, parameters=()):
        sql = sql.replace("%s", "?").replace("NOW()", "CURRENT_TIMESTAMP").replace(" FOR UPDATE", "")
        self.cursor.execute(sql, parameters)

    def __getattr__(self, key):
        return getattr(self.cursor, key)


class AnalyticsConnection(sqlite3.Connection):
    @contextmanager
    def cursor(self):
        cursor = super().cursor()
        cursor.execute("BEGIN IMMEDIATE")
        try:
            yield AnalyticsCursor(cursor)
        finally:
            cursor.close()


def _analytics_connection(db_file):
    conn = sqlite3.connect(db_file, factory=AnalyticsConnection)
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@pytest.fixture()
def receipt_env(tmp_path, monkeypatch):
    db_file = tmp_path / "analytics_integrity.db"
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("API_SECRET_KEY", "synthetic-analytics-key")
    monkeypatch.setattr(identity_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(session_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(execution_receipts, "DEVELOPMENT_DB", db_file)
    with sqlite3.connect(db_file) as conn:
        conn.executescript(execution_receipts.SCHEMA.read_text(encoding="utf-8"))
        schema = execution_receipts.SCHEMA.with_name("003_analytics_tables.sql").read_text(encoding="utf-8")
        for table in ("users", "coding_submissions", "top100_progress", "mcq_attempts"):
            create = re.search(rf"CREATE TABLE IF NOT EXISTS {table} \(.*?^\);", schema, re.M | re.S)[0]
            conn.execute(create.replace("NOW()", "CURRENT_TIMESTAMP").replace("BIGSERIAL", "INTEGER"))
        for column in ("selected_answer", "correct_answer", "question_text", "explanation"):
            conn.execute(f"ALTER TABLE mcq_attempts ADD COLUMN {column} TEXT")
        conn.executescript(
            """
            ALTER TABLE coding_submissions ADD COLUMN execution_attempt_id TEXT REFERENCES verified_execution_attempts (attempt_id);
            CREATE UNIQUE INDEX coding_attempt_reference ON coding_submissions (execution_attempt_id);
            ALTER TABLE coding_submissions ADD COLUMN assessment_graded BOOLEAN NOT NULL DEFAULT FALSE;
            """
        )
    monkeypatch.setattr(analytics_service, "_conn", lambda: _analytics_connection(db_file))
    monkeypatch.setattr(analytics_service, "_release", lambda conn: conn.close())
    app_module.app.state.limiter.reset()
    client = TestClient(app_module.app)
    return client, db_file


def _db_rows(db_file, sql):
    with sqlite3.connect(db_file) as conn:
        return conn.execute(sql).fetchall()


def _student_headers(principal: str, roll: str) -> dict[str, str]:
    tok = create_access_token(
        user_id=principal,
        email=f"{roll.lower()}@hitam.org",
        role="student",
        student_record_key=roll,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_forged_coding_verdicts_without_server_receipt_are_rejected(receipt_env):
    client, _ = receipt_env
    headers = _student_headers("00000000-0000-4000-8000-000000000101", "24E51A0510")

    forged_submit = client.post(
        "/api/analytics/code-submit",
        headers=headers,
        json={
            "problem_id": "prob_two_sum",
            "language": "python",
            "code": "print('fake')",
            "action": "submit",
            "verdict": "Accepted",
            "passed": 5,
            "total": 5,
        },
    )
    assert forged_submit.status_code == 400

    forged_top100 = client.post(
        "/api/analytics/top100-progress",
        headers=headers,
        json={
            "problem_id": "2",
            "status": "solved",
            "best_verdict": "examples_passed",
            "passed": 2,
            "total": 2,
        },
    )
    assert forged_top100.status_code == 400


def test_cross_account_question_mismatch_and_replay_attribution_denied(receipt_env):
    client, db_file = receipt_env
    code = "n = int(input()); print('Even' if n % 2 == 0 else 'Odd')"
    principal_a = "00000000-0000-4000-8000-000000000201"
    principal_b = "00000000-0000-4000-8000-000000000202"
    headers_a = _student_headers(principal_a, "24E51A0511")
    headers_b = _student_headers(principal_b, "24E51A0512")

    runs = [
        {"run": {"stdout": "Even", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 10.0, "memory_kb": 1024}},
        {"run": {"stdout": "Odd", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 12.0, "memory_kb": 1024}},
    ]
    with patch("services.code_runner.engine.execute_code_via_piston", side_effect=runs), \
         patch("modules.practice.code_routes.generate_code_review", return_value="good"):
        submit_res = client.post(
            "/api/code/submit",
            headers=headers_a,
            json={"problemId": "2", "language": "python", "code": code, "algorithm": "Check divisibility by 2."},
        )
    assert submit_res.status_code == 200
    body = submit_res.json()
    attempt_id = body["execution_attempt_id"]
    assert body["verification_scope"] == "practice_examples"
    assert body["verdict"] == "Accepted"
    assert body["executed_at"]

    # Account B cannot attribute Account A's receipt
    cross_account = client.post(
        "/api/analytics/code-submit",
        headers=headers_b,
        json={"problem_id": "2", "language": "python", "code": "x", "execution_attempt_id": attempt_id},
    )
    assert cross_account.status_code == 403

    # Account A cannot attribute receipt to a different question ID
    wrong_q = client.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={"problem_id": "99", "language": "python", "code": "x", "execution_attempt_id": attempt_id},
    )
    assert wrong_q.status_code == 400

    # Even if client sends forged fields, server overwrites with server-owned receipt verdict
    changed_code = client.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={"problem_id": "2", "code": code + "\n", "execution_attempt_id": attempt_id},
    )
    assert changed_code.status_code == 400

    valid_save = client.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={
            "problem_id": "2",
            "language": "java",
            "code": code,
            "verdict": "Wrong Answer",
            "passed": 0,
            "total": 99,
            "execution_attempt_id": attempt_id,
        },
    )
    assert valid_save.status_code == 201
    assert valid_save.json()["verdict"] == "examples_passed"
    assert valid_save.json()["executed_at"] == body["executed_at"]
    assert valid_save.json()["passed"] == 2
    assert _db_rows(db_file, "SELECT language, verdict, execution_attempt_id, assessment_graded FROM coding_submissions") == [
        ("python", "examples_passed", attempt_id, 0),
    ]

    # Replaying the consumed execution attempt is rejected cleanly
    replay = client.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={"problem_id": "2", "language": "python", "code": code, "execution_attempt_id": attempt_id},
    )
    assert replay.status_code == 409
    assert _db_rows(db_file, "SELECT COUNT(*) FROM coding_submissions") == [(1,)]


def test_self_reported_practice_activity_never_counts_as_verified_completion(receipt_env):
    client, db_file = receipt_env
    headers = _student_headers("00000000-0000-4000-8000-000000000301", "24E51A0513")
    res = client.post(
        "/api/analytics/top100-progress",
        headers=headers,
        json={
            "problem_id": "2",
            "status": "attempted",
            "best_verdict": "self_reported",
            "passed": 0,
            "self_reported": True,
        },
    )
    assert res.status_code == 201
    assert res.json()["best_verdict"] == "self_reported"
    assert res.json()["progress_status"] == "attempted"
    assert _db_rows(db_file, "SELECT status, best_verdict FROM top100_progress") == [("attempted", "self_reported")]


def test_analytics_read_outage_returns_503(receipt_env, monkeypatch):
    client, _ = receipt_env
    headers = _student_headers("00000000-0000-4000-8000-000000000401", "24E51A0514")
    monkeypatch.setattr(analytics_service, "_conn", lambda: None)
    for path in ("/api/analytics/dashboard", "/api/analytics/top100-progress"):
        response = client.get(path, headers=headers)
        assert response.status_code == 503
        assert response.headers["Retry-After"] == "2"


@pytest.mark.parametrize("endpoint", ["code-submit", "top100-progress"])
def test_receipt_and_progress_roll_back_together(receipt_env, monkeypatch, endpoint):
    client, db_file = receipt_env
    principal = "00000000-0000-4000-8000-000000000401"
    headers = _student_headers(principal, "24E51A0514")
    receipt = execution_receipts.record_execution_attempt(
        principal_id=principal,
        problem_id="2",
        language="python",
        code="print(1)",
        verification_scope=execution_receipts.PRACTICE_EXAMPLES_SCOPE,
        verdict="examples_passed",
        passed=2,
        total=2,
    )
    payload = {"problem_id": "2", "code": "print(1)", "execution_attempt_id": receipt["execution_attempt_id"]}
    url = f"/api/analytics/{endpoint}"

    with monkeypatch.context() as failed:
        def fail_insert(*args, **kwargs):
            raise RuntimeError("synthetic write failure")

        failed.setattr(analytics_service, "insert_coding_submission", fail_insert)
        response = client.post(url, headers=headers, json=payload)
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "2"
    assert _db_rows(db_file, "SELECT consumed_at FROM verified_execution_attempts") == [(None,)]
    assert _db_rows(db_file, "SELECT COUNT(*) FROM top100_progress") == [(0,)]
    assert _db_rows(db_file, "SELECT COUNT(*) FROM coding_submissions") == [(0,)]

    assert client.post(url, headers=headers, json=payload).status_code == 201
    assert client.post(url, headers=headers, json=payload).status_code == 409
    assert _db_rows(db_file, "SELECT execution_attempt_id FROM coding_submissions") == [(receipt["execution_attempt_id"],)]
    if endpoint == "top100-progress":
        assert _db_rows(db_file, "SELECT status, attempts FROM top100_progress") == [("solved", 1)]


def test_mcq_idempotency_key_rolls_back_with_failed_insert(receipt_env, monkeypatch):
    client, db_file = receipt_env
    headers = _student_headers("00000000-0000-4000-8000-000000000401", "24E51A0514")
    payload = {
        "topic_slug": "arrays", "question_id": "q1", "selected_idx": 1, "correct_idx": 1,
        "is_correct": True, "idempotency_key": "mcq-retry-key-1",
    }
    url = "/api/analytics/mcq-attempt"
    with monkeypatch.context() as failed:
        def fail_insert(*args, **kwargs):
            raise RuntimeError("synthetic write failure")

        failed.setattr(analytics_service, "insert_mcq_attempt", fail_insert)
        assert client.post(url, headers=headers, json=payload).status_code == 503
    assert _db_rows(db_file, "SELECT COUNT(*) FROM analytics_idempotency") == [(0,)]

    assert client.post(url, headers=headers, json=payload).status_code == 201
    duplicate = client.post(url, headers=headers, json=payload)
    assert duplicate.status_code == 201
    assert duplicate.json()["deduplicated"] is True
    assert _db_rows(db_file, "SELECT COUNT(*) FROM mcq_attempts") == [(1,)]
