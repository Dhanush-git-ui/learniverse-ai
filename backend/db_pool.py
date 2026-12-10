"""One bounded PostgreSQL pool shared by all backend modules in a worker."""
from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Optional

from psycopg2.pool import PoolError
from psycopg2.pool import ThreadedConnectionPool as _PsycopgThreadedPool

from config import DB_POOL_MAX_CONNS, DB_POOL_MIN_CONNS, settings

logger = logging.getLogger("learniverse.database")
_lock = threading.RLock()
_pool: Optional[ThreadedConnectionPool] = None
_pool_dsn: Optional[str] = None


class ThreadedConnectionPool(_PsycopgThreadedPool):
    """psycopg2 pool whose callers queue for a connection instead of failing at once.

    The stock pool raises PoolError as soon as every connection is checked out,
    which rejected students whenever many requests arrived together.
    """

    def __init__(self, minconn, maxconn, *args, **kwargs):
        super().__init__(minconn, maxconn, *args, **kwargs)
        self._slots = threading.BoundedSemaphore(int(maxconn))

    def getconn(self, key=None):
        if not self._slots.acquire(timeout=settings.DB_POOL_ACQUIRE_TIMEOUT):
            raise PoolError("connection pool exhausted")
        try:
            return super().getconn(key)
        except BaseException:
            self._slots.release()
            raise

    def putconn(self, conn=None, key=None, close=False):
        super().putconn(conn, key, close)
        self._slots.release()


def get_pool(dsn: Optional[str]) -> Optional[ThreadedConnectionPool]:
    """Return the worker's shared pool; a missing DSN means no database configured."""
    global _pool, _pool_dsn
    if not dsn:
        return None
    with _lock:
        if _pool is not None and not _pool.closed and _pool_dsn == dsn:
            return _pool
        if _pool is not None and not _pool.closed:
            # DSN changes happen only during isolated tests or process reconfiguration.
            _pool.closeall()
        _pool = ThreadedConnectionPool(
            minconn=DB_POOL_MIN_CONNS,
            maxconn=DB_POOL_MAX_CONNS,
            dsn=dsn,
        )
        # psycopg2 uses minconn for both initial opens and how many idle
        # connections it retains. Keep connections opened under load reusable
        # without pre-opening the full pool or increasing its maximum.
        _pool.minconn = _pool.maxconn
        _pool_dsn = dsn
        return _pool


def close_pool() -> None:
    """Close all worker connections at application shutdown."""
    global _pool, _pool_dsn
    with _lock:
        if _pool is not None and not _pool.closed:
            _pool.closeall()
        _pool = None
        _pool_dsn = None


def current_pool() -> Optional[ThreadedConnectionPool]:
    """Expose the shared pool for compatibility and deterministic tests."""
    return _pool


def acquire_connection(dsn: Optional[str]):
    """Check out a connection from the shared bounded pool."""
    pool = get_pool(dsn)
    if pool is None:
        raise RuntimeError("DATABASE_URL is not configured")
    return pool.getconn()


def release_connection(conn, *, discard: bool = False) -> None:
    """Return a connection and clear any read-only transaction state."""
    pool = current_pool()
    if conn is None:
        return
    if pool is None or pool.closed:
        try:
            conn.close()
        except Exception:
            pass
        return
    broken = discard or getattr(conn, "closed", 0) != 0
    if not broken:
        try:
            conn.rollback()
        except Exception:
            broken = True
    pool.putconn(conn, close=broken)


# Request-level helpers shared by the core API modules. DB_URL is read once at import,
# after app.py has loaded backend/.env; tests patch db_pool.DB_URL.
DB_URL = settings.DATABASE_URL


def get_db_conn():
    """Check out a pooled connection, None without DATABASE_URL, or HTTP 503 when unreachable."""
    if not DB_URL:
        return None
    try:
        return get_pool(DB_URL).getconn()
    except Exception as exc:
        from fastapi import HTTPException

        logger.warning("Database connection unavailable (%s)", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Database is temporarily unavailable") from exc


def release_db_conn(conn, close=False):
    try:
        release_connection(conn, discard=close)
    except Exception:
        logger.warning("Unable to return a database connection to the worker pool")


@contextmanager
def get_db_connection():
    """Context manager to reliably check out and return Postgres connections."""
    conn = get_db_conn()
    try:
        yield conn
    finally:
        if conn:
            release_db_conn(conn)
