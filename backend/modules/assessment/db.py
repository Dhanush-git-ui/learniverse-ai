"""Database access for assessments: PostgreSQL pool, SQLite development store, cursor adapters, schema."""
import logging
import os
import json
import re
import uuid
import sqlite3
import threading
import time as _time
from contextlib import contextmanager
from datetime import datetime
from dotenv import load_dotenv
from fastapi import HTTPException
from typing import Optional
from config import settings
from decimal import Decimal
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
load_dotenv()


logger = logging.getLogger("learniverse.assessment")


def _make_json_serializable(obj):
    """Recursively convert Decimal objects to float/int for psycopg2 Json, sqlite3 and json.dumps compatibility."""
    if isinstance(obj, Decimal):
        return float(obj) if obj % 1 != 0 else int(obj)
    elif isinstance(obj, dict):
        return {k: _make_json_serializable(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_make_json_serializable(v) for v in obj]
    elif isinstance(obj, tuple):
        return tuple(_make_json_serializable(v) for v in obj)
    return obj

DB_URL = os.environ.get("DATABASE_URL")
SQLITE_DB_PATH = os.path.join(os.path.dirname(__file__), "assessment_local.db")

_db_pool = None


_RETRYABLE_PG_FRAGMENTS = (
    "ssl connection has been closed",
    "connection is closed",
    "server closed the connection unexpectedly",
    "could not connect to server",
    "ssl syscall error",
    "connection reset by peer",
    "terminating connection due to administrator command",
)

def _is_retryable_pg_error(exc: Exception) -> bool:
    return any(f in str(exc).lower() for f in _RETRYABLE_PG_FRAGMENTS)

# ---------------------------------------------------------------------------
# SQLite schema init guard — initialised exactly once per process
# ---------------------------------------------------------------------------
_sqlite_schema_lock = threading.Lock()
_sqlite_schema_initialized = False


def _ping_conn(conn) -> bool:
    if conn.closed != 0:
        return False
    try:
        cur = conn.cursor()
        cur.execute("SELECT 1")
        cur.close()
        return True
    except Exception:
        return False

def _get_pool():
    global _db_pool
    # Read the address when needed, not only once at import, so a changed setting is honoured.
    db_url = os.environ.get("DATABASE_URL") or DB_URL
    if not db_url:
        return None
    try:
        from db_pool import get_pool
        _db_pool = get_pool(db_url)
    except Exception as exc:
        print(f"[DB POOL] PostgreSQL pool unavailable ({type(exc).__name__}).")
        _db_pool = None
    return _db_pool

def _get_live_conn(pool, max_retries: int = 3):
    from psycopg2.pool import PoolError

    deadline = _time.monotonic() + settings.DB_POOL_ACQUIRE_TIMEOUT
    attempts = 0

    while attempts < max_retries:
        try:
            conn = pool.getconn()
        except PoolError as exc:
            remaining = deadline - _time.monotonic()
            if remaining <= 0:
                raise HTTPException(
                    status_code=503,
                    detail="Database is temporarily at capacity",
                    headers={"Retry-After": "1"},
                ) from exc
            _time.sleep(min(0.05, remaining))
            continue
        except Exception as exc:
            attempts += 1
            if attempts >= max_retries:
                raise HTTPException(status_code=503, detail="Assessment database is unavailable") from exc
            continue

        if _ping_conn(conn):
            return conn

        attempts += 1
        try:
            pool.putconn(conn, close=True)
        except Exception:
            pass
    raise HTTPException(status_code=503, detail="Assessment database is unavailable")


# ------------------------------------------------------------
# SQLITE COMPATIBILITY LAYER FOR OFFLINE / LOCAL DEVELOPMENT
# ------------------------------------------------------------

def _init_sqlite_db():
    # Use check_same_thread=False here too; WAL mode survives across connections.
    conn = sqlite3.connect(SQLITE_DB_PATH, check_same_thread=False, timeout=30)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=WAL;")
    cur.execute("PRAGMA busy_timeout=5000;")
    cur.execute("PRAGMA synchronous=NORMAL;")

    cur.execute("""
        CREATE TABLE IF NOT EXISTS questions (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            question_type TEXT DEFAULT 'mcq',
            topic TEXT NOT NULL,
            subtopic TEXT,
            difficulty TEXT NOT NULL,
            question TEXT NOT NULL,
            options TEXT,
            correct_option TEXT,
            answer TEXT,
            explanation TEXT,
            marks INT DEFAULT 1,
            negative_marks REAL DEFAULT 0,
            time_limit INT DEFAULT 120,
            estimated_time INT DEFAULT 90,
            blooms_level TEXT DEFAULT 'Understand',
            tags TEXT DEFAULT '[]',
            generator_version TEXT DEFAULT 'v2.0',
            examples TEXT
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS test_sessions (
            session_id TEXT PRIMARY KEY,
            test_id TEXT DEFAULT 'placement_assessment_v1',
            student_roll_number TEXT NOT NULL,
            student_name TEXT DEFAULT 'Student',
            branch TEXT DEFAULT 'CSE',
            year TEXT DEFAULT '4th Year',
            start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            deadline_at TIMESTAMP,
            end_time TIMESTAMP,
            status TEXT DEFAULT 'started',
            total_questions INT DEFAULT 62,
            attempted INT DEFAULT 0,
            correct INT DEFAULT 0,
            wrong INT DEFAULT 0,
            unanswered INT DEFAULT 62,
            total_marks REAL DEFAULT 0.00,
            percentage REAL DEFAULT 0.00,
            time_taken INT DEFAULT 0,
            tab_switch_count INT DEFAULT 0,
            fullscreen_exit_count INT DEFAULT 0,
            copy_attempts INT DEFAULT 0,
            suspicious_events TEXT DEFAULT '[]',
            suspicion_score REAL DEFAULT 0.00,
            ip_address TEXT DEFAULT '127.0.0.1',
            browser TEXT DEFAULT 'Web Browser',
            device TEXT DEFAULT 'Desktop',
            questions TEXT DEFAULT '[]',
            answers TEXT DEFAULT '{}',
            coding_submissions TEXT DEFAULT '{}',
            draft_revision INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS question_responses (
            response_id TEXT PRIMARY KEY,
            session_id TEXT,
            section TEXT NOT NULL,
            question_id TEXT NOT NULL,
            question_text TEXT,
            option_a TEXT,
            option_b TEXT,
            option_c TEXT,
            option_d TEXT,
            selected_option TEXT,
            correct_option TEXT,
            is_correct INT DEFAULT 0,
            marks_awarded REAL DEFAULT 0.00,
            time_spent INT DEFAULT 0,
            difficulty TEXT,
            topic TEXT,
            subtopic TEXT,
            explanation TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS section_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            section_name TEXT NOT NULL,
            questions INT DEFAULT 0,
            attempted INT DEFAULT 0,
            correct INT DEFAULT 0,
            wrong INT DEFAULT 0,
            unanswered INT DEFAULT 0,
            marks REAL DEFAULT 0.00,
            percentage REAL DEFAULT 0.00,
            average_time REAL DEFAULT 0.00
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS violations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            attempt_id TEXT,
            type TEXT,
            details TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT,
            roll_number TEXT,
            questions TEXT
        );
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS fixly_test_submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT,
            student_name TEXT NOT NULL,
            roll_number TEXT NOT NULL,
            role TEXT DEFAULT 'Mobile App Developer Intern',
            branch TEXT DEFAULT 'CSE',
            total_marks REAL DEFAULT 0.00,
            max_marks REAL DEFAULT 20.00,
            percentage REAL DEFAULT 0.00,
            total_questions INT DEFAULT 20,
            attempted INT DEFAULT 0,
            correct_count INT DEFAULT 0,
            wrong_count INT DEFAULT 0,
            unanswered_count INT DEFAULT 0,
            question_answers TEXT DEFAULT '[]',
            violations_count INT DEFAULT 0,
            violations_log TEXT DEFAULT '[]',
            status TEXT DEFAULT 'completed',
            response_payload TEXT,
            submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    """)
    for table, definitions in (
        ("test_sessions", {
            "deadline_at": "TIMESTAMP",
            "draft_revision": "INTEGER NOT NULL DEFAULT 0",
            "proctor_token_hash": "TEXT",
            "coding_grading": "TEXT NOT NULL DEFAULT '{}'",
            "section_finished": "TEXT NOT NULL DEFAULT '{}'",
        }),
        ("fixly_test_submissions", {"response_payload": "TEXT"}),
    ):
        columns = {row[1] for row in cur.execute(f"PRAGMA table_info({table})")}
        for name, definition in definitions.items():
            if name not in columns:
                cur.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    conn.commit()
    from modules.assessment.scheduled_tests import SCHEMA_PATH
    cur.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    cur.executescript("""
        CREATE TABLE IF NOT EXISTS submission_outbox (
            outbox_id TEXT PRIMARY KEY,
            event_type TEXT NOT NULL,
            session_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            next_attempt_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            completed_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_submission_outbox_unique_event
            ON submission_outbox (event_type, session_id);
        CREATE INDEX IF NOT EXISTS idx_submission_outbox_pending
            ON submission_outbox (status, next_attempt_at);
    """)
    conn.close()

class SQLiteCursorAdapter:
    def __init__(self, conn):
        self.conn = conn
        self.cur = conn.cursor()
        self.description = None
        self._last_returning = None

    def execute(self, query: str, params: Optional[tuple] = None):
        clean_q = query.strip()
        # Strip Postgres type casts (::text, ::jsonb)
        clean_q = re.sub(r'::[a-zA-Z0-9_]+', '', clean_q)
        # Convert ILIKE to LIKE
        clean_q = re.sub(r'\bILIKE\b', 'LIKE', clean_q, flags=re.IGNORECASE)
        # Convert Postgres placeholders %s to SQLite ?
        clean_q = clean_q.replace('%s', '?')

        sqlite_params = []
        if params is not None:
            for p in params:
                if isinstance(p, (dict, list)):
                    sqlite_params.append(json.dumps(p))
                elif hasattr(p, "adapted"):
                    sqlite_params.append(json.dumps(p.adapted))
                elif isinstance(p, Decimal):
                    sqlite_params.append(float(p))
                elif isinstance(p, datetime):
                    sqlite_params.append(p.isoformat())
                else:
                    sqlite_params.append(p)

        try:
            self.cur.execute(clean_q, tuple(sqlite_params))
            self.description = self.cur.description
        except Exception as e:
            if "gen_random_uuid()" in clean_q:
                clean_q = clean_q.replace("gen_random_uuid()", f"'{str(uuid.uuid4())}'")
                self.cur.execute(clean_q, tuple(sqlite_params))
                self.description = self.cur.description
            else:
                raise e
        return self

    def fetchone(self):
        row = self.cur.fetchone()
        if row is None:
            return None
        d = dict(row)
        for k, v in list(d.items()):
            if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
                try:
                    d[k] = json.loads(v)
                except Exception:
                    pass
            elif k == "start_time" and isinstance(v, str):
                try:
                    d[k] = datetime.fromisoformat(v.replace("Z", "+00:00"))
                except Exception:
                    pass
        return d

    def fetchall(self):
        rows = self.cur.fetchall()
        result = []
        for row in rows:
            d = dict(row)
            for k, v in list(d.items()):
                if isinstance(v, str) and (v.startswith('{') or v.startswith('[')):
                    try:
                        d[k] = json.loads(v)
                    except Exception:
                        pass
                elif k == "start_time" and isinstance(v, str):
                    try:
                        d[k] = datetime.fromisoformat(v.replace("Z", "+00:00"))
                    except Exception:
                        pass
            result.append(d)
        return result

    def close(self):
        self.cur.close()

    def commit(self):
        self.conn.commit()

    @property
    def rowcount(self):
        return self.cur.rowcount


def _safe_execute_values(db, sql: str, rows: list):
    """Execute batch inserts for both PostgreSQL and SQLite."""
    if not rows:
        return
    if isinstance(db, SQLiteCursorAdapter):
        clean_sql = re.sub(r'::[a-zA-Z0-9_]+', '', sql).strip()
        m = re.search(r'(INSERT\s+INTO\s+[a-zA-Z0-9_]+\s*\([^)]+\)\s*VALUES)', clean_sql, re.IGNORECASE)
        if m:
            prefix = m.group(1)
            col_count = len(rows[0])
            placeholders = "(" + ", ".join(["?"] * col_count) + ")"
            sqlite_sql = f"{prefix} {placeholders};"
            conv_rows = []
            for r in rows:
                conv_r = []
                for val in r:
                    if isinstance(val, (dict, list)):
                        conv_r.append(json.dumps(val))
                    elif hasattr(val, "adapted"):
                        conv_r.append(json.dumps(val.adapted))
                    elif isinstance(val, Decimal):
                        conv_r.append(float(val))
                    else:
                        conv_r.append(val)
                conv_rows.append(tuple(conv_r))
            db.cur.executemany(sqlite_sql, conv_rows)
    else:
        try:
            from psycopg2.extras import execute_values
            target_cur = db.cur if hasattr(db, "cur") else db
            execute_values(target_cur, sql, rows)
        except Exception as e:
            raise RuntimeError("Could not persist assessment response rows") from e


def ensure_schema():
    """Create assessment tables without allowing production SQLite fallback."""
    if settings.IS_DEV:
        _init_sqlite_db()
    pool = _get_pool()
    if not pool:
        if not settings.IS_DEV:
            raise RuntimeError("Assessment PostgreSQL database is unavailable")
        return
    conn = None
    try:
        conn = _get_live_conn(pool)
        if not conn:
            if not settings.IS_DEV:
                raise RuntimeError("Could not acquire an assessment PostgreSQL connection")
            return
        from migrations.run_migration import apply_migrations

        apply_migrations(conn)
    except Exception as e:
        if conn and conn.closed == 0:
            try:
                conn.rollback()
            except Exception:
                pass
        if not settings.IS_DEV:
            raise RuntimeError("Assessment PostgreSQL schema initialization failed") from e
        print(f"[SCHEMA WARNING] PostgreSQL schema initialization failed: {e}")
    finally:
        if conn:
            try:
                pool.putconn(conn, close=(conn.closed != 0))
            except Exception:
                pass


class PostgresCursorAdapter:
    def __init__(self, cur, conn):
        self.cur = cur
        self.conn = conn
        self.connection = conn

    def execute(self, query: str, params: Optional[tuple] = None):
        if params is not None:
            from psycopg2.extras import Json
            adapted = []
            for p in params:
                if isinstance(p, (dict, list)):
                    adapted.append(Json(_make_json_serializable(p)))
                elif isinstance(p, Decimal):
                    adapted.append(float(p))
                else:
                    adapted.append(p)
            params = tuple(adapted)
        # Transaction ownership belongs to the caller (get_db_cursor / an explicit
        # transaction block). Do not roll back here: a premature rollback here
        # discards writes made earlier in the same transaction and lets callers
        # that swallow the exception commit an empty transaction.
        return self.cur.execute(query, params)

    def fetchone(self):
        return self.cur.fetchone()

    def fetchall(self):
        return self.cur.fetchall()

    def close(self):
        self.cur.close()

    def commit(self):
        self.conn.commit()

    @property
    def description(self):
        return self.cur.description

    @property
    def rowcount(self):
        return self.cur.rowcount


def get_db_cursor():
    """Yields a database cursor: PostgreSQL pool if online, otherwise local SQLite."""
    pool = _get_pool()
    conn = None
    if pool:
        conn = _get_live_conn(pool)

    if conn:
        raw_cur = None
        cur = None
        is_broken = False
        try:
            from psycopg2.extras import RealDictCursor
            raw_cur = conn.cursor(cursor_factory=RealDictCursor)
            cur = PostgresCursorAdapter(raw_cur, conn)
            yield cur
            if conn.closed == 0:
                conn.commit()
        except BaseException:
            if conn.closed == 0:
                try:
                    conn.rollback()
                except Exception:
                    is_broken = True
            raise
        finally:
            try:
                if cur is not None:
                    cur.close()
                elif raw_cur is not None:
                    raw_cur.close()
            except Exception:
                pass
            broken = is_broken or conn.closed != 0
            if pool:
                try:
                    pool.putconn(conn, close=broken)
                except Exception:
                    pass
    else:
        if not settings.IS_DEV:
            raise HTTPException(status_code=503, detail="Assessment database is unavailable")
        # Local SQLite is an explicit development-only fallback.
        # Initialise schema exactly once — guarded by a threading lock to prevent
        # TOCTOU races when FastAPI dispatches sync Depends() across its thread pool.
        global _sqlite_schema_initialized
        if not _sqlite_schema_initialized:
            with _sqlite_schema_lock:
                if not _sqlite_schema_initialized:
                    _init_sqlite_db()
                    _sqlite_schema_initialized = True
        # check_same_thread=False is safe here because we use WAL mode (reader/writer
        # isolation is handled by SQLite) and we wrap writes in explicit transactions.
        # timeout=30 makes the connection busy-wait up to 30 s before raising.
        sqlite_conn = sqlite3.connect(SQLITE_DB_PATH, check_same_thread=False, timeout=30)
        sqlite_conn.row_factory = sqlite3.Row
        adapter = SQLiteCursorAdapter(sqlite_conn)
        try:
            yield adapter
            sqlite_conn.commit()
        except BaseException:
            try:
                sqlite_conn.rollback()
            except Exception:
                pass
            raise
        finally:
            try:
                adapter.close()
                sqlite_conn.close()
            except Exception:
                pass


@contextmanager
def _statement_savepoint(db, prefix: str = "best_effort"):
    """Keep one best-effort statement from poisoning a caller-owned transaction.

    PostgreSQL aborts the whole transaction after a statement error, so a caller
    that catches an error and continues would otherwise see InFailedSqlTransaction
    on every later statement. A savepoint scopes the failure. SQLite does not abort
    the surrounding transaction on a statement error, so this is a no-op there.

    This is only for exploratory reads and default-data seeding. It must never be
    used to let assessment submission or outbox writes partially commit.
    """
    if not isinstance(db, PostgresCursorAdapter):
        yield
        return
    name = f"{prefix}_{uuid.uuid4().hex}"
    db.execute(f"SAVEPOINT {name}")
    try:
        yield
    except Exception:
        db.execute(f"ROLLBACK TO SAVEPOINT {name}")
        db.execute(f"RELEASE SAVEPOINT {name}")
        raise
    else:
        db.execute(f"RELEASE SAVEPOINT {name}")


def _lock_sqlite_writes(db):
    if isinstance(db, SQLiteCursorAdapter) and not db.conn.in_transaction:
        db.execute("BEGIN IMMEDIATE")
