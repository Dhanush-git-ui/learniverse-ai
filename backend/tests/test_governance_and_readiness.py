import asyncio
import importlib
import json
import logging
import os
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from modules.admin.backup import export_sqlite_governance_snapshot, restore_and_verify_sqlite_snapshot
from log_redaction import StudentIdentifierRedactionFilter, redact_student_path, redact_text
from modules.college_sync import outbox as outbox_service
from rate_limiter import get_auth_rate_limit_key
import readiness_service
from modules.assessment import results as assessment_results


def test_log_redaction_strips_student_roll_numbers_and_emails():
    raw_path = "/api/portfolio/00Z00Z0000?email=00z00z0000@example.edu"
    redacted_path = redact_student_path(raw_path)
    assert "00Z00Z0000" not in redacted_path
    assert "example.edu" not in redacted_path
    assert "[REDACTED]" in redacted_path

    record = logging.LogRecord(
        name="learniverse.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=10,
        msg="Student %s (%s) opened /api/analytics/admin/student/%s",
        args=("01Z01Z0001", "synthetic.student@example.edu", "01Z01Z0001"),
        exc_info=None,
    )
    log_filter = StudentIdentifierRedactionFilter()
    assert log_filter.filter(record) is True
    formatted = record.getMessage()
    assert "01Z01Z0001" not in formatted
    assert "synthetic.student@example.edu" not in formatted
    assert "[REDACTED_ROLL]" in redact_text("roll=00Z00Z0000")


def test_outbox_retry_reconciliation_and_dead_letter(tmp_path, monkeypatch):
    db_file = tmp_path / "outbox_test.db"
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("OUTBOX_DB_PATH", str(db_file))
    outbox_service._INITIALIZED_SQLITE_PATHS.clear()

    payload = {
        "session_id": "sess-outbox-1",
        "student_name": "Synthetic Candidate",
        "roll_number": "99SYN001",
        "total_marks": 18.0,
        "max_marks": 20.0,
    }
    first_count = outbox_service.enqueue_post_submit_events(
        session_id="sess-outbox-1",
        sub_record=payload,
        coding_analytics_items=[
            {
                "user_id": "99SYN001",
                "problem_id": "q-two-sum",
                "title": "Two Sum",
                "language": "python",
                "code": "print(1)",
                "verdict": "accepted",
                "passed": 2,
                "total": 2,
                "assessment_graded": True,
            }
        ],
    )
    assert first_count == 3
    # Re-enqueueing same session is idempotent via unique (event_type, session_id)
    outbox_service.enqueue_post_submit_events(
        session_id="sess-outbox-1",
        sub_record=payload,
        coding_analytics_items=None,
    )

    attempts_seen: dict[str, int] = {}

    def flaky_dispatch(event_type: str, _payload: dict) -> bool:
        attempts_seen[event_type] = attempts_seen.get(event_type, 0) + 1
        if event_type == "bulk_test_table" and attempts_seen[event_type] == 1:
            raise TimeoutError("transient timeout")
        if event_type == "cdc_sync":
            raise ConnectionError("persistent webhook failure")
        return True

    monkeypatch.setattr(outbox_service, "_dispatch_outbox_item", flaky_dispatch)

    first_run = outbox_service.reconcile_pending_outbox(session_id="sess-outbox-1", limit=10)
    assert first_run["completed"] == 1  # assessment_coding_analytics
    assert first_run["retried"] == 2    # bulk_test_table + cdc_sync

    # Fast-forward next_attempt_at so bounded retries can execute immediately
    for _ in range(outbox_service.MAX_OUTBOX_ATTEMPTS):
        with outbox_service._transaction() as (execute, _f1, _fa, _loc):
            execute("UPDATE submission_outbox SET next_attempt_at = '2000-01-01T00:00:00+00:00' WHERE status = 'retry'")
        outbox_service.reconcile_pending_outbox(session_id="sess-outbox-1", limit=10)

    summary = outbox_service.get_outbox_summary()
    assert summary["completed"] == 2  # assessment_coding_analytics + recovered bulk_test_table
    assert summary["dead_letter"] == 1  # cdc_sync hit MAX_OUTBOX_ATTEMPTS


def test_backup_export_and_restore_parity(tmp_path):
    src_db = tmp_path / "src_governance.db"
    schema_13 = Path(__file__).resolve().parents[1] / "migrations" / "013_session_lifecycle.sql"
    schema_14 = Path(__file__).resolve().parents[1] / "migrations" / "014_verified_execution_attempts.sql"
    schema_15 = Path(__file__).resolve().parents[1] / "migrations" / "016_outbox_and_governance.sql"
    with sqlite3.connect(src_db) as conn:
        conn.executescript(schema_13.read_text(encoding="utf-8-sig"))
        conn.executescript(schema_14.read_text(encoding="utf-8-sig"))
        conn.executescript(schema_15.read_text(encoding="utf-8-sig"))
        conn.execute(
            """
            INSERT INTO submission_outbox (outbox_id, event_type, session_id, payload_json, status, attempts, next_attempt_at, created_at)
            VALUES ('ob-1', 'bulk_test_table', 's-1', '{"ok":true}', 'completed', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
            """
        )
        conn.commit()

    backup_dir = tmp_path / "backups"
    manifest = export_sqlite_governance_snapshot(src_db, backup_dir)
    assert manifest["row_counts"]["submission_outbox"] == 1
    assert len(manifest["sql_sha256"]) == 64

    restored_db = tmp_path / "restored.db"
    verification = restore_and_verify_sqlite_snapshot(backup_dir, restored_db)
    assert verification["verified"] is True
    assert verification["restored_counts"]["submission_outbox"] == 1


def test_readiness_endpoints_isolate_optional_features_from_critical_status(monkeypatch):
    import app as backend_app

    import db_pool

    monkeypatch.setattr(db_pool, "DB_URL", "postgresql://user:your_password@your-db-host:5432/prod")
    monkeypatch.setattr(
        readiness_service,
        "probe_database",
        lambda _url: {"status": "ok", "available": True, "message": "Database ready."},
    )
    monkeypatch.setattr(
        readiness_service,
        "probe_assessments",
        lambda _url: {"status": "ok", "available": True, "message": "Assessments ready."},
    )
    monkeypatch.setattr(
        readiness_service,
        "probe_code_execution",
        lambda: {"status": "unavailable", "available": False, "message": "Code execution is temporarily unavailable."},
    )
    monkeypatch.setattr(
        readiness_service,
        "probe_ai_tutor",
        lambda: {"status": "unconfigured", "available": False, "message": "AI tutor responses are temporarily unavailable."},
    )

    client = TestClient(backend_app.app)
    live = client.get("/health/live")
    assert live.status_code == 200
    assert live.json() == {"status": "ok"}

    # Optional features unavailable MUST NOT make /readiness return 503
    ready = client.get("/readiness")
    assert ready.status_code == 200
    assert ready.json()["status"] == "ready"

    features = client.get("/api/readiness/features")
    assert features.status_code == 200
    body = features.json()
    assert body["critical_ready"] is True
    assert body["features"]["code_execution"]["available"] is False
    assert body["features"]["ai_tutor"]["available"] is False
    assert "your_password" not in json.dumps(body)
    assert "your-db-host" not in json.dumps(body)

    # Critical DB outage MUST make /readiness return 503 without leaking connection string
    monkeypatch.setattr(
        readiness_service,
        "probe_database",
        lambda _url: {"status": "unavailable", "available": False, "message": "Database is unavailable."},
    )
    down = client.get("/readiness")
    assert down.status_code == 503
    assert "your_password" not in down.text


def test_decoupled_file_backup_and_nat_rate_limit_key(monkeypatch):
    from config import settings
    from modules.assessment import api as assessment_api
    from starlette.requests import Request

    monkeypatch.setattr(settings, "ENABLE_REQUEST_FILE_BACKUPS", False)
    called = {"open": False}
    monkeypatch.setattr("builtins.open", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("disk write skipped")))
    assessment_results._save_submission_file_backup({"roll_number": "99SYN001"})
    assert called["open"] is False

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/auth/refresh",
        "headers": [(b"x-forwarded-for", b"203.0.113.9, 10.0.0.1"), (b"cookie", b"learniverse_refresh=sid-abc.sec")],
        "client": ("198.51.100.4", 44321),
    }
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "false")
    assert get_auth_rate_limit_key(Request(scope)) == "session:sid-abc:198.51.100.4"
    monkeypatch.setenv("TRUST_PROXY_HEADERS", "true")
    assert get_auth_rate_limit_key(Request(scope)) == "session:sid-abc:203.0.113.9"


def test_ai_tutor_semaphore_returns_retryable_429_when_busy(monkeypatch):
    import app as backend_app
    from modules.identity.auth import verify_api_key
    from modules.practice import tutor_routes

    busy_sem = asyncio.Semaphore(1)

    async def exercise():
        await busy_sem.acquire()

    asyncio.run(exercise())
    monkeypatch.setattr(tutor_routes, "_ai_tutor_semaphore", busy_sem)
    backend_app.app.dependency_overrides[verify_api_key] = lambda: "user-1"
    try:
        client = TestClient(backend_app.app)
        resp = client.post(
            "/api/debate",
            json={
                "teacher_answer": "t",
                "peer_answer": "p",
                "query": "q",
                "topic": "Array",
            },
        )
        assert resp.status_code == 429
        assert resp.headers.get("retry-after") == "2"
    finally:
        backend_app.app.dependency_overrides.pop(verify_api_key, None)
        tutor_routes._ai_tutor_semaphore = None
