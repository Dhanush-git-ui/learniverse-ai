"""Server-side session lifecycle, rotating refresh tokens, and token revocation (LEV-011)."""

from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import os
from pathlib import Path
import secrets
import sqlite3
from typing import Optional
from uuid import uuid4

from fastapi import HTTPException
from psycopg2 import Error as PostgresError

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.sessions")
SCHEMA = Path(__file__).with_name("migrations") / "013_session_lifecycle.sql"
DEVELOPMENT_DB = Path(__file__).with_name("local_identity.db")

ACCESS_TOKEN_TTL_MINUTES = 15
REFRESH_TOKEN_TTL_HOURS = 8


@dataclass(frozen=True)
class SessionBundle:
    session_id: str
    user_id: str
    role: str
    student_record_key: Optional[str]
    email: str
    name: str
    branch: str
    refresh_token: str
    csrf_token: str
    expires_at: datetime


def _hash_secret(value: str) -> str:
    return hashlib.sha256((value or "").encode("utf-8")).hexdigest()


def _parse_iso(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    dt = datetime.fromisoformat(ts)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _db_path() -> Path:
    override = os.environ.get("SESSION_DB_PATH", "").strip()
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
                    yield cursor.execute, cursor.fetchone, False
            finally:
                release_connection(connection)
        elif (os.environ.get("ENV") or ("development" if settings.IS_DEV else "production")).strip().lower() == "development":
            db_file = _db_path()
            db_file.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(db_file, timeout=5)) as connection:
                connection.executescript(SCHEMA.read_text(encoding="utf-8-sig"))
                with connection, closing(connection.cursor()) as cursor:
                    cursor.execute("BEGIN IMMEDIATE")
                    yield lambda sql, args=(): cursor.execute(sql.replace("%s", "?"), args), cursor.fetchone, True
        else:
            raise HTTPException(503, "Session store is unavailable.")
    except HTTPException:
        raise
    except (OSError, PostgresError, sqlite3.Error, RuntimeError) as error:
        logger.warning("Session store unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "Session service is temporarily unavailable.") from error


def create_session(
    *,
    user_id: str,
    role: str,
    student_record_key: Optional[str] = None,
    email: str = "",
    name: str = "",
    branch: str = "",
    ttl_hours: int = REFRESH_TOKEN_TTL_HOURS,
) -> SessionBundle:
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=max(1, ttl_hours))
    session_id = str(uuid4())
    family_id = str(uuid4())
    raw_refresh = secrets.token_urlsafe(48)
    csrf_token = secrets.token_urlsafe(32)

    with _transaction() as (execute, _fetchone, _local):
        execute(
            """
            INSERT INTO auth_sessions (
                session_id, user_id, role, student_record_key, email, name, branch,
                token_family_id, refresh_token_hash, previous_refresh_hash,
                csrf_token_hash, expires_at, last_rotated_at, created_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, NULL, %s, %s, %s, %s)
            """,
            (
                session_id,
                user_id,
                role,
                student_record_key,
                email or "",
                name or "",
                branch or "",
                family_id,
                _hash_secret(raw_refresh),
                _hash_secret(csrf_token),
                expires_at.isoformat(),
                now.isoformat(),
                now.isoformat(),
            ),
        )

    return SessionBundle(
        session_id=session_id,
        user_id=user_id,
        role=role,
        student_record_key=student_record_key,
        email=email or "",
        name=name or "",
        branch=branch or "",
        refresh_token=f"{session_id}.{raw_refresh}",
        csrf_token=csrf_token,
        expires_at=expires_at,
    )


def parse_refresh_cookie(cookie_value: Optional[str]) -> Optional[tuple[str, str]]:
    raw = (cookie_value or "").strip()
    if "." not in raw:
        return None
    session_id, secret = raw.split(".", 1)
    if not session_id or not secret:
        return None
    return session_id, secret


def is_session_active(session_id: Optional[str], jti: Optional[str] = None) -> bool:
    now = datetime.now(timezone.utc)
    try:
        with _transaction() as (execute, fetchone, _local):
            if jti:
                execute("SELECT 1 FROM revoked_tokens WHERE jti = %s", (jti,))
                if fetchone():
                    return False
            if session_id:
                execute(
                    "SELECT revoked_at, expires_at FROM auth_sessions WHERE session_id = %s",
                    (session_id,),
                )
                row = fetchone()
                if not row:
                    return False
                revoked_at, expires_at_raw = row
                if revoked_at is not None:
                    return False
                expires_at = _parse_iso(expires_at_raw)
                if expires_at is None or now >= expires_at:
                    return False
            return True
    except HTTPException:
        return False


def is_jti_revoked(jti: Optional[str]) -> bool:
    if not jti:
        return True
    try:
        with _transaction() as (execute, fetchone, _local):
            execute("SELECT 1 FROM revoked_tokens WHERE jti = %s", (jti,))
            return fetchone() is not None
    except HTTPException:
        return True


def rotate_refresh_session(
    *,
    session_id: str,
    refresh_secret: str,
    csrf_token: Optional[str],
    require_csrf: bool = True,
) -> SessionBundle:
    now = datetime.now(timezone.utc)
    presented_hash = _hash_secret(refresh_secret)

    failure: Optional[tuple[int, str]] = None
    with _transaction() as (execute, fetchone, local):
        lock_suffix = "" if local else " FOR UPDATE"
        execute(
            f"""
            SELECT user_id, role, student_record_key, email, name, branch,
                   token_family_id, refresh_token_hash, previous_refresh_hash,
                   csrf_token_hash, expires_at, revoked_at
            FROM auth_sessions
            WHERE session_id = %s{lock_suffix}
            """,
            (session_id,),
        )
        row = fetchone()
        if not row:
            raise HTTPException(401, "Session not found or expired.")

        (
            user_id,
            role,
            student_record_key,
            email,
            name,
            branch,
            family_id,
            current_hash,
            previous_hash,
            csrf_hash,
            expires_at_raw,
            revoked_at,
        ) = row

        if revoked_at is not None:
            raise HTTPException(401, "Session has been revoked. Please sign in again.")

        expires_at = _parse_iso(expires_at_raw)
        if expires_at is None or now >= expires_at:
            execute(
                "UPDATE auth_sessions SET revoked_at = %s, revocation_reason = 'expired' WHERE session_id = %s AND revoked_at IS NULL",
                (now.isoformat(), session_id),
            )
            failure = (401, "Session expired. Please sign in again.")
        elif previous_hash and hmac.compare_digest(presented_hash, previous_hash):
            execute(
                """
                UPDATE auth_sessions
                SET revoked_at = %s, revocation_reason = 'refresh_reuse_detected'
                WHERE token_family_id = %s AND revoked_at IS NULL
                """,
                (now.isoformat(), family_id),
            )
            logger.warning("Refresh token replay detected for session family %s", family_id)
            failure = (401, "Refresh credential reuse detected; session revoked.")
        elif not hmac.compare_digest(presented_hash, current_hash):
            raise HTTPException(401, "Invalid refresh credential.")
        elif require_csrf and (not csrf_token or not hmac.compare_digest(_hash_secret(csrf_token), csrf_hash)):
            raise HTTPException(403, "Invalid or missing CSRF verification token.")
        else:
            new_secret = secrets.token_urlsafe(48)
            new_csrf = secrets.token_urlsafe(32)
            execute(
                """
                UPDATE auth_sessions
                SET previous_refresh_hash = %s,
                    refresh_token_hash = %s,
                    csrf_token_hash = %s,
                    last_rotated_at = %s
                WHERE session_id = %s
                """,
                (
                    current_hash,
                    _hash_secret(new_secret),
                    _hash_secret(new_csrf),
                    now.isoformat(),
                    session_id,
                ),
            )

    if failure is not None:
        raise HTTPException(failure[0], failure[1])

    return SessionBundle(
        session_id=session_id,
        user_id=user_id,
        role=role,
        student_record_key=student_record_key,
        email=email or "",
        name=name or "",
        branch=branch or "",
        refresh_token=f"{session_id}.{new_secret}",
        csrf_token=new_csrf,
        expires_at=expires_at,
    )


def revoke_session(
    *,
    session_id: Optional[str] = None,
    jti: Optional[str] = None,
    expires_at: Optional[datetime] = None,
    reason: str = "logout",
) -> None:
    now = datetime.now(timezone.utc)
    exp_iso = (expires_at or (now + timedelta(hours=REFRESH_TOKEN_TTL_HOURS))).isoformat()

    with _transaction() as (execute, _fetchone, _local):
        if session_id:
            execute(
                """
                UPDATE auth_sessions
                SET revoked_at = %s, revocation_reason = %s
                WHERE session_id = %s AND revoked_at IS NULL
                """,
                (now.isoformat(), reason, session_id),
            )
        if jti:
            execute(
                """
                INSERT INTO revoked_tokens (jti, session_id, expires_at, revoked_at)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (jti) DO NOTHING
                """,
                (jti, session_id, exp_iso, now.isoformat()),
            )


def revoke_user_sessions(user_id: str, *, reason: str = "user_revocation") -> int:
    now = datetime.now(timezone.utc)
    with _transaction() as (execute, _fetchone, _local):
        execute(
            """
            UPDATE auth_sessions
            SET revoked_at = %s, revocation_reason = %s
            WHERE user_id = %s AND revoked_at IS NULL
            """,
            (now.isoformat(), reason, user_id),
        )
    return 1


def verify_refresh_csrf(session_id: str, refresh_secret: str, csrf_token: Optional[str]) -> bool:
    """Verify refresh cookie + CSRF token for cookie-authenticated logout."""
    if not session_id or not refresh_secret or not csrf_token:
        return False
    try:
        with _transaction() as (execute, fetchone, _local):
            execute(
                "SELECT refresh_token_hash, csrf_token_hash FROM auth_sessions WHERE session_id = %s",
                (session_id,),
            )
            row = fetchone()
            if not row:
                return False
            current_hash, csrf_hash = row
            return hmac.compare_digest(_hash_secret(refresh_secret), current_hash) and hmac.compare_digest(
                _hash_secret(csrf_token), csrf_hash
            )
    except HTTPException:
        return False
