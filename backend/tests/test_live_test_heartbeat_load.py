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


def test_postgres_tables_are_created_once_per_worker(monkeypatch):
    monkeypatch.setattr(multi_tenant_service, "_postgres_tables_ready", False)
    first, second = _RecordingCursor(), _RecordingCursor()
    multi_tenant_service.init_multi_tenant_tables(first)
    multi_tenant_service.init_multi_tenant_tables(second)
    assert any("CREATE TABLE" in sql for sql in first.statements)
    assert second.statements == []


def test_heartbeat_reads_only_the_columns_it_needs():
    cursor = _RecordingCursor()
    attempts._find_assessment_session(
        cursor, attempt_id="00000000-0000-0000-0000-000000000001", fields=attempts.HEARTBEAT_FIELDS
    )
    (sql,) = cursor.statements
    assert "questions" not in sql and "answers" not in sql and "*" not in sql
    assert sql.endswith("FOR UPDATE")
