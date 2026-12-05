"""Server-owned coding execution receipts and atomic replay protection (LEV-004)."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import logging
import os
from pathlib import Path
import sqlite3
from typing import Optional
from uuid import uuid4

from fastapi import HTTPException
from psycopg2 import Error as PostgresError

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.execution_receipts")
SCHEMA = Path(__file__).with_name("migrations") / "014_verified_execution_attempts.sql"
DEVELOPMENT_DB = Path(__file__).with_name("local_identity.db")


def _db_path() -> Path:
    override = os.environ.get("EXECUTION_RECEIPTS_DB_PATH", "").strip()
    if override:
        return Path(override)
    return DEVELOPMENT_DB


def _database_url() -> Optional[str]:
    env_url = os.environ.get("DATABASE_URL")
    if env_url is not None:
        return env_url.strip() or None
    return getattr(settings, "DATABASE_URL", None) or None


@contextmanager
def _transaction():
    db_url = _database_url()
    try:
        if db_url:
            connection = acquire_connection(db_url)
            try:
                with connection, connection.cursor() as cursor:
                    yield cursor.execute, cursor.fetchone, lambda: cursor.rowcount, False
            finally:
                release_connection(connection)
        elif (os.environ.get("ENV") or ("development" if settings.IS_DEV else "production")).strip().lower() == "development":
            db_file = _db_path()
            db_file.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(db_file, timeout=5)) as connection:
                connection.executescript(SCHEMA.read_text(encoding="utf-8-sig"))
                with connection, closing(connection.cursor()) as cursor:
                    cursor.execute("BEGIN IMMEDIATE")
                    yield (
                        lambda sql, args=(): cursor.execute(sql.replace("%s", "?"), args),
                        cursor.fetchone,
                        lambda: cursor.rowcount,
                        True,
                    )
        else:
            raise HTTPException(503, "Execution receipt store is unavailable.")
    except HTTPException:
        raise
    except (OSError, PostgresError, sqlite3.Error, RuntimeError) as error:
        logger.warning("Execution receipt store unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "Execution verification store is temporarily unavailable.") from error


def record_execution_attempt(
    *,
    principal_id: str,
    problem_id: str,
    language: str,
    code: str,
    verification_scope: str,
    verdict: str,
    passed: int,
    total: int,
    runtime_ms: int = 0,
    memory_kb: int = 0,
) -> dict:
    """Persist an authoritative server-side execution attempt bound to an immutable principal."""
    if not principal_id or principal_id == "service":
        raise ValueError("An authenticated user principal is required to issue an execution receipt.")
    attempt_id = str(uuid4())
    executed_at = datetime.now(timezone.utc).isoformat()
    code_sha256 = hashlib.sha256((code or "").encode("utf-8", errors="replace")).hexdigest()

    with _transaction() as (execute, _fetchone, _rowcount, _local):
        execute(
            """
            INSERT INTO verified_execution_attempts (
                attempt_id, principal_id, problem_id, language, code_sha256,
                verification_scope, verdict, passed, total, runtime_ms, memory_kb, executed_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                attempt_id,
                principal_id,
                str(problem_id),
                language,
                code_sha256,
                verification_scope,
                verdict,
                int(passed),
                int(total),
                max(0, int(runtime_ms)),
                max(0, int(memory_kb)),
                executed_at,
            ),
        )

    return {
        "execution_attempt_id": attempt_id,
        "executed_at": executed_at,
        "verification_scope": verification_scope,
        "verdict": verdict,
        "passed": int(passed),
        "total": int(total),
    }


def consume_execution_attempt(
    *,
    attempt_id: str,
    principal_id: str,
    problem_id: str,
    consumed_for: str,
) -> dict:
    """Verify ownership & question match and atomically claim an execution attempt once."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with _transaction() as (execute, fetchone, rowcount, local):
        lock_suffix = "" if local else " FOR UPDATE"
        execute(
            f"""
            SELECT principal_id, problem_id, language, code_sha256, verification_scope,
                   verdict, passed, total, runtime_ms, memory_kb, executed_at, consumed_at
            FROM verified_execution_attempts
            WHERE attempt_id = %s{lock_suffix}
            """,
            (attempt_id,),
        )
        row = fetchone()
        if not row:
            raise HTTPException(400, "Unknown or unverified execution_attempt_id.")

        (
            owner_principal,
            bound_problem_id,
            language,
            code_sha256,
            verification_scope,
            verdict,
            passed,
            total,
            runtime_ms,
            memory_kb,
            executed_at,
            consumed_at,
        ) = row

        if owner_principal != principal_id:
            raise HTTPException(403, "Cannot attribute another authenticated account's execution attempt.")
        if str(bound_problem_id) != str(problem_id):
            raise HTTPException(400, "Execution attempt does not match the submitted question identifier.")
        if consumed_at is not None:
            raise HTTPException(409, "Execution attempt has already been recorded.")

        execute(
            """
            UPDATE verified_execution_attempts
            SET consumed_at = %s, consumed_for = %s
            WHERE attempt_id = %s AND consumed_at IS NULL
            """,
            (now_iso, consumed_for, attempt_id),
        )
        if rowcount() != 1:
            raise HTTPException(409, "Execution attempt has already been recorded.")

    return {
        "execution_attempt_id": attempt_id,
        "principal_id": owner_principal,
        "problem_id": str(bound_problem_id),
        "language": language,
        "code_sha256": code_sha256,
        "verification_scope": verification_scope,
        "verdict": verdict,
        "passed": int(passed),
        "total": int(total),
        "runtime_ms": int(runtime_ms),
        "memory_kb": int(memory_kb),
        "executed_at": executed_at,
    }


def release_consumed_attempt(attempt_id: str) -> None:
    """Release an attempt claim if downstream durable persistence fails with 503 so retries can succeed."""
    if not attempt_id:
        return
    try:
        with _transaction() as (execute, _fetchone, _rowcount, _local):
            execute(
                """
                UPDATE verified_execution_attempts
                SET consumed_at = NULL, consumed_for = NULL
                WHERE attempt_id = %s
                """,
                (attempt_id,),
            )
    except HTTPException:
        pass


def claim_idempotency_key(*, key: str, principal_id: str, endpoint: str) -> bool:
    """Return True if key was claimed cleanly, False if this exact key was already processed."""
    clean_key = (key or "").strip()
    if not clean_key:
        return True
    scoped_key = f"{principal_id}:{endpoint}:{clean_key}"
    now_iso = datetime.now(timezone.utc).isoformat()
    with _transaction() as (execute, _fetchone, rowcount, _local):
        execute(
            """
            INSERT INTO analytics_idempotency (idempotency_key, principal_id, endpoint, created_at)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (idempotency_key) DO NOTHING
            """,
            (scoped_key, principal_id, endpoint, now_iso),
        )
        return rowcount() == 1


def release_idempotency_key(*, key: str, principal_id: str, endpoint: str) -> None:
    clean_key = (key or "").strip()
    if not clean_key:
        return
    scoped_key = f"{principal_id}:{endpoint}:{clean_key}"
    try:
        with _transaction() as (execute, _fetchone, _rowcount, _local):
            execute("DELETE FROM analytics_idempotency WHERE idempotency_key = %s", (scoped_key,))
    except HTTPException:
        pass
