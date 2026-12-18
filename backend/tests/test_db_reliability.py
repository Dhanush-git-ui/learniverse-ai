"""Database reliability tests; live PostgreSQL cases require explicit test DB opt-in."""
import os
import json
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse
from uuid import uuid4
from datetime import timedelta

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from fastapi import HTTPException
from psycopg2 import IntegrityError
from psycopg2.pool import PoolError
from modules.assessment import attempts as assessment_attempts
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import results as assessment_results
from modules.assessment import schemas as assessment_schemas
from modules.assessment import submit as assessment_submit


class PoolAndCacheUnitTests(unittest.TestCase):
    def test_postgres_target_guard_requires_local_test_database(self):
        self.assertIsNone(assert_isolated_postgres_target(
            "postgresql://test:test@localhost:5432/learniverse_test"
        ))
        for unsafe_url, production_url in (
            ("postgresql://test:test@example.com:5432/learniverse_test", ""),
            ("postgresql://test:test@localhost:5432/learniverse_test?hostaddr=203.0.113.1", ""),
            ("postgresql://user:pass@localhost:5432/learniverse", ""),
            ("postgresql://test:test@localhost:5432/learniverse_test",
             "postgresql://test:test@localhost:5432/learniverse_test"),
        ):
            with self.subTest(url=unsafe_url), self.assertRaises(RuntimeError):
                assert_isolated_postgres_target(unsafe_url, production_url)

    def test_pool_is_singleton_for_a_worker_dsn(self):
        import db_pool

        fake_pool = MagicMock()
        fake_pool.closed = 0
        with patch.object(db_pool, "_pool", None), patch.object(db_pool, "_pool_dsn", None), \
             patch.object(db_pool, "ThreadedConnectionPool", return_value=fake_pool) as factory:
            first = db_pool.get_pool("isolated-test-dsn")
            second = db_pool.get_pool("isolated-test-dsn")
            self.assertIs(first, second)
            factory.assert_called_once()
            self.assertLessEqual(factory.call_args.kwargs["maxconn"], 20)
            db_pool.close_pool()

    def test_pool_exhaustion_does_not_close_shared_pool(self):
        from modules.assessment.api import _get_live_conn

        pool = MagicMock()
        pool.getconn.side_effect = PoolError("pool exhausted")
        with self.assertRaises(HTTPException) as raised:
            _get_live_conn(pool)
        self.assertEqual(raised.exception.status_code, 503)
        pool.closeall.assert_not_called()

    def test_completed_attempt_lookup_skips_lock_and_active_lookup_keeps_lock(self):
        from modules.assessment import api

        attempt_id = str(uuid4())
        cursor = MagicMock()
        db = assessment_db.PostgresCursorAdapter(cursor, MagicMock())
        completed = {"session_id": attempt_id, "status": "completed"}
        cursor.fetchone.return_value = completed

        self.assertEqual(assessment_attempts._find_assessment_session(db, attempt_id=attempt_id, prefer_saved_result=True), completed)
        cursor.execute.assert_called_once()
        self.assertNotIn("FOR UPDATE", cursor.execute.call_args.args[0])

        cursor.execute.reset_mock()
        active = {"session_id": attempt_id, "status": "started"}
        cursor.fetchone.side_effect = [None, active]
        self.assertEqual(assessment_attempts._find_assessment_session(db, attempt_id=attempt_id, prefer_saved_result=True), active)
        self.assertEqual(cursor.execute.call_count, 2)
        self.assertIn("FOR UPDATE", cursor.execute.call_args.args[0])

    def test_postgres_cursor_adapter_leaves_rollback_to_transaction_owner(self):
        """Code-level guard: PostgresCursorAdapter.execute must not roll back.

        This does not exercise transaction semantics; it only pins the contract
        that the transaction owner (get_db_cursor / explicit block) owns rollback.
        """
        from modules.assessment import api

        cursor = MagicMock()
        cursor.execute.side_effect = RuntimeError("synthetic SQL failure")
        connection = MagicMock()
        connection.closed = 0
        db = assessment_db.PostgresCursorAdapter(cursor, connection)

        with self.assertRaises(RuntimeError):
            db.execute("INSERT INTO submission_outbox VALUES (%s)", ("synthetic",))

        cursor.execute.assert_called_once()
        connection.rollback.assert_not_called()

    def test_memory_cache_expires_and_bounds_entry_count(self):
        from utils.cache_manager import MemoryCache

        cache = MemoryCache(max_entries=2)
        with patch("utils.cache_manager.time.time", return_value=10):
            cache.set("short", "value", ttl_seconds=2)
            cache.set("first", 1)
            cache.set("second", 2)
        self.assertIsNone(cache.get("short"))
        self.assertEqual(cache.get("first"), 1)
        cache.set("third", 3)
        self.assertIsNone(cache.get("second"))

    def test_redis_failure_falls_back_to_worker_memory_without_flushdb(self):
        from utils.cache_manager import RedisCache, MemoryCache

        redis_client = MagicMock()
        fallback = MemoryCache()
        cache = RedisCache(redis_client, fallback=fallback)
        redis_client.setex.side_effect = OSError("offline")
        cache.set("topic-a", {"title": "A"}, 60)
        redis_client.get.side_effect = OSError("offline")
        self.assertEqual(cache.get("topic-a"), {"title": "A"})
        cache.clear()
        redis_client.flushdb.assert_not_called()

    def test_redis_startup_outage_keeps_client_for_recovery(self):
        import redis
        from utils.cache_manager import RedisCache, _init_cache
        client = MagicMock()
        client.ping.side_effect = OSError("offline")
        with patch("utils.cache_manager.settings.REDIS_URL", "redis://isolated.invalid"), \
             patch.object(redis, "from_url", return_value=client):
            cache = _init_cache()
        self.assertIsInstance(cache, RedisCache)


POSTGRES_TEST_URL = os.environ.get("TEST_POSTGRES_URL", "")
POSTGRES_TEST_OPT_IN = os.environ.get("RUN_POSTGRES_INTEGRATION", "") == "1"


def assert_isolated_postgres_target(test_url: str, production_url: str = "") -> None:
    """Refuse all non-local/non-test targets before opening a PostgreSQL socket."""
    parsed = urlparse(test_url)
    host = (parsed.hostname or "").casefold()
    database = parsed.path.strip("/").casefold()
    query = {key.casefold(): values for key, values in parse_qs(parsed.query).items()}
    if test_url == production_url:
        raise RuntimeError("TEST_POSTGRES_URL must not equal DATABASE_URL")
    local_hosts = {"localhost", "127.0.0.1", "::1"}
    github_service_alias = host == "postgres" and os.environ.get("GITHUB_ACTIONS") == "true"
    if (
        parsed.scheme not in {"postgres", "postgresql"}
        or (host not in local_hosts and not github_service_alias)
        or "test" not in database
        or any(key in query for key in ("host", "hostaddr", "service"))
    ):
        raise RuntimeError("PostgreSQL integration tests require a local test database")


@unittest.skipUnless(
    POSTGRES_TEST_URL and POSTGRES_TEST_OPT_IN,
    "Set TEST_POSTGRES_URL to an isolated PostgreSQL database and RUN_POSTGRES_INTEGRATION=1",
)
class IsolatedPostgresReliabilityTests(unittest.TestCase):
    """Synthetic data/schema checks; reject production and non-local DB targets."""

    @classmethod
    def setUpClass(cls):
        assert_isolated_postgres_target(POSTGRES_TEST_URL, os.environ.get("DATABASE_URL", ""))
        from db_pool import close_pool

        close_pool()
        from config import settings
        from modules.assessment import api as assessment_api
        with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), patch.object(settings, "IS_DEV", False):
            assessment_db.ensure_schema()
        cls.table = f"codex_reliability_{uuid4().hex}"
        import psycopg2

        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"CREATE TABLE {cls.table} (id INTEGER PRIMARY KEY, value INTEGER NOT NULL, status TEXT NOT NULL)"
                )
            conn.commit()
        finally:
            conn.close()

    @classmethod
    def tearDownClass(cls):
        import psycopg2
        from db_pool import close_pool

        close_pool()
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn.cursor() as cur:
                cur.execute(f"DROP TABLE IF EXISTS {cls.table}")
            conn.commit()
        finally:
            conn.close()
        close_pool()

    def _new_connection(self):
        from db_pool import acquire_connection

        return acquire_connection(POSTGRES_TEST_URL)

    def _release(self, conn, discard=False):
        from db_pool import release_connection

        release_connection(conn, discard=discard)

    def test_pool_reuses_connections_opened_above_its_initial_warm_count(self):
        import db_pool

        db_pool.close_pool()
        try:
            with patch.object(db_pool, "DB_POOL_MIN_CONNS", 1), patch.object(db_pool, "DB_POOL_MAX_CONNS", 2):
                opened = [self._new_connection(), self._new_connection()]
                for conn in opened:
                    self._release(conn)
                reused = [self._new_connection(), self._new_connection()]
                self.assertCountEqual([id(conn) for conn in opened], [id(conn) for conn in reused])
        finally:
            db_pool.close_pool()

    def test_commit_rollback_and_duplicate_constraint(self):
        conn = self._new_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(f"INSERT INTO {self.table} VALUES (1, 1, 'committed')")
            conn.commit()
            with conn.cursor() as cur:
                cur.execute(f"INSERT INTO {self.table} VALUES (2, 2, 'rolled-back')")
            conn.rollback()
            with conn.cursor() as cur:
                cur.execute(f"SELECT COUNT(*) FROM {self.table}")
                self.assertEqual(cur.fetchone()[0], 1)
            with self.assertRaises(IntegrityError):
                with conn.cursor() as cur:
                    cur.execute(f"INSERT INTO {self.table} VALUES (1, 9, 'duplicate')")
            conn.rollback()
            with conn.cursor() as cur:
                cur.execute(f"SELECT value FROM {self.table} WHERE id = 1")
                self.assertEqual(cur.fetchone()[0], 1)
        finally:
            self._release(conn)

    def test_concurrent_writes_and_single_assessment_state_transition(self):
        conn = self._new_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(f"INSERT INTO {self.table} VALUES (10, 0, 'started') ON CONFLICT (id) DO UPDATE SET value=0, status='started'")
            conn.commit()
        finally:
            self._release(conn)

        def increment(_):
            conn = self._new_connection()
            try:
                with conn.cursor() as cur:
                    cur.execute(f"UPDATE {self.table} SET value=value+1 WHERE id=10")
                conn.commit()
            finally:
                self._release(conn)

        with ThreadPoolExecutor(max_workers=8) as executor:
            list(executor.map(increment, range(40)))

        def submit_once(_):
            conn = self._new_connection()
            try:
                with conn.cursor() as cur:
                    cur.execute(f"UPDATE {self.table} SET status='completed' WHERE id=10 AND status='started'")
                    changed = cur.rowcount
                conn.commit()
                return changed
            finally:
                self._release(conn)

        with ThreadPoolExecutor(max_workers=8) as executor:
            transitions = list(executor.map(submit_once, range(8)))
        conn = self._new_connection()
        try:
            with conn.cursor() as cur:
                cur.execute(f"SELECT value, status FROM {self.table} WHERE id=10")
                value, status = cur.fetchone()
            self.assertEqual(value, 40)
            self.assertEqual(status, "completed")
            self.assertEqual(sum(transitions), 1)
        finally:
            self._release(conn)

    def test_reconnect_after_database_closes_a_checked_out_connection(self):
        conn = self._new_connection()
        with conn.cursor() as cur:
            cur.execute("SELECT pg_backend_pid()")
            backend_pid = cur.fetchone()[0]
        import psycopg2
        control = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with control.cursor() as cur:
                cur.execute("SELECT pg_terminate_backend(%s)", (backend_pid,))
                self.assertTrue(cur.fetchone()[0])
            control.commit()
        finally:
            control.close()
        self._release(conn, discard=True)

        recovered = self._new_connection()
        try:
            with recovered.cursor() as cur:
                cur.execute("SELECT 1")
                self.assertEqual(cur.fetchone()[0], 1)
            recovered.commit()
        finally:
            self._release(recovered)

    def _insert_synthetic_assessment(self, session_id=None, roll=None, questions=None):
        import psycopg2

        session_id = session_id or str(uuid4())
        roll = roll or f"PHASE3{uuid4().hex[:8].upper()}"
        question = {
            "id": "synthetic-q1",
            "category": "Aptitude",
            "question_type": "mcq",
            "topic": "Synthetic concurrency test",
            "difficulty": "Easy",
            "question": "Synthetic question for transaction testing",
            "options": ["A", "B", "C", "D"],
            "correct_option": "A",
            "explanation": "Synthetic-only test content",
            "marks": 2,
        }
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO test_sessions
                        (session_id, student_roll_number, student_name, status, questions)
                    VALUES (%s, %s, %s, 'started', %s::jsonb)
                    """,
                    (session_id, roll, "Synthetic Candidate", json.dumps([question] if questions is None else questions)),
                )
            conn.commit()
        finally:
            conn.close()
        return session_id, roll

    def test_assessment_coding_grade_is_persisted_and_used_in_postgres(self):
        from fastapi.testclient import TestClient
        from app import app
        from auth_fixtures import create_test_access_token as create_access_token
        from modules.assessment import api as assessment_api

        question = {
            "id": "synthetic-coding", "category": "Coding", "question_type": "coding",
            "question": "Synthetic coding task", "marks": 5,
            "test_cases": [{"stdin": "sample input", "expected": "42"}],
        }
        roll = f"REC{uuid4().hex[:9].upper()}"
        session, _ = self._insert_synthetic_assessment(roll=roll, questions=[question])
        client = TestClient(app, headers={"Authorization": f"Bearer {create_access_token(roll)}"})
        try:
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_api.coding_grader, "grade_code", return_value=(1, 1)), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True), \
                 patch("modules.college_sync.cdc.dispatch_to_cdc_hitam_sync"):
                graded = client.post("/api/assessment/grade-code", json={
                    "attempt_id": session, "question_id": question["id"],
                    "code": "print(42)", "language": "python",
                })
                self.assertEqual(graded.status_code, 200, graded.text)
                submitted = client.post("/api/assessment/submit", json={"attempt_id": session})
                self.assertEqual(submitted.status_code, 200, submitted.text)
                self.assertEqual(submitted.json()["score"]["coding"], 5)
                self.assertEqual(client.post("/api/assessment/submit", json={"attempt_id": session}).json(),
                                 submitted.json())
        finally:
            self._delete_synthetic_assessment(session)

    def _submit_synthetic_assessment(self, session_id, roll):
        from fastapi import BackgroundTasks, HTTPException
        from modules.identity.auth import User
        from modules.assessment import api as assessment_api

        cursor_generator = assessment_db.get_db_cursor()
        db = next(cursor_generator)
        try:
            result = assessment_submit.submit_test(
                assessment_schemas.SubmitAttemptRequest(
                    attempt_id=session_id,
                    answers={"synthetic-q1": "A"},
                ),
                BackgroundTasks(),
                User(id=roll, role="student"),
                db,
            )
            with self.assertRaises(StopIteration):
                next(cursor_generator)
            return {"status": "success", "result": result}
        except HTTPException as exc:
            try:
                cursor_generator.throw(exc)
            except HTTPException:
                pass
            return {"status": "conflict" if exc.status_code == 409 else "http_error", "code": exc.status_code}
        finally:
            cursor_generator.close()

    def _delete_synthetic_assessment(self, *session_ids):
        import psycopg2

        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn.cursor() as cur:
                for session_id in session_ids:
                    cur.execute("DELETE FROM violations WHERE attempt_id = %s", (session_id,))
                    cur.execute("DELETE FROM question_responses WHERE session_id = %s", (session_id,))
                    cur.execute("DELETE FROM section_results WHERE session_id = %s", (session_id,))
                    cur.execute("DELETE FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
                    cur.execute("DELETE FROM test_sessions WHERE session_id = %s", (session_id,))
            conn.commit()
        finally:
            conn.close()

    def test_concurrent_assessment_submission_route_commits_once(self):
        from unittest.mock import patch
        from threading import Barrier
        from modules.assessment import api as assessment_api

        session_id, roll = self._insert_synthetic_assessment()

        try:
            barrier = Barrier(2)

            def submit(_):
                barrier.wait(timeout=5)
                return self._submit_synthetic_assessment(session_id, roll)

            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True), \
                 ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(submit, range(2)))
            self.assertEqual([result["status"] for result in results], ["success", "success"])
            self.assertEqual(results[0]["result"], results[1]["result"])

            import psycopg2
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT status FROM test_sessions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], "completed")
                    cur.execute("SELECT COUNT(*) FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 1)
                    cur.execute("SELECT COUNT(*) FROM question_responses WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 1)
            finally:
                conn.close()
        finally:
            self._delete_synthetic_assessment(session_id)

    def test_repeated_completed_assessment_submissions_replay_one_result(self):
        from unittest.mock import patch
        from modules.assessment import api as assessment_api

        session_id, roll = self._insert_synthetic_assessment()
        try:
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
                first = self._submit_synthetic_assessment(session_id, roll)
                retries = [self._submit_synthetic_assessment(session_id, roll) for _ in range(3)]

            self.assertTrue(all(result["status"] == "success" for result in [first, *retries]))
            for result in retries:
                self.assertEqual(result["result"], first["result"])

            import psycopg2
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*) FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 1)
            finally:
                conn.close()
        finally:
            self._delete_synthetic_assessment(session_id)

    def test_concurrent_different_assessment_attempts_are_independent(self):
        from unittest.mock import patch
        from threading import Barrier
        from modules.assessment import api as assessment_api

        first_id, first_roll = self._insert_synthetic_assessment()
        second_id, second_roll = self._insert_synthetic_assessment()
        try:
            barrier = Barrier(2)

            def submit(args):
                session_id, roll = args
                barrier.wait(timeout=5)
                return self._submit_synthetic_assessment(session_id, roll)

            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True), \
                 ThreadPoolExecutor(max_workers=2) as executor:
                results = list(executor.map(submit, [(first_id, first_roll), (second_id, second_roll)]))

            self.assertTrue(all(result["status"] == "success" for result in results))
            import psycopg2
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT session_id, COUNT(*) FROM fixly_test_submissions WHERE session_id IN (%s, %s) GROUP BY session_id",
                        (first_id, second_id),
                    )
                    self.assertEqual({row[0]: row[1] for row in cur.fetchall()}, {first_id: 1, second_id: 1})
            finally:
                conn.close()
        finally:
            self._delete_synthetic_assessment(first_id, second_id)

    def test_assessment_persistence_failure_rolls_back_claim_and_partial_rows(self):
        import psycopg2
        from unittest.mock import patch
        from modules.assessment import api as assessment_api

        session_id, roll = self._insert_synthetic_assessment()
        trigger_name = f"codex_fail_submission_{uuid4().hex}"
        function_name = f"{trigger_name}_fn"
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"""
                    CREATE FUNCTION {function_name}() RETURNS trigger LANGUAGE plpgsql AS $$
                    BEGIN
                        IF NEW.session_id = '{session_id}' THEN
                            RAISE EXCEPTION 'synthetic assessment persistence failure';
                        END IF;
                        RETURN NEW;
                    END;
                    $$;
                    """
                )
                cur.execute(
                    f"CREATE TRIGGER {trigger_name} BEFORE INSERT ON fixly_test_submissions "
                    f"FOR EACH ROW EXECUTE FUNCTION {function_name}()"
                )
            conn.commit()
        finally:
            conn.close()

        try:
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
                result = self._submit_synthetic_assessment(session_id, roll)
            self.assertEqual(result, {"status": "http_error", "code": 503})

            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT status FROM test_sessions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], "started")
                    cur.execute("SELECT COUNT(*) FROM section_results WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 0)
                    cur.execute("SELECT COUNT(*) FROM question_responses WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 0)
                    cur.execute("SELECT COUNT(*) FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 0)
            finally:
                conn.close()
        finally:
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute(f"DROP TRIGGER IF EXISTS {trigger_name} ON fixly_test_submissions")
                    cur.execute(f"DROP FUNCTION IF EXISTS {function_name}()")
                conn.commit()
            finally:
                conn.close()
            self._delete_synthetic_assessment(session_id)

    def test_outbox_failure_rolls_back_submission_and_retry_succeeds_once(self):
        """Regression for defect #2.

        An outbox insertion failure must never produce a successful assessment
        submission response. Uses a real PostgreSQL transaction and a BEFORE
        INSERT trigger on submission_outbox; no transaction behavior is mocked.
        """
        import psycopg2
        from unittest.mock import patch
        from modules.assessment import api as assessment_api

        session_id, roll = self._insert_synthetic_assessment()
        trigger_name = f"codex_fail_outbox_{uuid4().hex}"
        function_name = f"{trigger_name}_fn"

        def install_failure_trigger():
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        f"""
                        CREATE OR REPLACE FUNCTION {function_name}() RETURNS trigger
                        LANGUAGE plpgsql AS $$
                        BEGIN
                            IF NEW.session_id = '{session_id}' THEN
                                RAISE EXCEPTION 'synthetic outbox failure';
                            END IF;
                            RETURN NEW;
                        END;
                        $$;
                        """
                    )
                    cur.execute(
                        f"CREATE TRIGGER {trigger_name} BEFORE INSERT ON submission_outbox "
                        f"FOR EACH ROW EXECUTE FUNCTION {function_name}()"
                    )
                conn.commit()
            finally:
                conn.close()

        def drop_failure_trigger():
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute(f"DROP TRIGGER IF EXISTS {trigger_name} ON submission_outbox")
                    cur.execute(f"DROP FUNCTION IF EXISTS {function_name}()")
                conn.commit()
            finally:
                conn.close()

        def count_rows(table):
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute(f"SELECT COUNT(*) FROM {table} WHERE session_id = %s", (session_id,))
                    return cur.fetchone()[0]
            finally:
                conn.close()

        def session_status():
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT status FROM test_sessions WHERE session_id = %s", (session_id,))
                    return cur.fetchone()[0]
            finally:
                conn.close()

        try:
            install_failure_trigger()

            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
                failed = self._submit_synthetic_assessment(session_id, roll)

            # Outbox failure must surface as a retryable error, never success.
            self.assertEqual(failed, {"status": "http_error", "code": 503})
            # Assessment writes must roll back atomically with the outbox insert.
            self.assertEqual(session_status(), "started")
            for table in ("section_results", "question_responses",
                          "fixly_test_submissions", "submission_outbox"):
                self.assertEqual(count_rows(table), 0, table)

            # Clear the transient failure and retry the same submission.
            drop_failure_trigger()
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
                retried = self._submit_synthetic_assessment(session_id, roll)
            self.assertEqual(retried["status"], "success")
            self.assertEqual(session_status(), "completed")
            self.assertEqual(count_rows("fixly_test_submissions"), 1)
            self.assertEqual(count_rows("section_results"), 1)
            self.assertEqual(count_rows("question_responses"), 1)
            self.assertEqual(count_rows("submission_outbox"), 2)  # bulk_test_table + cdc_sync

            # A further submit replays the saved result; no duplicate rows.
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
                replay = self._submit_synthetic_assessment(session_id, roll)
            self.assertEqual(replay["status"], "success")
            self.assertEqual(replay["result"], retried["result"])
            self.assertEqual(count_rows("fixly_test_submissions"), 1)
            self.assertEqual(count_rows("submission_outbox"), 2)
        finally:
            drop_failure_trigger()
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("DELETE FROM submission_outbox WHERE session_id = %s", (session_id,))
                conn.commit()
            finally:
                conn.close()
            self._delete_synthetic_assessment(session_id)

    def test_post_commit_scheduling_failure_still_reports_success(self):
        """A failure after the assessment commit must not be reported as a failure.

        The database writes are real; only the post-commit background scheduler is
        forced to fail, which is the behaviour under test.
        """
        import psycopg2
        from modules.assessment import api as assessment_api

        session_id, roll = self._insert_synthetic_assessment()

        class ExplodingTasks:
            def add_task(self, *args, **kwargs):
                raise RuntimeError("synthetic post-commit scheduling failure")

        cursor_generator = None
        try:
            # DB_URL is consulted when the cursor is acquired, so patch it first.
            with patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL):
                cursor_generator = assessment_db.get_db_cursor()
                db = next(cursor_generator)
                session = assessment_attempts._find_assessment_session(db, attempt_id=session_id)
                self.assertIsNotNone(session)
                result = assessment_submit._finalize_assessment(
                    db,
                    session,
                    assessment_schemas.SubmitAttemptRequest(
                        attempt_id=session_id, answers={"synthetic-q1": "A"},
                    ),
                    ExplodingTasks(),
                    "completed",
                )
            with self.assertRaises(StopIteration):
                next(cursor_generator)
            self.assertEqual(result["status"], "success")

            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT status FROM test_sessions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], "completed")
                    cur.execute("SELECT COUNT(*) FROM fixly_test_submissions WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 1)
                    cur.execute("SELECT COUNT(*) FROM submission_outbox WHERE session_id = %s", (session_id,))
                    self.assertEqual(cur.fetchone()[0], 2)
                    cur.execute("DELETE FROM submission_outbox WHERE session_id = %s", (session_id,))
                conn.commit()
            finally:
                conn.close()
        finally:
            if cursor_generator is not None:
                cursor_generator.close()
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn.cursor() as cur:
                    cur.execute("DELETE FROM submission_outbox WHERE session_id = %s", (session_id,))
                conn.commit()
            finally:
                conn.close()
            self._delete_synthetic_assessment(session_id)

    def test_best_effort_seed_row_failure_keeps_transaction_usable(self):
        """A skipped seed row must not poison the caller's PostgreSQL transaction.

        Exercises multi_tenant_service._best_effort_execute against a real
        PostgreSQL transaction; no transaction behaviour is mocked.
        """
        import psycopg2
        from modules.assessment import api, multi_tenant_service

        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        db = None
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "CREATE TEMP TABLE codex_seed_probe "
                    "(id TEXT PRIMARY KEY, value TEXT NOT NULL)"
                )
            conn.commit()
            db = assessment_db.PostgresCursorAdapter(conn.cursor(), conn)
            self.assertTrue(multi_tenant_service._best_effort_execute(
                db, "INSERT INTO codex_seed_probe (id, value) VALUES (%s, %s)", ("keep-1", "one"),
            ))
            self.assertFalse(multi_tenant_service._best_effort_execute(
                db, "INSERT INTO codex_seed_probe (id, value) VALUES (%s, %s)", ("keep-1", "duplicate"),
            ))
            self.assertTrue(multi_tenant_service._best_effort_execute(
                db, "INSERT INTO codex_seed_probe (id, value) VALUES (%s, %s)", ("keep-2", "two"),
            ))
            db.commit()
            with conn.cursor() as cur:
                cur.execute("SELECT id FROM codex_seed_probe ORDER BY id")
                self.assertEqual([row[0] for row in cur.fetchall()], ["keep-1", "keep-2"])
        finally:
            if db is not None:
                db.close()
            conn.close()

    def _migration_schema(self, duplicate_rows=False):
        import psycopg2
        from psycopg2 import sql

        schema = f"codex_migration_test_{uuid4().hex}"
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        with conn.cursor() as cur:
            cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
            cur.execute(sql.SQL("SET search_path TO {}").format(sql.Identifier(schema)))
            cur.execute("CREATE TABLE fixly_test_submissions (id BIGSERIAL PRIMARY KEY, session_id TEXT)")
            cur.execute("INSERT INTO fixly_test_submissions (session_id) VALUES ('synthetic-session-1')")
            if duplicate_rows:
                cur.execute("INSERT INTO fixly_test_submissions (session_id) VALUES ('synthetic-session-1')")
        conn.commit()
        return conn, schema

    def _drop_migration_schema(self, conn, schema):
        from psycopg2 import sql

        try:
            conn.rollback()
            with conn.cursor() as cur:
                cur.execute("SET search_path TO public")
                cur.execute(sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(schema)))
            conn.commit()
        finally:
            conn.close()

    def test_migration_005_is_idempotent_and_rollback_preserves_rows(self):
        from psycopg2 import IntegrityError

        conn, schema = self._migration_schema()
        migration_path = os.path.join(BACKEND_DIR, "migrations", "005_unique_assessment_submission.sql")
        rollback_path = os.path.join(BACKEND_DIR, "migrations", "005_rollback_unique_assessment_submission.sql")
        try:
            with open(migration_path, encoding="utf-8") as migration_file:
                migration_sql = migration_file.read()
            with open(rollback_path, encoding="utf-8") as rollback_file:
                rollback_sql = rollback_file.read()
            with conn.cursor() as cur:
                cur.execute(migration_sql)
                conn.commit()
                cur.execute(migration_sql)
                conn.commit()
                cur.execute("SELECT to_regclass('idx_fixly_session_once')")
                self.assertIsNotNone(cur.fetchone()[0])
                with self.assertRaises(IntegrityError):
                    cur.execute("INSERT INTO fixly_test_submissions (session_id) VALUES ('synthetic-session-1')")
                conn.rollback()
                cur.execute(rollback_sql)
                conn.commit()
                cur.execute("SELECT COUNT(*) FROM fixly_test_submissions")
                self.assertEqual(cur.fetchone()[0], 1)
                cur.execute("SELECT to_regclass('idx_fixly_session_once')")
                self.assertIsNone(cur.fetchone()[0])
        finally:
            self._drop_migration_schema(conn, schema)

    def test_migration_005_refuses_existing_duplicates_without_deleting_data(self):
        from psycopg2 import DatabaseError

        conn, schema = self._migration_schema(duplicate_rows=True)
        migration_path = os.path.join(BACKEND_DIR, "migrations", "005_unique_assessment_submission.sql")
        try:
            with open(migration_path, encoding="utf-8") as migration_file:
                migration_sql = migration_file.read()
            with conn.cursor() as cur:
                with self.assertRaises(DatabaseError) as raised:
                    cur.execute(migration_sql)
                self.assertIn("duplicate session_id", str(raised.exception).casefold())
                conn.rollback()
                cur.execute("SELECT COUNT(*) FROM fixly_test_submissions")
                self.assertEqual(cur.fetchone()[0], 2)
                cur.execute("SELECT to_regclass('idx_fixly_session_once')")
                self.assertIsNone(cur.fetchone()[0])
        finally:
            self._drop_migration_schema(conn, schema)

    def test_assessment_migrations_install_and_upgrade_without_losing_history(self):
        import psycopg2
        from psycopg2 import sql
        from migrations.run_migration import apply_migrations

        schema = f"codex_recovery_{uuid4().hex}"
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        old_attempt, session = (str(uuid4()) for _ in range(2))
        try:
            with conn, conn.cursor() as cur:
                cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
                cur.execute(sql.SQL("SET search_path TO {}").format(sql.Identifier(schema)))
            self.assertIn("006_assessment_recovery.sql", apply_migrations(conn))
            self.assertEqual(apply_migrations(conn), [])

            with conn, conn.cursor() as cur:
                cur.execute("INSERT INTO test_sessions (session_id, student_roll_number) VALUES (%s, 'SYNTHETIC')", (session,))
                cur.execute("UPDATE test_sessions SET status = 'submitting' WHERE session_id = %s", (session,))
                cur.execute("DROP INDEX idx_violations_attempt_created")
                cur.execute("ALTER TABLE violations RENAME COLUMN created_at TO \"timestamp\"")
                cur.execute("ALTER TABLE violations ALTER COLUMN attempt_id TYPE UUID USING attempt_id::uuid")
                cur.execute("ALTER TABLE violations ADD FOREIGN KEY (attempt_id) REFERENCES attempts(id)")
                cur.execute("ALTER TABLE test_sessions DROP COLUMN deadline_at, DROP COLUMN draft_revision")
                cur.execute("ALTER TABLE test_sessions ALTER COLUMN browser TYPE VARCHAR(100)")
                cur.execute("ALTER TABLE question_responses ALTER COLUMN selected_option TYPE VARCHAR(10)")
                cur.execute("ALTER TABLE fixly_test_submissions DROP COLUMN response_payload")
                cur.execute("DELETE FROM _migrations WHERE filename = '006_assessment_recovery.sql'")
                cur.execute("UPDATE test_sessions SET status = 'completed' WHERE session_id = %s", (session,))
                cur.execute("INSERT INTO attempts (id, user_id) VALUES (%s, 'SYNTHETIC')", (old_attempt,))
                cur.execute(
                    """INSERT INTO violations (attempt_id, type, "timestamp")
                       VALUES (%s, 'fullscreen_exit', '2020-01-02T03:04:05Z')""",
                    (old_attempt,),
                )
                cur.execute(
                    """INSERT INTO fixly_test_submissions
                         (session_id, student_name, roll_number, total_marks, submitted_at)
                       VALUES (%s, 'Synthetic', 'SYNTHETIC', 17, '2020-01-02T03:04:06Z')""",
                    (session,),
                )
            self.assertEqual(apply_migrations(conn), ["006_assessment_recovery.sql"])
            self.assertEqual(apply_migrations(conn), [])
            with conn, conn.cursor() as cur:
                cur.execute("SELECT attempt_id, extract(epoch FROM created_at) FROM violations")
                self.assertEqual(cur.fetchone(), (old_attempt, 1577934245))
                cur.execute("SELECT total_marks, extract(epoch FROM submitted_at), response_payload FROM fixly_test_submissions")
                self.assertEqual(cur.fetchone(), (17, 1577934246, None))
                cur.execute("SELECT status, deadline_at, draft_revision FROM test_sessions WHERE session_id = %s", (session,))
                self.assertEqual(cur.fetchone(), ("completed", None, 0))
                cur.execute("INSERT INTO violations (attempt_id, type) VALUES (%s, 'copy_attempt')", (session,))
        finally:
            self._drop_migration_schema(conn, schema)

    def test_dashboard_migration_aggregates_each_activity_source_once(self):
        import psycopg2
        from psycopg2 import sql
        from migrations.run_migration import apply_migrations

        schema = f"codex_dashboard_{uuid4().hex}"
        conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
        try:
            with conn, conn.cursor() as cur:
                cur.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
                cur.execute(sql.SQL("SET search_path TO {}").format(sql.Identifier(schema)))
            apply_migrations(conn, "003")
            with conn, conn.cursor() as cur:
                cur.execute("INSERT INTO users (id, roll_number) VALUES ('subject', 'DEMO001')")
                cur.execute("""
                    INSERT INTO topic_views (user_id, topic_slug, duration_seconds)
                    VALUES ('subject', 'arrays', 30), ('demo001', 'arrays', 30)
                """)
                cur.execute("""
                    INSERT INTO mcq_attempts (user_id, topic_slug, question_id, is_correct)
                    VALUES ('subject', 'arrays', 'q1', TRUE), ('DEMO001', 'arrays', 'q2', FALSE)
                """)
                cur.execute("""
                    INSERT INTO coding_submissions (user_id, problem_id, verdict, action)
                    VALUES ('subject', 'p1', 'accepted', 'run'), ('DEMO001', 'p2', 'accepted', 'submit')
                """)
                cur.execute("""
                    INSERT INTO top100_progress (user_id, problem_id, status)
                    VALUES ('subject', 'p2', 'solved')
                """)
            self.assertEqual(apply_migrations(conn, "009"), ["009_dashboard_analytics_summary.sql"])
            self.assertEqual(apply_migrations(conn, "009"), [])
            with conn, conn.cursor() as cur:
                cur.execute("""
                    SELECT topics_viewed, total_study_seconds, mcq_topics_attempted, mcq_attempts,
                           mcq_accuracy_pct, coding_solved, coding_submissions, top100_solved
                    FROM v_student_dashboard WHERE user_id = 'subject'
                """)
                self.assertEqual(cur.fetchone(), (1, 60, 1, 2, 50, 1, 1, 1))
        finally:
            self._drop_migration_schema(conn, schema)

    def test_assessment_result_matches_student_and_admin_dashboards(self):
        from fastapi.testclient import TestClient
        import psycopg2
        from app import app
        from auth_fixtures import create_test_access_token as create_access_token
        from modules.assessment import api as assessment_api

        roll = f"REC{uuid4().hex[:9].upper()}"
        session, _ = self._insert_synthetic_assessment(roll=roll)
        student = {"Authorization": f"Bearer {create_access_token(roll)}"}
        admin = {"Authorization": f"Bearer {create_access_token('SYNTHETIC_ADMIN', role='admin')}"}
        try:
            with patch("db_pool.DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_db, "DB_URL", POSTGRES_TEST_URL), \
                 patch.object(assessment_candidates, "_get_roster", return_value=[]), \
                 patch.object(assessment_results, "_save_submission_file_backup"), \
                 patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True), \
                 patch("modules.college_sync.cdc.dispatch_to_cdc_hitam_sync"), \
                 patch("modules.assessment.rules.SAME_INTERRUPTION", timedelta(seconds=-1)):
                # Every signal counts on its own here, so five of them end the attempt.
                client = TestClient(app)
                readiness = client.get("/readiness")
                self.assertEqual(readiness.status_code, 200, readiness.text)
                saved = client.post("/api/assessment/autosave", headers=student, json={
                    "attempt_id": session, "draft_revision": 0, "answers": {"synthetic-q1": "A"},
                })
                self.assertEqual(saved.status_code, 200, saved.text)
                restored = client.post("/api/assessment/resume", headers=student, json={
                    "attempt_id": session, "user_id": roll,
                })
                self.assertEqual(restored.status_code, 200, restored.text)
                self.assertEqual(restored.json()["saved_answers"], {"synthetic-q1": "A"})
                for event in ("fullscreen_exit", "copy_attempt", "tab_switch", "window_blur", "fullscreen_exit", "tab_switch"):
                    flagged = client.post("/api/assessment/log-violation", headers=student, json={
                        "attempt_id": session, "violation_type": event, "details": "Synthetic",
                    })
                    self.assertEqual(flagged.status_code, 200, flagged.text)
                mcq = client.post("/api/analytics/mcq-attempt", headers=student, json={
                    "topic_slug": "synthetic-topic", "question_id": "synthetic-q2",
                    "selected_answer": "Synthetic answer", "correct_answer": "Synthetic answer", "is_correct": True,
                })
                self.assertEqual(mcq.status_code, 201, mcq.text)
                result = client.post("/api/assessment/submit", headers=student, json={
                    "attempt_id": session, "draft_revision": saved.json()["draft_revision"],
                    "answers": restored.json()["saved_answers"],
                })
                self.assertEqual(result.status_code, 200, result.text)
                self.assertEqual(result.json(), flagged.json()["result"])
                student_view = client.get("/api/analytics/dashboard", headers=student)
                admin_view = client.get(f"/api/analytics/admin/student/{roll}", headers=admin)
                self.assertEqual(student_view.status_code, 200, student_view.text)
                self.assertEqual(admin_view.status_code, 200, admin_view.text)
            placement = student_view.json()["data"]["placement"]
            self.assertEqual(placement, admin_view.json()["data"]["summary"]["placement"])
            self.assertEqual(placement["session_id"], session)
            self.assertEqual(placement["status"], result.json()["assessment_status"])
            self.assertEqual(placement["total_marks"], result.json()["score"]["total"])
            self.assertEqual(placement["percentage"], result.json()["score"]["percentage"])
            self.assertEqual(placement["proctoring_clearance"], "DISQUALIFIED")
            self.assertEqual(placement["violations_count"], 5)
            self.assertEqual(student_view.json()["data"]["recent_mcq_attempts"][0]["selected_answer"], "Synthetic answer")
            self.assertEqual(len(admin_view.json()["data"]["violations"]), 5)
        finally:
            self._delete_synthetic_assessment(session)
            conn = psycopg2.connect(POSTGRES_TEST_URL, connect_timeout=5)
            try:
                with conn, conn.cursor() as cur:
                    cur.execute("DELETE FROM mcq_attempts WHERE user_id = %s", (roll,))
                    cur.execute("DELETE FROM users WHERE id = %s", (roll,))
            finally:
                conn.close()


if __name__ == "__main__":
    unittest.main()
