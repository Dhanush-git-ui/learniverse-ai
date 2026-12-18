"""The live-test heartbeat must stay light: no per-call DDL and no questions JSON."""
from modules.assessment import attempts, multi_tenant_service
from modules.assessment.db import PostgresCursorAdapter


class _RecordingCursor(PostgresCursorAdapter):
    def __init__(self):
        self.statements = []

    def execute(self, query, params=None):
        self.statements.append(" ".join(query.split()))

    def fetchone(self):
        return None


class _FakeConn:
    closed = 0

    def __init__(self, fail=False):
        self.statements, self.commits, self.fail = [], 0, fail

    def cursor(self):
        conn = self

        class _Cur:
            def execute(self, query, params=None):
                if conn.fail:
                    raise RuntimeError("database down")
                conn.statements.append(" ".join(query.split()))

            def close(self):
                pass

        return _Cur()

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass


class _FakePool:
    def __init__(self, conn):
        self.conn, self.returned = conn, 0

    def getconn(self):
        return self.conn

    def putconn(self, conn, close=False):
        self.returned += 1


def _use_pool(monkeypatch, conn):
    from modules.assessment import db as assessment_db

    pool = _FakePool(conn)
    monkeypatch.setattr(assessment_db, "_get_pool", lambda: pool)
    monkeypatch.setattr(assessment_db, "_get_live_conn", lambda p: p.getconn())
    return pool


def test_postgres_tables_are_committed_once_per_worker(monkeypatch):
    monkeypatch.setattr(multi_tenant_service, "_postgres_tables_ready", False)
    conn = _FakeConn()
    pool = _use_pool(monkeypatch, conn)
    first, second = _RecordingCursor(), _RecordingCursor()
    multi_tenant_service.init_multi_tenant_tables(first)
    multi_tenant_service.init_multi_tenant_tables(second)
    # DDL ran and committed on its own connection, never inside the request transaction.
    assert any("CREATE TABLE" in sql for sql in conn.statements)
    assert any("idx_test_rosters_test_roll" in sql for sql in conn.statements)
    assert conn.commits == 2 and pool.returned == 1
    assert first.statements == [] and second.statements == []


def test_failed_setup_is_not_remembered(monkeypatch):
    monkeypatch.setattr(multi_tenant_service, "_postgres_tables_ready", False)
    _use_pool(monkeypatch, _FakeConn(fail=True))
    request = _RecordingCursor()
    multi_tenant_service.init_multi_tenant_tables(request)
    # Falls back to creating the tables in the request's own transaction, as before.
    assert any("CREATE TABLE" in sql for sql in request.statements)
    assert multi_tenant_service._postgres_tables_ready is False


def test_heartbeat_reads_only_the_columns_it_needs():
    cursor = _RecordingCursor()
    attempts._find_assessment_session(
        cursor, attempt_id="00000000-0000-0000-0000-000000000001", fields=attempts.HEARTBEAT_FIELDS
    )
    (sql,) = cursor.statements
    assert "questions" not in sql and "answers" not in sql and "*" not in sql
    assert sql.endswith("FOR UPDATE")


def test_busy_index_lock_does_not_block_readiness(monkeypatch):
    monkeypatch.setattr(multi_tenant_service, "_postgres_tables_ready", False)

    class _IndexBusyConn(_FakeConn):
        def cursor(self):
            inner = super().cursor()
            conn = self

            class _Cur:
                def execute(self, query, params=None):
                    if "CREATE INDEX" in query:
                        raise RuntimeError("canceling statement due to lock timeout")
                    inner.execute(query, params)

                def close(self):
                    pass

            return _Cur()

    conn = _IndexBusyConn()
    _use_pool(monkeypatch, conn)
    request = _RecordingCursor()
    multi_tenant_service.init_multi_tenant_tables(request)
    assert multi_tenant_service._postgres_tables_ready is True
    assert any("lock_timeout" in sql for sql in conn.statements)
    assert request.statements == []
