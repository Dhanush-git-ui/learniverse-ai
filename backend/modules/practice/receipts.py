"""Server-owned coding execution receipts and atomic replay protection (LEV-004)."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import logging
import os
from pathlib import Path
import sqlite3
import threading
from typing import Optional
from uuid import uuid4

from fastapi import HTTPException
from psycopg2 import Error as PostgresError

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.execution_receipts")
SCHEMA = Path(__file__).resolve().parents[2] / "migrations" / "014_verified_execution_attempts.sql"
PRACTICE_EXAMPLES_SCOPE = "server_graded_practice_examples"
DEVELOPMENT_DB = Path(__file__).resolve().parents[2] / "local_identity.db"
_SCHEMA_INIT_LOCK = threading.Lock()
_INITIALIZED_SQLITE_PATHS: set[Path] = set()


def _ensure_sqlite_ready(connection: sqlite3.Connection, db_file: Path) -> None:
    resolved = db_file.resolve()
    connection.execute("PRAGMA busy_timeout=5000")
    if resolved in _INITIALIZED_SQLITE_PATHS:
        return
    with _SCHEMA_INIT_LOCK:
        if resolved in _INITIALIZED_SQLITE_PATHS:
            return
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.executescript(SCHEMA.read_text(encoding="utf-8-sig"))
        _INITIALIZED_SQLITE_PATHS.add(resolved)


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
                _ensure_sqlite_ready(connection, db_file)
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
    except sqlite3.OperationalError as error:
        if "no such table" in str(error).lower():
            _INITIALIZED_SQLITE_PATHS.discard(_db_path().resolve())
        logger.warning("Execution receipt store unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "Execution verification store is temporarily unavailable.") from error
    except (OSError, PostgresError, sqlite3.Error, RuntimeError) as error:
        logger.warning("Execution receipt store unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "Execution verification store is temporarily unavailable.") from error


def _source_digest(code: str) -> str:
    return hashlib.sha256(code.encode("utf-8")).hexdigest()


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
    code_sha256 = _source_digest(code)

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
    cursor,
    *,
    attempt_id: str,
    principal_id: str,
    problem_id: str,
    code: Optional[str],
    consumed_for: str,
) -> dict:
    """Validate and claim the receipt in the transaction that saves the analytics event."""
    now_iso = datetime.now(timezone.utc).isoformat()
    cursor.execute(
        """
        SELECT principal_id, problem_id, language, code_sha256, verification_scope,
               verdict, passed, total, runtime_ms, memory_kb, executed_at, consumed_at, consumed_for
        FROM verified_execution_attempts
        WHERE attempt_id = %s FOR UPDATE
        """,
        (attempt_id,),
    )
    row = cursor.fetchone()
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
        recorded_for,
    ) = row

    if owner_principal != principal_id:
        raise HTTPException(403, "Cannot attribute another authenticated account's execution attempt.")
    if str(bound_problem_id) != str(problem_id):
        raise HTTPException(400, "Execution attempt does not match the submitted question identifier.")
    try:
        submitted_digest = _source_digest(code) if code is not None else None
    except UnicodeEncodeError as error:
        raise HTTPException(400, "Submitted source must be valid UTF-8.") from error
    if submitted_digest != code_sha256:
        raise HTTPException(400, "Submitted source differs from the executed source.")
    if verification_scope != PRACTICE_EXAMPLES_SCOPE:
        raise HTTPException(400, "Run this question again to obtain a current execution receipt.")
    if consumed_at is not None:
        if recorded_for != consumed_for:
            raise HTTPException(400, "Execution attempt was recorded for a different activity.")
        raise HTTPException(409, "Execution attempt has already been recorded.")

    cursor.execute(
        """
        UPDATE verified_execution_attempts
        SET consumed_at = %s, consumed_for = %s
        WHERE attempt_id = %s AND consumed_at IS NULL
        """,
        (now_iso, consumed_for, attempt_id),
    )
    if cursor.rowcount != 1:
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


def claim_idempotency_key(cursor, *, key: Optional[str], principal_id: str, endpoint: str) -> bool:
    """Claim the key in the transaction that saves the event."""
    clean_key = (key or "").strip()
    if not clean_key:
        return True
    scoped_key = f"{principal_id}:{endpoint}:{clean_key}"
    cursor.execute(
        """
        INSERT INTO analytics_idempotency (idempotency_key, principal_id, endpoint, created_at)
        VALUES (%s, %s, %s, %s)
        ON CONFLICT (idempotency_key) DO NOTHING
        """,
        (scoped_key, principal_id, endpoint, datetime.now(timezone.utc).isoformat()),
    )
    return cursor.rowcount == 1
