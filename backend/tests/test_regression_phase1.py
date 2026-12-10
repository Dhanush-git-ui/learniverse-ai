"""
Regression test suite for Phase 1 Critical Engineering Remediation.
Verifies fixes for:
1. SQLite concurrency (thread-safety, schema init once, timeouts).
2. Code execution semaphore leak prevention and /api/code/execute-raw bounding.
3. Health check gracefully degrades with HTTP 200 on missing ChromaDB / external dependencies.
4. CDC HITAM background webhook suppression in development mode.
5. PostgreSQL pool exhaustion bounded retry and 503 error handling.
"""
import os
import sys
import asyncio
import sqlite3
import threading
import unittest
from unittest.mock import MagicMock, patch

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from fastapi import HTTPException
from modules.identity.auth import verify_api_key
from fastapi.testclient import TestClient
from modules.assessment import db as assessment_db


class TestRegressionPhase1(unittest.TestCase):
    def test_sqlite_schema_initialized_once_and_thread_safe(self):
        """Verifies that _init_sqlite_db is guarded and multiple calls do not re-run DDL."""
        from modules.assessment import api as assessment_api
        
        original_flag = assessment_db._sqlite_schema_initialized
        try:
            assessment_db._sqlite_schema_initialized = True
            with patch.object(assessment_db, "_init_sqlite_db") as mock_init:
                with patch.object(assessment_db, "_get_pool", return_value=None), \
                     patch.object(assessment_api.settings, "IS_DEV", True):
                    cursor_gen = assessment_db.get_db_cursor()
                    cur = next(cursor_gen)
                    cur.close()
                    mock_init.assert_not_called()
        finally:
            assessment_db._sqlite_schema_initialized = original_flag

    def test_sqlite_concurrent_thread_access_no_programming_error(self):
        """Multiple threads acquiring SQLite cursors concurrently must not raise ProgrammingError."""
        from modules.assessment import api as assessment_api

        errors = []

        def worker():
            try:
                cursor_gen = assessment_db.get_db_cursor()
                cur = next(cursor_gen)
                cur.execute("SELECT 1 AS val")
                row = cur.fetchone()
                assert row["val"] == 1
                try:
                    next(cursor_gen)
                except StopIteration:
                    pass
            except Exception as e:
                errors.append(e)

        threads = [threading.Thread(target=worker) for _ in range(10)]
        with patch.object(assessment_db, "_get_pool", return_value=None), \
             patch.object(assessment_api.settings, "IS_DEV", True):
            for t in threads:
                t.start()
            for t in threads:
                t.join()

        self.assertEqual(len(errors), 0, f"Concurrent SQLite access failed with: {errors}")

    def test_code_run_semaphore_timeout_does_not_leak_capacity(self):
        """When semaphore acquire times out, sem.release() must NOT be called (preventing capacity leak)."""
        import app
        
        sem = MagicMock()
        sem.release = MagicMock()

        app.app.dependency_overrides[verify_api_key] = lambda: "test_user"
        try:
            with patch("modules.practice.code_routes.get_code_execution_semaphore", return_value=sem):
                client = TestClient(app.app)
                with patch("modules.practice.code_routes.asyncio.wait_for", side_effect=asyncio.TimeoutError):
                    response = client.post(
                        "/api/code/run",
                        json={
                            "code": "print('hello')",
                            "language": "python",
                            "problemId": "free_run"
                        },
                    )
                    self.assertEqual(response.status_code, 429)
        finally:
            app.app.dependency_overrides.clear()
        
        # Verify sem.release was not called when acquire timed out
        sem.release.assert_not_called()

    def test_code_execute_raw_is_bounded_by_semaphore(self):
        """execute_raw_code must acquire the semaphore and return 429 on timeout."""
        import app
        
        sem = MagicMock()
        sem.release = MagicMock()

        app.app.dependency_overrides[verify_api_key] = lambda: "test_user"
        try:
            with patch("modules.practice.code_routes.get_code_execution_semaphore", return_value=sem):
                client = TestClient(app.app)
                with patch("modules.practice.code_routes.asyncio.wait_for", side_effect=asyncio.TimeoutError):
                    response = client.post(
                        "/api/code/execute-raw",
                        json={"language": "python", "files": [{"name": "main.py", "content": "print(1)"}]},
                        headers={"Authorization": "Bearer test"}
                    )
                    self.assertEqual(response.status_code, 429)
                    data = response.json()
                    self.assertIn("queue is full", data.get("run", {}).get("stderr", ""))
        finally:
            app.app.dependency_overrides.clear()

        sem.release.assert_not_called()

    def test_health_check_returns_200_when_chromadb_missing(self):
        """Health check liveness probe must return HTTP 200 even when ChromaDB is not configured."""
        import app
        client = TestClient(app.app)
        
        with patch("services.ai_tutor.rag.retriever.get_chroma_collection", side_effect=Exception("ChromaDB collection missing")):
            response = client.get("/health")
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertEqual(data["checks"]["chromadb"], "not_configured")
            self.assertIn(data["status"], ["healthy", "degraded"])

    def test_cdc_sync_skipped_in_dev_mode_without_webhook_url(self):
        """Background push to CDC HITAM must skip outbound HTTP requests in dev mode when webhook URL is blank."""
        from modules.college_sync.cdc import dispatch_to_cdc_hitam_sync
        from config import settings

        with patch.object(settings, "IS_DEV", True), \
             patch.object(settings, "CDC_HITAM_WEBHOOK_URL", ""), \
             patch("requests.post") as mock_post:
            dispatch_to_cdc_hitam_sync({"roll_number": "TEST01", "percentage": 80.0})
            mock_post.assert_not_called()

    def test_pg_pool_exhaustion_bounded_retry(self):
        """A busy pool retries until the configured acquisition deadline."""
        from modules.assessment.api import _get_live_conn, settings
        from psycopg2.pool import PoolError

        pool = MagicMock()
        pool.getconn.side_effect = PoolError("pool exhausted")
        with patch.object(settings, "DB_POOL_ACQUIRE_TIMEOUT", 0.1), \
             patch("modules.assessment.api._time.monotonic", side_effect=[0, 0, 0.05, 0.1]), \
             patch("modules.assessment.api._time.sleep") as mock_sleep:
            with self.assertRaises(HTTPException) as raised:
                _get_live_conn(pool, max_retries=3)
            self.assertEqual(raised.exception.status_code, 503)
            self.assertEqual(raised.exception.headers, {"Retry-After": "1"})
            self.assertEqual(pool.getconn.call_count, 3)
            self.assertEqual(mock_sleep.call_count, 2)

    def test_pg_pool_waits_for_a_connection_after_three_busy_polls(self):
        from modules.assessment import api
        from psycopg2.pool import PoolError

        pool = MagicMock()
        conn = MagicMock(closed=0)
        pool.getconn.side_effect = [PoolError("pool exhausted")] * 3 + [conn]
        with patch.object(api.settings, "DB_POOL_ACQUIRE_TIMEOUT", 1), \
             patch.object(api._time, "monotonic", side_effect=[0, 0, 0.05, 0.1]), \
             patch.object(api._time, "sleep"):
            self.assertIs(assessment_db._get_live_conn(pool), conn)

    def test_pg_expected_conflict_returns_healthy_connection(self):
        from contextlib import contextmanager
        from modules.assessment import api

        pool = MagicMock()
        conn = MagicMock(closed=0)
        with patch.object(assessment_db, "_get_pool", return_value=pool), \
             patch.object(assessment_db, "_get_live_conn", return_value=conn), \
             self.assertRaises(HTTPException):
            with contextmanager(assessment_db.get_db_cursor)():
                raise HTTPException(409, "A newer draft was saved")
        conn.rollback.assert_called_once()
        pool.putconn.assert_called_once_with(conn, close=False)


if __name__ == "__main__":
    unittest.main()
