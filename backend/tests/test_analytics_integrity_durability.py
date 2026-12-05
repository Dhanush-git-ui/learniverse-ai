import sys
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import analytics_api
import analytics_service
import app as app_module
import execution_receipts
import identity_store
import session_store
from auth import create_access_token


@pytest.fixture()
def receipt_env(tmp_path, monkeypatch):
    db_file = tmp_path / "analytics_integrity.db"
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("API_SECRET_KEY", "synthetic-analytics-key")
    monkeypatch.setattr(identity_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(session_store, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(execution_receipts, "DEVELOPMENT_DB", db_file)
    monkeypatch.setattr(analytics_api, "_ensure_user", Mock())
    app_module.app.state.limiter.reset()
    return TestClient(app_module.app)


def _student_headers(principal: str, roll: str) -> dict[str, str]:
    tok = create_access_token(
        user_id=principal,
        email=f"{roll.lower()}@hitam.org",
        role="student",
        student_record_key=roll,
    )
    return {"Authorization": f"Bearer {tok}"}


def test_forged_coding_verdicts_without_server_receipt_are_rejected(receipt_env):
    headers = _student_headers("00000000-0000-4000-8000-000000000101", "24E51A0510")

    forged_submit = receipt_env.post(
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

    forged_top100 = receipt_env.post(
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


def test_cross_account_question_mismatch_and_replay_attribution_denied(receipt_env, monkeypatch):
    principal_a = "00000000-0000-4000-8000-000000000201"
    principal_b = "00000000-0000-4000-8000-000000000202"
    headers_a = _student_headers(principal_a, "24E51A0511")
    headers_b = _student_headers(principal_b, "24E51A0512")

    runs = [
        {"run": {"stdout": "Even", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 10.0, "memory_kb": 1024}},
        {"run": {"stdout": "Odd", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 12.0, "memory_kb": 1024}},
    ]
    with patch("app.execute_code_via_piston", side_effect=runs), \
         patch("app.generate_code_review", return_value="good"):
        submit_res = receipt_env.post(
            "/api/code/submit",
            headers=headers_a,
            json={"problemId": "2", "language": "python", "code": "n = int(input()); print('Even' if n % 2 == 0 else 'Odd')"},
        )
    assert submit_res.status_code == 200
    body = submit_res.json()
    attempt_id = body["execution_attempt_id"]
    assert body["verification_scope"] == "verified_submit"
    assert body["verdict"] == "Accepted"
    assert body["executed_at"]

    # Account B cannot attribute Account A's receipt
    cross_account = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers_b,
        json={"problem_id": "2", "language": "python", "code": "x", "execution_attempt_id": attempt_id},
    )
    assert cross_account.status_code == 403

    # Account A cannot attribute receipt to a different question ID
    wrong_q = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={"problem_id": "99", "language": "python", "code": "x", "execution_attempt_id": attempt_id},
    )
    assert wrong_q.status_code == 400

    # Even if client sends forged fields, server overwrites with server-owned receipt verdict
    recorded = []
    monkeypatch.setattr(
        analytics_service,
        "log_coding_submission",
        lambda *args, **kwargs: recorded.append((args, kwargs)) or True,
    )
    valid_save = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={
            "problem_id": "2",
            "language": "java",
            "code": "n = int(input()); print('Even' if n % 2 == 0 else 'Odd')",
            "verdict": "Wrong Answer",
            "passed": 0,
            "total": 99,
            "execution_attempt_id": attempt_id,
        },
    )
    assert valid_save.status_code == 201
    assert valid_save.json()["verdict"] == "Accepted"
    assert valid_save.json()["passed"] == 2
    assert recorded[0][0][7] == "Accepted"
    assert recorded[0][0][4] == "python"

    # Replaying the consumed execution attempt is rejected cleanly
    replay = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers_a,
        json={"problem_id": "2", "language": "python", "code": "x", "execution_attempt_id": attempt_id},
    )
    assert replay.status_code == 409
    assert len(recorded) == 1


def test_self_reported_practice_activity_never_counts_as_verified_completion(receipt_env, monkeypatch):
    headers = _student_headers("00000000-0000-4000-8000-000000000301", "24E51A0513")
    calls = []
    monkeypatch.setattr(analytics_service, "upsert_top100_progress", lambda *args, **kwargs: calls.append(args) or True)

    res = receipt_env.post(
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
    assert calls[0][4] == "attempted"
    assert calls[0][5] == "self_reported"


def test_analytics_db_failures_return_503_and_allow_idempotent_retry(receipt_env, monkeypatch):
    principal = "00000000-0000-4000-8000-000000000401"
    headers = _student_headers(principal, "24E51A0514")

    # Dashboard & Top 100 reads fail with 503 (never 200 empty) when DB unavailable
    monkeypatch.setattr(analytics_service, "_conn", lambda: None)
    assert receipt_env.get("/api/analytics/dashboard", headers=headers).status_code == 503
    assert receipt_env.get("/api/analytics/top100-progress", headers=headers).status_code == 503

    # Transient DB failure during code-submit returns 503 and releases attempt claim for retry
    receipt = execution_receipts.record_execution_attempt(
        principal_id=principal,
        problem_id="2",
        language="python",
        code="print(1)",
        verification_scope="verified_submit",
        verdict="Accepted",
        passed=2,
        total=2,
    )
    monkeypatch.setattr(analytics_service, "log_coding_submission", lambda *args, **kwargs: False)
    fail_submit = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers,
        json={"problem_id": "2", "language": "python", "code": "print(1)", "execution_attempt_id": receipt["execution_attempt_id"]},
    )
    assert fail_submit.status_code == 503

    # Recovery retry succeeds cleanly once DB recovers
    monkeypatch.setattr(analytics_service, "log_coding_submission", lambda *args, **kwargs: True)
    ok_submit = receipt_env.post(
        "/api/analytics/code-submit",
        headers=headers,
        json={"problem_id": "2", "language": "python", "code": "print(1)", "execution_attempt_id": receipt["execution_attempt_id"]},
    )
    assert ok_submit.status_code == 201

    # MCQ attempt transient 503 + idempotent retry prevents duplicate rows
    mcq_payload = {
        "topic_slug": "arrays",
        "question_id": "q1",
        "selected_idx": 1,
        "correct_idx": 1,
        "is_correct": True,
        "idempotency_key": "mcq-retry-key-1",
    }
    monkeypatch.setattr(analytics_service, "log_mcq_attempt", lambda *args, **kwargs: False)
    assert receipt_env.post("/api/analytics/mcq-attempt", headers=headers, json=mcq_payload).status_code == 503

    mcq_writes = []
    monkeypatch.setattr(analytics_service, "log_mcq_attempt", lambda *args, **kwargs: mcq_writes.append(args) or True)
    assert receipt_env.post("/api/analytics/mcq-attempt", headers=headers, json=mcq_payload).status_code == 201
    dedup = receipt_env.post("/api/analytics/mcq-attempt", headers=headers, json=mcq_payload)
    assert dedup.status_code == 201
    assert dedup.json()["deduplicated"] is True
    assert len(mcq_writes) == 1
