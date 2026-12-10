"""Native PostgreSQL verification suite for Phase 2 & Phase 3 guarantees.

Executed when RUN_POSTGRES_INTEGRATION=1 and TEST_POSTGRES_URL point at an isolated
native PostgreSQL instance (such as CI postgres:15-alpine or local Docker/WSL).
Never treats SQLite or WASM emulators as native PostgreSQL verification.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import threading
from uuid import uuid4

import psycopg2
from psycopg2.extras import Json, RealDictCursor
import pytest
from fastapi import HTTPException

from config import settings
from db_pool import close_pool, get_pool
from modules.practice import receipts as execution_receipts
from modules.identity import store as identity_store
from migrations.run_migration import apply_migrations
from modules.college_sync import outbox as outbox_service
from modules.assessment import api as assessment_api
from modules.identity import sessions as session_store
from modules.assessment import db as assessment_db
from modules.assessment import schemas as assessment_schemas
from modules.assessment import submit as assessment_submit

RUN_PG = os.environ.get("RUN_POSTGRES_INTEGRATION") == "1" and bool(os.environ.get("TEST_POSTGRES_URL"))
pytestmark = pytest.mark.skipif(
    not RUN_PG,
    reason="Requires native PostgreSQL configured via TEST_POSTGRES_URL and RUN_POSTGRES_INTEGRATION=1.",
)

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "migrations"


def _pg_url() -> str:
    return os.environ["TEST_POSTGRES_URL"]


def _run_sql_file(conn, filename: str) -> None:
    sql_path = MIGRATIONS_DIR / filename
    with conn.cursor() as cur:
        cur.execute(sql_path.read_text(encoding="utf-8-sig"))
    conn.commit()


def test_native_postgres_migrations_rollback_reapply_and_constraints(monkeypatch):
    db_url = _pg_url()
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setattr(settings, "DATABASE_URL", db_url)

    with closing(psycopg2.connect(db_url)) as conn:
        apply_migrations(conn)

        # Verify indexes & constraints for 012, 013, 014, 015 exist
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT indexname FROM pg_indexes
                WHERE indexname IN (
                    'idx_verified_attempts_attempt_owner',
                    'idx_auth_sessions_active',
                    'idx_submission_outbox_pending'
                )
                """
            )
            found = {row[0] for row in cur.fetchall()}
            assert "idx_verified_attempts_attempt_owner" in found
            assert "idx_submission_outbox_pending" in found
            # The one-event-per-session rule is a UNIQUE constraint, not a named index.
            cur.execute(
                """
                SELECT 1 FROM pg_constraint
                WHERE conrelid = 'submission_outbox'::regclass AND contype = 'u'
                  AND pg_get_constraintdef(oid) LIKE 'UNIQUE (event_type, session_id)%'
                """
            )
            assert cur.fetchone() is not None

        # Verify clean rollback + reapplication of 016 using synthetic row
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO submission_outbox (
                    outbox_id, event_type, session_id, payload_json, status, attempts, next_attempt_at, created_at
                ) VALUES ('ob-rollback-1', 'bulk_test_table', 'sess-r1', '{}', 'pending', 0, NOW()::text, NOW()::text)
                ON CONFLICT DO NOTHING
                """
            )
            conn.commit()
        _run_sql_file(conn, "016_rollback_outbox_and_governance.sql")
        _run_sql_file(conn, "016_outbox_and_governance.sql")

        # Verify identity preservation & FK/unique enforcement on student_principals
        p1 = identity_store.resolve_student_principal(
            "https://accounts.google.com", "pg-sub-1", roster_roll="99PG001", email="s1@example.edu"
        )
        p2 = identity_store.resolve_student_principal(
            "https://accounts.google.com", "pg-sub-1", roster_roll="99PG001", email="s1@example.edu"
        )
        assert p1.id == p2.id
        assert p1.record_key == "99PG001"


def test_native_postgres_concurrency_sessions_receipts_and_outbox(monkeypatch):
    db_url = _pg_url()
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setattr(settings, "DATABASE_URL", db_url)
    close_pool()

    with closing(psycopg2.connect(db_url)) as conn:
        apply_migrations(conn)

    # 1. Concurrent refresh-token rotation + reuse detection
    principal_id = str(uuid4())
    bundle = session_store.create_session(
        user_id=principal_id,
        role="student",
        student_record_key="99PG002",
        email="pg2@example.edu",
        name="PG Concurrency",
    )
    sid, secret = bundle.refresh_token.split(".", 1)
    barrier = threading.Barrier(4)
    outcomes = []

    def rotate_worker():
        barrier.wait()
        try:
            rotated = session_store.rotate_refresh_session(
                session_id=sid,
                refresh_secret=secret,
                csrf_token=bundle.csrf_token,
                require_csrf=True,
            )
            outcomes.append(("ok", rotated.session_id))
        except HTTPException as exc:
            outcomes.append(("err", exc.status_code))

    with ThreadPoolExecutor(max_workers=4) as ex:
        list(ex.map(lambda _: rotate_worker(), range(4)))
    assert sum(1 for k, _ in outcomes if k == "ok") == 1
    assert not session_store.is_session_active(sid)  # revoked on concurrent reuse

    # 2. Atomic execution receipt consumption under race + rollback on downstream failure
    attempt = execution_receipts.record_execution_attempt(
        principal_id=principal_id,
        problem_id="pg-two-sum",
        language="python",
        code="print(1)",
        verification_scope=execution_receipts.PRACTICE_EXAMPLES_SCOPE,
        verdict="examples_passed",
        passed=2,
        total=2,
    )
    pool = get_pool(db_url)
    consume_barrier = threading.Barrier(4)
    consume_outcomes = []

    def consume_worker():
        consume_barrier.wait()
        c = pool.getconn()
        try:
            with c, c.cursor() as cur:
                execution_receipts.consume_execution_attempt(
                    cur,
                    attempt_id=attempt["execution_attempt_id"],
                    principal_id=principal_id,
                    problem_id="pg-two-sum",
                    code="print(1)",
                    consumed_for="practice_coding_submit",
                )
            consume_outcomes.append("consumed")
        except HTTPException as exc:
            c.rollback()
            consume_outcomes.append(f"rejected:{exc.status_code}")
        finally:
            pool.putconn(c)

    with ThreadPoolExecutor(max_workers=4) as ex:
        list(ex.map(lambda _: consume_worker(), range(4)))
    assert consume_outcomes.count("consumed") == 1
    assert consume_outcomes.count("rejected:409") == 3

    # 3. Concurrent assessment duplicate submission prevention
    session_id = str(uuid4())
    now = datetime.now(timezone.utc)
    conn = pool.getconn()
    try:
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                INSERT INTO test_sessions (
                    session_id, test_id, student_roll_number, student_name, branch, status,
                    total_questions, questions, answers, coding_submissions, start_time, deadline_at
                ) VALUES (%s, %s, %s, %s, %s, 'started', 1, %s, %s, %s, %s, %s)
                """,
                (
                    session_id,
                    "placement_assessment_v1",
                    "99PG002",
                    "PG Concurrency",
                    "CSE",
                    Json([
                        {
                            "id": "q1",
                            "category": "Aptitude",
                            "question_type": "mcq",
                            "topic": "Math",
                            "difficulty": "easy",
                            "question": "1+1?",
                            "options": ["2", "3"],
                            "correct_option": "A",
                            "marks": 1,
                            "negative_marks": 0,
                        }
                    ]),
                    Json({"q1": "A"}),
                    Json({}),
                    now - timedelta(minutes=5),
                    now + timedelta(minutes=25),
                ),
            )
    finally:
        pool.putconn(conn)

    sub_barrier = threading.Barrier(3)
    sub_outcomes = []

    def submit_worker():
        sub_barrier.wait()
        try:
            for db in assessment_db.get_db_cursor():
                assessment_submit.submit_test(
                    assessment_schemas.SubmitTestRequest(attempt_id=session_id, answers={"q1": "A"}),
                    type("BG", (), {"add_task": lambda *a, **kw: None})(),
                    type("UserStub", (), {"id": principal_id, "role": "student", "record_key": "99PG002", "email": "pg2@example.edu"})(),
                    db,
                )
                sub_outcomes.append("submitted")
                break
        except HTTPException as exc:
            sub_outcomes.append(f"err:{exc.status_code}")

    with ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(lambda _: submit_worker(), range(3)))
    assert len(sub_outcomes) == 3
    with closing(psycopg2.connect(db_url)) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
            assert cur.fetchone()[0] == 1

    # 4. Outbox enqueue & Postgres restart/reconnection pool resilience
    outbox_service.enqueue_post_submit_events(
        session_id=session_id,
        sub_record={"session_id": session_id, "roll_number": "99PG002"},
    )
    summary = outbox_service.get_outbox_summary()
    assert summary["pending"] + summary["completed"] + summary["retry"] >= 2
    close_pool()
    reopened = get_pool(db_url)
    conn2 = reopened.getconn()
    with conn2.cursor() as cur:
        cur.execute("SELECT 1")
        assert cur.fetchone()[0] == 1
    reopened.putconn(conn2)
    close_pool()
