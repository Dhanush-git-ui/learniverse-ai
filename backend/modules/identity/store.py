"""Durable student identity bindings and owner-scoped notes."""

import logging
import sqlite3
import threading
from contextlib import closing, contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from psycopg2 import Error as PostgresError
from psycopg2.errors import UniqueViolation

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.identity")
SCHEMA = Path(__file__).resolve().parents[2] / "migrations" / "012_student_principals_and_algorithm_notes.sql"
DEVELOPMENT_DB = Path(__file__).resolve().parents[2] / "local_identity.db"
_SCHEMA_INIT_LOCK = threading.Lock()
_INITIALIZED_SQLITE_PATHS: set[Path] = set()


def _ensure_sqlite_ready(connection: sqlite3.Connection, db_file: Path) -> None:
    resolved = db_file.resolve()
    connection.execute("PRAGMA busy_timeout=5000")
    if resolved in _INITIALIZED_SQLITE_PATHS and db_file.exists():
        return
    with _SCHEMA_INIT_LOCK:
        if resolved in _INITIALIZED_SQLITE_PATHS and db_file.exists():
            return
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.executescript(SCHEMA.read_text(encoding="utf-8-sig"))
        _INITIALIZED_SQLITE_PATHS.add(resolved)


@contextmanager
def _transaction(*, read_only: bool = False):
    try:
        if settings.DATABASE_URL:
            connection = acquire_connection(settings.DATABASE_URL)
            try:
                with connection, connection.cursor() as cursor:
                    yield cursor.execute, cursor.fetchone, False
            finally:
                release_connection(connection)
        elif settings.IS_DEV:
            DEVELOPMENT_DB.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(DEVELOPMENT_DB, timeout=5)) as connection:
                _ensure_sqlite_ready(connection, DEVELOPMENT_DB)
                with connection, closing(connection.cursor()) as cursor:
                    if not read_only:
                        cursor.execute("BEGIN IMMEDIATE")
                    yield lambda sql, args=(): cursor.execute(sql.replace("%s", "?"), args), cursor.fetchone, True
        else:
            raise HTTPException(503, "The account and notes database is unavailable.")
    except (UniqueViolation, sqlite3.IntegrityError):
        raise
    except (OSError, PostgresError, sqlite3.Error, RuntimeError) as error:
        logger.warning("Account and notes database unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "The account and notes database is unavailable.") from error


@dataclass(frozen=True)
class StudentPrincipal:
    id: str
    record_key: str


def resolve_student_principal(issuer: str, subject: str, *, roster_roll: str | None, email: str) -> StudentPrincipal:
    """Bind a verified provider identity once. Existing record keys never change at login."""
    proposed = uuid4()
    record_key = roster_roll or f"LU{proposed.hex.upper()}"
    try:
        with _transaction() as (execute, fetchone, local):
            if roster_roll and not local:
                execute("""
                    SELECT id, roll_number, email, role FROM users
                    WHERE UPPER(TRIM(roll_number)) = %s OR UPPER(TRIM(id)) = %s
                       OR LOWER(TRIM(email)) = %s
                """, (roster_roll, roster_roll, email))
                legacy = fetchone()
                if legacy and (fetchone() or (legacy[0] or "").strip().upper() != roster_roll
                               or (legacy[1] or "").strip().upper() != roster_roll or legacy[3] != "student"
                               or ((legacy[2] or "").strip() and (legacy[2] or "").strip().lower() != email)):
                    logger.warning("A student identity binding requires historical record review")
                    raise HTTPException(409, "Student record ownership requires review by the college administrator.")

            execute("""
                INSERT INTO student_principals (principal_id, provider_issuer, provider_subject, record_key, roster_roll)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (provider_issuer, provider_subject) DO NOTHING
            """, (str(proposed), issuer, subject, record_key, roster_roll))
            execute("""
                SELECT principal_id, record_key, roster_roll FROM student_principals
                WHERE provider_issuer = %s AND provider_subject = %s
            """, (issuer, subject))
            principal_id, existing_key, existing_roll = fetchone()
            if existing_roll != roster_roll:
                logger.warning("A student identity binding requires roster transition review")
                raise HTTPException(409, "A change to this student record requires administrator review.")
            return StudentPrincipal(principal_id, existing_key)
    except (UniqueViolation, sqlite3.IntegrityError) as error:
        logger.warning("A student identity binding conflicts with an existing owner")
        raise HTTPException(409, "Student record ownership requires review by the college administrator.") from error


def save_algorithm_note(owner_role: str, owner: str, problem: str, context: str, context_id: str,
                        algorithm: str, time_complexity: str, space_complexity: str) -> None:
    with _transaction() as (execute, _, _local):
        execute("""
            INSERT INTO algorithm_notes (owner_role, owner_principal, problem_id, context_type, context_id,
                                         algorithm, time_complexity, space_complexity)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (owner_role, owner_principal, problem_id, context_type, context_id) DO UPDATE SET
                algorithm = EXCLUDED.algorithm, time_complexity = EXCLUDED.time_complexity,
                space_complexity = EXCLUDED.space_complexity, updated_at = CURRENT_TIMESTAMP
        """, (owner_role, owner, problem, context, context_id, algorithm, time_complexity, space_complexity))


def get_algorithm_note(owner_role: str, owner: str, problem: str, context: str, context_id: str) -> dict | None:
    with _transaction() as (execute, fetchone, _local):
        execute("""
            SELECT algorithm, time_complexity, space_complexity, updated_at FROM algorithm_notes
            WHERE owner_role = %s AND owner_principal = %s AND problem_id = %s AND context_type = %s AND context_id = %s
        """, (owner_role, owner, problem, context, context_id))
        row = fetchone()
        if row:
            return dict(zip(("algorithm", "time_complexity", "space_complexity", "updated_at"), row))
        return None


def detect_ambiguous_identity_mappings(roster_records: list[dict] | None = None) -> dict:
    """Read-only diagnostic reporting colliding email/roll/subject bindings without mutating rows."""
    report = {
        "duplicate_roster_emails": [],
        "duplicate_roster_rolls": [],
        "duplicate_roster_subjects": [],
        "missing_roster_subjects": [],
        "ambiguous_db_users": 0,
    }
    if roster_records:
        seen_emails: dict[str, int] = {}
        seen_rolls: dict[str, int] = {}
        seen_subjects: dict[str, int] = {}
        for item in roster_records:
            if not isinstance(item, dict):
                continue
            email = str(item.get("email") or "").strip().casefold()
            roll = str(item.get("roll_number") or "").strip().upper()
            subject = str(item.get("google_subject") or "").strip()
            if email:
                seen_emails[email] = seen_emails.get(email, 0) + 1
            if roll:
                seen_rolls[roll] = seen_rolls.get(roll, 0) + 1
            if subject:
                seen_subjects[subject] = seen_subjects.get(subject, 0) + 1
            elif roll:
                report["missing_roster_subjects"].append(roll)
        report["duplicate_roster_emails"] = sorted(k for k, v in seen_emails.items() if v > 1)
        report["duplicate_roster_rolls"] = sorted(k for k, v in seen_rolls.items() if v > 1)
        report["duplicate_roster_subjects"] = sorted(k for k, v in seen_subjects.items() if v > 1)

    if settings.DATABASE_URL:
        with _transaction() as (execute, fetchone, _local):
            execute("""
                SELECT COUNT(*) FROM (
                    SELECT LOWER(TRIM(email)) FROM users WHERE COALESCE(TRIM(email), '') <> ''
                    GROUP BY LOWER(TRIM(email)) HAVING COUNT(*) > 1
                ) dups
            """)
            report["ambiguous_db_users"] = int((fetchone() or (0,))[0])
    return report
