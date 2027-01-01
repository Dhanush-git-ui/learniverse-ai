"""Storage for interview rounds and sessions (PostgreSQL, or SQLite in development)."""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import HTTPException
from psycopg2 import Error as PostgresError
from psycopg2.extras import RealDictCursor

from config import settings
from db_pool import acquire_connection, release_connection

logger = logging.getLogger("learniverse.interview")
_MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"
SCHEMA = (_MIGRATIONS / "021_ai_interviews.sql", _MIGRATIONS / "027_interview_plans.sql")
DEVELOPMENT_DB = Path(__file__).resolve().parents[2] / "local_identity.db"
_lock = threading.Lock()
_ready: set[str] = set()


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds")


def parse_time(value) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _database_url() -> Optional[str]:
    env_url = os.environ.get("DATABASE_URL")
    if env_url is not None:
        return env_url.strip() or None
    return getattr(settings, "DATABASE_URL", None) or None


def _sqlite_path() -> Path:
    return Path(os.environ.get("INTERVIEW_DB_PATH", "").strip() or DEVELOPMENT_DB)


class Cursor:
    """execute/fetchone/fetchall with %s placeholders on both databases, rows as dicts."""

    def __init__(self, cursor, sqlite: bool):
        self._cursor, self.sqlite = cursor, sqlite

    def execute(self, sql: str, args=()):
        self._cursor.execute(sql.replace("%s", "?") if self.sqlite else sql, tuple(args))
        return self

    def _row(self, row):
        if row is None:
            return None
        if self.sqlite:
            return {d[0]: row[i] for i, d in enumerate(self._cursor.description)}
        return dict(row)

    def fetchone(self):
        return self._row(self._cursor.fetchone())

    def fetchall(self):
        return [self._row(r) for r in self._cursor.fetchall()]

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount


def _ensure_postgres(connection, url: str) -> None:
    if url in _ready:
        return
    with _lock:
        if url in _ready:
            return
        with connection.cursor() as cursor:
            for script in SCHEMA:
                cursor.execute(script.read_text(encoding="utf-8-sig"))
        connection.commit()
        _ready.add(url)


@contextmanager
def transaction():
    url = _database_url()
    try:
        if url:
            connection = acquire_connection(url)
            try:
                _ensure_postgres(connection, url)
                with connection, connection.cursor(cursor_factory=RealDictCursor) as cursor:
                    yield Cursor(cursor, sqlite=False)
            finally:
                release_connection(connection)
        elif (os.environ.get("ENV") or ("development" if settings.IS_DEV else "production")).strip().lower() == "development":
            path = _sqlite_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(path, timeout=5)) as connection:
                connection.execute("PRAGMA busy_timeout=5000")
                connection.execute("PRAGMA foreign_keys=ON")
                key = f"sqlite:{path.resolve()}"
                if key not in _ready:
                    with _lock:
                        for script in SCHEMA:
                            connection.executescript(script.read_text(encoding="utf-8-sig"))
                        _ready.add(key)
                with connection, closing(connection.cursor()) as cursor:
                    cursor.execute("BEGIN IMMEDIATE")
                    yield Cursor(cursor, sqlite=True)
        else:
            raise HTTPException(503, "Interviews are temporarily unavailable.")
    except HTTPException:
        raise
    except (OSError, PostgresError, sqlite3.Error, RuntimeError) as error:
        logger.warning("Interview store unavailable (%s)", type(error).__name__)
        _ready.clear()
        raise HTTPException(503, "Interviews are temporarily unavailable. Try again in a minute.") from error


def load_json(value, default):
    if value in (None, ""):
        return default
    if isinstance(value, (list, dict)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def dump_json(value) -> str:
    return json.dumps(value, ensure_ascii=False)
