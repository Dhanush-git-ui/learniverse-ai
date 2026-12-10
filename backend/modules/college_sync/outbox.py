"""Durable post-commit submission outbox and bounded reconciliation worker (LEV-005 & LEV-010)."""

from __future__ import annotations

from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
import sqlite3
import threading
from typing import Optional
from uuid import uuid4

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.outbox")
SCHEMA = Path(__file__).resolve().parents[2] / "migrations" / "016_outbox_and_governance.sql"
SESSIONS_SCHEMA = Path(__file__).resolve().parents[2] / "migrations" / "013_session_lifecycle.sql"
RECEIPTS_SCHEMA = Path(__file__).resolve().parents[2] / "migrations" / "014_verified_execution_attempts.sql"
DEVELOPMENT_DB = Path(__file__).resolve().parents[2] / "local_identity.db"

MAX_OUTBOX_ATTEMPTS = 5
# A claimed item whose worker died (restart, crash) is retried after this lease.
PROCESSING_LEASE_SECONDS = int(os.environ.get("OUTBOX_PROCESSING_LEASE_SECONDS", "600"))
_SCHEMA_LOCK = threading.Lock()
_INITIALIZED_SQLITE_PATHS: set[str] = set()
_RECONCILE_LOCK = threading.Lock()


def _database_url() -> Optional[str]:
    env_url = os.environ.get("DATABASE_URL")
    if env_url is not None:
        return env_url.strip() or None
    return getattr(settings, "DATABASE_URL", None) or None


def _db_path() -> Path:
    override = os.environ.get("OUTBOX_DB_PATH", "").strip()
    if override:
        return Path(override)
    return DEVELOPMENT_DB


def _ensure_sqlite_schema(connection: sqlite3.Connection, db_file: Path) -> None:
    resolved = str(db_file.resolve())
    with _SCHEMA_LOCK:
        if resolved in _INITIALIZED_SQLITE_PATHS:
            return
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.execute("PRAGMA busy_timeout=5000")
        for script_path in (SESSIONS_SCHEMA, RECEIPTS_SCHEMA, SCHEMA):
            if script_path.exists():
                connection.executescript(script_path.read_text(encoding="utf-8-sig"))
        _INITIALIZED_SQLITE_PATHS.add(resolved)


@contextmanager
def _transaction():
    db_url = _database_url()
    if db_url:
        connection = acquire_connection(db_url)
        try:
            with connection, connection.cursor() as cursor:
                yield cursor.execute, cursor.fetchone, cursor.fetchall, False
        finally:
            release_connection(connection)
    elif (os.environ.get("ENV") or ("development" if settings.IS_DEV else "production")).strip().lower() == "development":
        db_file = _db_path()
        db_file.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(db_file, timeout=5)) as connection:
            _ensure_sqlite_schema(connection, db_file)
            with connection, closing(connection.cursor()) as cursor:
                cursor.execute("BEGIN IMMEDIATE")
                yield (
                    lambda sql, args=(): cursor.execute(sql.replace("%s", "?"), args),
                    cursor.fetchone,
                    cursor.fetchall,
                    True,
                )
    else:
        raise RuntimeError("Outbox store is unavailable without DATABASE_URL outside development.")


def enqueue_post_submit_events(
    *,
    session_id: str,
    sub_record: dict,
    coding_analytics_items: Optional[list[dict]] = None,
    db=None,
) -> int:
    """Idempotently enqueue durable post-commit side effects in submission_outbox."""
    now_iso = datetime.now(timezone.utc).isoformat()
    events = [
        ("bulk_test_table", session_id, {"sub_record": sub_record}),
        ("cdc_sync", session_id, {"sub_record": sub_record}),
    ]
    if coding_analytics_items:
        events.append(("assessment_coding_analytics", session_id, {"items": coding_analytics_items}))

    sql = """
        INSERT INTO submission_outbox (
            outbox_id, event_type, session_id, payload_json,
            status, attempts, next_attempt_at, created_at
        ) VALUES (%s, %s, %s, %s, 'pending', 0, %s, %s)
        ON CONFLICT (event_type, session_id) DO NOTHING
    """
    if db is not None:
        for event_type, sid, payload in events:
            db.execute(
                sql,
                (str(uuid4()), event_type, str(sid), json.dumps(payload, default=str), now_iso, now_iso),
            )
        return len(events)

    enqueued = 0
    with _transaction() as (execute, _fetchone, _fetchall, _local):
        for event_type, sid, payload in events:
            execute(
                sql,
                (str(uuid4()), event_type, str(sid), json.dumps(payload, default=str), now_iso, now_iso),
            )
            enqueued += 1
    return enqueued


def _dispatch_outbox_item(event_type: str, payload: dict) -> bool:
    if event_type == "bulk_test_table":
        from modules.college_sync.cdc import save_to_bulk_test_table
        return bool(save_to_bulk_test_table(payload["sub_record"]))
    if event_type == "cdc_sync":
        from modules.college_sync.cdc import dispatch_to_cdc_hitam_sync
        return bool(dispatch_to_cdc_hitam_sync(payload["sub_record"]))
    if event_type == "assessment_coding_analytics":
        from modules.analytics.service import log_coding_submission
        for item in payload.get("items") or []:
            ok = log_coding_submission(
                item["user_id"],
                item["problem_id"],
                item["title"],
                "placement-assessment",
                item["language"],
                item["code"],
                "submit",
                item["verdict"],
                item["passed"],
                item["total"],
            )
            if not ok:
                return False
        return True
    return True


def reconcile_pending_outbox(*, session_id: Optional[str] = None, limit: int = 25) -> dict:
    """Claim pending/due outbox items safely and reconcile with exponential backoff."""
    if not _RECONCILE_LOCK.acquire(blocking=False):
        return {"processed": 0, "completed": 0, "retried": 0, "dead_letter": 0, "skipped_busy": True}

    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    completed = 0
    retried = 0
    dead_letter = 0
    claimed: list[tuple[str, str, str, int]] = []

    try:
        try:
            with _transaction() as (execute, fetchone, fetchall, local):
                if not local:
                    execute("SELECT pg_try_advisory_xact_lock(hashtext('learniverse.outbox.reconcile'))")
                    lock_row = fetchone()
                    if not lock_row or not lock_row[0]:
                        return {"processed": 0, "completed": 0, "retried": 0, "dead_letter": 0, "skipped_busy": True}
                filter_sql = " AND session_id = %s" if session_id else ""
                params: list = [now_iso]
                if session_id:
                    params.append(str(session_id))
                params.append(int(limit))
                lock_clause = "" if local else " FOR UPDATE SKIP LOCKED"
                execute(
                    f"""
                    SELECT outbox_id, event_type, payload_json, attempts
                    FROM submission_outbox
                    WHERE status IN ('pending', 'retry', 'processing') AND next_attempt_at <= %s{filter_sql}
                    ORDER BY created_at ASC
                    LIMIT %s{lock_clause}
                    """,
                    tuple(params),
                )
                claimed = fetchall() or []
                lease_until = (now + timedelta(seconds=PROCESSING_LEASE_SECONDS)).isoformat()
                for outbox_id, _etype, _payload_json, _attempts in claimed:
                    execute(
                        "UPDATE submission_outbox SET status = 'processing', next_attempt_at = %s WHERE outbox_id = %s",
                        (lease_until, outbox_id),
                    )
        except Exception as err:
            logger.warning("[OUTBOX] Could not claim pending items (%s)", type(err).__name__)
            return {"processed": 0, "completed": 0, "retried": 0, "dead_letter": 0, "error": type(err).__name__}

        for outbox_id, event_type, payload_json, attempts in claimed:
            next_attempt_num = int(attempts or 0) + 1
            try:
                payload = json.loads(payload_json)
                ok = _dispatch_outbox_item(event_type, payload)
                if not ok:
                    raise RuntimeError("Downstream handler returned falsy status")
                with _transaction() as (execute, _f1, _fa, _loc):
                    execute(
                        """
                        UPDATE submission_outbox
                        SET status = 'completed', attempts = %s, completed_at = %s, last_error = NULL
                        WHERE outbox_id = %s
                        """,
                        (next_attempt_num, datetime.now(timezone.utc).isoformat(), outbox_id),
                    )
                completed += 1
            except Exception as exc:
                err_name = type(exc).__name__
                if next_attempt_num >= MAX_OUTBOX_ATTEMPTS:
                    new_status = "dead_letter"
                    dead_letter += 1
                    backoff_s = 0
                else:
                    new_status = "retry"
                    retried += 1
                    backoff_s = min(300, 5 * (2 ** (next_attempt_num - 1)))
                next_ts = (datetime.now(timezone.utc) + timedelta(seconds=backoff_s)).isoformat()
                with _transaction() as (execute, _f1, _fa, _loc):
                    execute(
                        """
                        UPDATE submission_outbox
                        SET status = %s, attempts = %s, next_attempt_at = %s, last_error = %s
                        WHERE outbox_id = %s
                        """,
                        (new_status, next_attempt_num, next_ts, err_name, outbox_id),
                    )
                logger.warning("[OUTBOX] %s %s failed (%s, attempt=%d)", event_type, outbox_id, err_name, next_attempt_num)

        return {
            "processed": len(claimed),
            "completed": completed,
            "retried": retried,
            "dead_letter": dead_letter,
        }
    finally:
        _RECONCILE_LOCK.release()


def get_outbox_summary() -> dict[str, int]:
    counts = {"pending": 0, "processing": 0, "retry": 0, "completed": 0, "dead_letter": 0}
    try:
        with _transaction() as (execute, _f1, fetchall, _loc):
            execute("SELECT status, COUNT(*) FROM submission_outbox GROUP BY status")
            for status_val, cnt in fetchall() or []:
                counts[str(status_val)] = int(cnt or 0)
    except Exception:
        pass
    return counts

