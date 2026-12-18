import os
import sqlite3
import sys
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from unittest.mock import MagicMock, patch

# Ensure backend directory is in sys.path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from fastapi.testclient import TestClient
from app import app
from rate_limiter import get_rate_limit_key
from db_pool import get_db_connection
from modules.identity.auth import User
from auth_fixtures import create_test_access_token as create_access_token, synthetic_principal
from modules.identity.router import verify_google_id_token, is_admin_email, verify_admin_password
from fastapi import HTTPException
from modules.assessment.api import (
    AutoSaveRequest,
    HeartbeatRequest,
    SQLiteCursorAdapter,
    SubmitTestRequest,
    _assert_candidate_identity,
    _assert_session_owner,
    _score_coding_submission,
    auto_save,
    candidate_heartbeat,
    ensure_schema,
    get_session_analytics,
    get_db_cursor,
    lookup_student,
    submit_test,
)
from modules.college_sync.cdc import _fetch_submission_from_sources, dispatch_to_cdc_hitam_sync, save_to_bulk_test_table, trigger_manual_cdc_sync
from modules.assessment import api as assessment_api
from modules.assessment import multi_tenant_service
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db


class TestPostgresDeployability(unittest.TestCase):
    @unittest.skipUnless(
        os.environ.get("TEST_POSTGRES_URL") and os.environ.get("RUN_POSTGRES_INTEGRATION") == "1",
        "PostgreSQL integration test is not explicitly enabled",
    )
    def test_production_postgres_commit_and_rollback(self):
        """A synthetic write persists on commit and disappears after rollback."""
        table = f"deployability_smoke_{uuid4().hex}"
        url = os.environ["TEST_POSTGRES_URL"]
        from test_db_reliability import assert_isolated_postgres_target
        assert_isolated_postgres_target(url, os.environ.get("DATABASE_URL", ""))
        with patch("modules.assessment.api.settings.IS_DEV", False), \
             patch("modules.assessment.db.DB_URL", url), \
             patch("modules.assessment.db._db_pool", None):
            try:
                ensure_schema()

                cursor_gen = get_db_cursor()
                cursor = next(cursor_gen)
                cursor.execute(f"CREATE TABLE {table} (test_id TEXT PRIMARY KEY, value TEXT NOT NULL)")
                cursor.execute(f"INSERT INTO {table} (test_id, value) VALUES (%s, %s)", ("committed", "visible"))
                with self.assertRaises(StopIteration):
                    next(cursor_gen)

                cursor_gen = get_db_cursor()
                cursor = next(cursor_gen)
                cursor.execute(f"SELECT value FROM {table} WHERE test_id = %s", ("committed",))
                self.assertEqual(cursor.fetchone()["value"], "visible")
                with self.assertRaises(StopIteration):
                    next(cursor_gen)

                cursor_gen = get_db_cursor()
                cursor = next(cursor_gen)
                cursor.execute(f"INSERT INTO {table} (test_id, value) VALUES (%s, %s)", ("rolled-back", "hidden"))
                with self.assertRaisesRegex(RuntimeError, "synthetic rollback"):
                    cursor_gen.throw(RuntimeError("synthetic rollback"))

                cursor_gen = get_db_cursor()
                cursor = next(cursor_gen)
                cursor.execute(f"SELECT COUNT(*) AS count FROM {table} WHERE test_id = %s", ("rolled-back",))
                self.assertEqual(cursor.fetchone()["count"], 0)
                with self.assertRaises(StopIteration):
                    next(cursor_gen)
            finally:
                pool = assessment_db._db_pool
                if pool:
                    conn = pool.getconn()
                    try:
                        cur = conn.cursor()
                        cur.execute(f"DROP TABLE IF EXISTS {table}")
                        conn.commit()
                        cur.close()
                    finally:
                        pool.putconn(conn)
                        pool.closeall()
                        assessment_db._db_pool = None

class TestSecurityAuditRemediation(unittest.TestCase):
    def setUp(self):
        app.dependency_overrides[get_db_cursor] = lambda: MagicMock()
        if getattr(app.state, "limiter", None) is not None:
            app.state.limiter.reset()
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()

    def test_missing_api_key_rejected(self):
        """Calling protected endpoints without credentials must return 401."""
        response = self.client.post("/api/chat", json={"message": "hello", "topic": "Array", "history": []})
        self.assertEqual(response.status_code, 401)
        self.assertIn("detail", response.json())

    def test_invalid_api_key_rejected(self):
        """Calling protected endpoints with an invalid API key must return 401."""
        response = self.client.post(
            "/api/chat",
            headers={"X-API-Key": "completely-invalid-attacker-key"},
            json={"message": "hello", "topic": "Array", "history": []}
        )
        self.assertEqual(response.status_code, 401)

    def test_bearer_jwt_authentication(self):
        """Endpoints accept valid signed Bearer JWT token."""
        token = create_access_token(user_id="22E51A0501", email="student@hitam.org", role="student")
        
        with patch("services.ai_tutor.rag.rag_pipeline.run_rag_pipeline") as mock_pipeline:
            mock_pipeline.return_value = {
                "teacher_answer": "Valid explanation.",
                "peer_answer": "Peer notes.",
                "sources": []
            }
            response = self.client.post(
                "/api/chat",
                headers={"Authorization": f"Bearer {token}"},
                json={"message": "What is an array?", "topic": "Array", "history": []}
            )
            self.assertEqual(response.status_code, 200)

    def test_rate_limit_key_extracts_token_sub(self):
        """Authenticated requests are keyed by user sub, preventing header spoofing."""
        token = create_access_token(user_id="TEST_STUDENT_42")
        mock_req = MagicMock()
        mock_req.headers = {
            "authorization": f"Bearer {token}",
            "x-forwarded-for": "198.51.100.1",
            "x-roll-number": "SPOOFED_ROLL"
        }
        mock_req.client.host = "10.0.0.1"

        key = get_rate_limit_key(mock_req)
        self.assertEqual(key, f"user:{synthetic_principal('TEST_STUDENT_42')}")

    def test_rate_limit_key_ignores_roll_number_header(self):
        """Spoofed identity and forwarding headers cannot reset an IP bucket."""
        mock_req = MagicMock()
        mock_req.headers = {
            "x-roll-number": "RANDOM_ATTACKER_ROLL_999",
            "x-forwarded-for": "203.0.113.195",
            "cf-connecting-ip": "198.51.100.80",
        }
        mock_req.client.host = "10.0.0.1"

        key = get_rate_limit_key(mock_req)
        self.assertEqual(key, "10.0.0.1")

    def test_db_connection_context_manager_leak_free(self):
        """get_db_connection must always release connection even on exceptions."""
        with patch("db_pool.get_db_conn") as mock_get, patch("db_pool.release_db_conn") as mock_rel:
            dummy_conn = MagicMock()
            mock_get.return_value = dummy_conn

            try:
                with get_db_connection() as conn:
                    self.assertEqual(conn, dummy_conn)
                    raise RuntimeError("Simulated unhandled exception during query execution")
            except RuntimeError:
                pass

            # Verify connection was reliably returned to pool
            mock_rel.assert_called_once_with(dummy_conn)

    def test_admin_login_fails_closed_without_configured_credentials(self):
        with patch.dict(os.environ, {
            "ADMIN_EMAILS": "",
            "ADMIN_USERNAMES": "",
            "ADMIN_PASSWORD_HASH": "",
        }, clear=False):
            response = self.client.post(
                "/api/auth/admin-login",
                json={"username": "admin2026", "password": "admin2026"},
            )
            self.assertEqual(response.status_code, 401)
            self.assertFalse(verify_admin_password("admin2026"))

    def test_general_login_does_not_elevate_hardcoded_admin_alias(self):
        with patch.dict(os.environ, {
            "ADMIN_EMAILS": "",
            "ADMIN_USERNAMES": "",
            "ADMIN_PASSWORD_HASH": "",
        }, clear=False):
            response = self.client.post(
                "/api/auth/hitam-login",
                json={"identifier": "admin2026"},
            )
            self.assertEqual(response.status_code, 401)

    def test_roll_number_cannot_authenticate_an_arbitrary_student(self):
        response = self.client.post(
            "/api/auth/hitam-login",
            json={"identifier": "24E51A0501"},
        )
        self.assertEqual(response.status_code, 401)

    def test_google_login_requires_exact_roster_email(self):
        claims = {"iss": "https://accounts.google.com", "email": "student@example.org", "email_verified": True, "sub": "google-sub-1"}
        with patch("modules.identity.router.GOOGLE_CLIENT_IDS", ["configured-test-client"]), \
             patch("modules.identity.router.id_token.verify_oauth2_token", return_value=claims), \
             patch("modules.identity.router._verified_student_for_email", return_value=None):
            response = self.client.post("/api/auth/google-login", json={"credential": "verified-token"})
        self.assertEqual(response.status_code, 403)

    def test_enrolled_google_identity_has_separate_principal_and_roster_roll(self):
        from modules.identity.store import StudentPrincipal

        claims = {"iss": "https://accounts.google.com", "email": "student@example.org", "email_verified": True, "sub": "google-sub-1"}
        record = {"roll_number": "24E51A0501", "name": "Synthetic Student", "branch": "CSE", "google_subject": "google-sub-1"}
        principal = StudentPrincipal(synthetic_principal("24E51A0501"), "24E51A0501")
        with patch("modules.identity.router.GOOGLE_CLIENT_IDS", ["configured-test-client"]), \
             patch("modules.identity.router.id_token.verify_oauth2_token", return_value=claims), \
             patch("modules.identity.router._verified_student_for_email", return_value=record), \
             patch("modules.identity.router.resolve_student_principal", return_value=principal):
            response = self.client.post("/api/auth/google-login", json={"credential": "verified-token"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["id"], principal.id)
        self.assertEqual(response.json()["student"]["roll_number"], principal.record_key)

    def test_verified_hitam_domain_google_identity_grants_student_access_without_roster(self):
        from modules.identity.store import StudentPrincipal

        claims = {"iss": "https://accounts.google.com", "email": "24e51a0501@hitam.org", "email_verified": True, "sub": "google-sub-hitam-1"}
        principal = StudentPrincipal(synthetic_principal("unrostered"), "LU" + "A" * 32)
        with patch("modules.identity.router.GOOGLE_CLIENT_IDS", ["configured-test-client"]), \
             patch("modules.identity.router.id_token.verify_oauth2_token", return_value=claims), \
             patch("modules.identity.router._verified_student_for_email", return_value=None), \
             patch("modules.identity.router.resolve_student_principal", return_value=principal) as resolve, \
             patch.dict(os.environ, {"ADMIN_EMAILS": "admin@example.org"}, clear=False):
            response = self.client.post("/api/auth/google-hitam-login", json={"token": "verified-token"})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["user"]["role"], "student")
        self.assertEqual(body["user"]["id"], principal.id)
        self.assertEqual(body["student"]["roll_number"], principal.record_key)
        self.assertIsNone(resolve.call_args.kwargs["roster_roll"])
        self.assertFalse(body["student"]["is_admin"])

    def test_forged_google_token_is_rejected(self):
        with patch("modules.identity.router.GOOGLE_CLIENT_IDS", ["configured-test-client"]), \
             patch("modules.identity.router.id_token.verify_oauth2_token", side_effect=ValueError("invalid token")):
            with self.assertRaises(HTTPException) as raised:
                verify_google_id_token("header.eyJlbWFpbCI6ImFkbWluQGV4YW1wbGUuY29tIn0.signature")
        self.assertEqual(raised.exception.status_code, 401)

    def test_google_config_endpoint_returns_configured_client_id(self):
        with patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "public-client-123.apps.googleusercontent.com"}):
            response = self.client.get("/api/auth/google-config")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"client_id": "public-client-123.apps.googleusercontent.com"})

    def test_google_login_rejects_unverified_account_email(self):
        verified_claims = {
            "email": "admin@example.org",
            "email_verified": False,
            "sub": "google-user-1",
        }
        with patch("modules.identity.router.GOOGLE_CLIENT_IDS", ["configured-test-client"]), \
             patch("modules.identity.router.id_token.verify_oauth2_token", return_value=verified_claims), \
             patch.dict(os.environ, {"ADMIN_EMAILS": "admin@example.org"}, clear=False):
            response = self.client.post(
                "/api/auth/google-login",
                json={"credential": "validly-signed-but-unverified-email"},
            )
        self.assertEqual(response.status_code, 401)

    def test_configured_admin_login_succeeds_with_hash(self):
        with patch("modules.identity.router.verify_admin_password", return_value=True), \
             patch.dict(os.environ, {
                 "ADMIN_EMAILS": "admin@example.org",
                 "ADMIN_USERNAMES": "",
             }, clear=False):
            response = self.client.post(
                "/api/auth/admin-login",
                json={"username": "ADMIN@example.org", "password": "configured-only"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["role"], "admin")

    def test_admin_allowlist_uses_exact_configured_email(self):
        with patch.dict(os.environ, {"ADMIN_EMAILS": "admin@example.org"}, clear=False):
            self.assertTrue(is_admin_email("ADMIN@example.org"))
            self.assertFalse(is_admin_email("attacker+admin@example.org"))

    def test_google_only_admin_can_sign_in_with_verified_google_identity(self):
        email = "careers@hitam.org"
        claims = {"email": email.upper(), "email_verified": True, "sub": "google-careers-admin"}
        with patch.dict(os.environ, {"ADMIN_EMAILS": "", "ADMIN_GOOGLE_ONLY_EMAILS": email}), \
             patch("modules.identity.router.verify_google_id_token", return_value=claims), \
             patch("modules.analytics.service.upsert_user"):
            response = self.client.post("/api/auth/google-hitam-login", json={"token": "test-credential"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["email"], email)
        self.assertEqual(response.json()["user"]["role"], "admin")
        self.assertTrue(response.json()["student"]["is_admin"])

    def test_demo_student_can_sign_in_with_configured_password(self):
        import bcrypt
        demo_hash = bcrypt.hashpw(b"synthetic-demo-password", bcrypt.gensalt(4)).decode()
        with patch.dict(os.environ, {
            "DEMO_STUDENT_USERNAMES": "student@2026",
            "DEMO_STUDENT_PASSWORD_HASH": demo_hash,
        }), patch("modules.analytics.service.upsert_user"):
            wrong = self.client.post("/api/auth/hitam-login",
                                     json={"identifier": "student@2026", "password": "wrong"})
            first = self.client.post("/api/auth/hitam-login",
                                     json={"identifier": "Student@2026", "password": "synthetic-demo-password"})
            second = self.client.post("/api/auth/hitam-login",
                                      json={"identifier": "student@2026", "password": "synthetic-demo-password"})

        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["user"]["role"], "student")
        self.assertFalse(first.json()["student"]["is_admin"])
        self.assertEqual(first.json()["user"]["roll_number"], second.json()["user"]["roll_number"])

    def test_demo_student_login_is_off_when_not_configured(self):
        with patch.dict(os.environ, {"DEMO_STUDENT_USERNAMES": "", "DEMO_STUDENT_PASSWORD_HASH": ""}):
            response = self.client.post("/api/auth/hitam-login",
                                        json={"identifier": "student@2026", "password": "anything"})
        self.assertEqual(response.status_code, 401)

    def test_google_only_admin_cannot_use_either_password_endpoint(self):
        email = "careers@hitam.org"
        with patch.dict(os.environ, {
            "ADMIN_EMAILS": email,
            "ADMIN_USERNAMES": email,
            "ADMIN_GOOGLE_ONLY_EMAILS": email,
        }), patch("modules.identity.router.verify_admin_password", return_value=True) as verify_password:
            for endpoint, field in (("admin-login", "username"), ("hitam-login", "identifier")):
                with self.subTest(endpoint=endpoint):
                    response = self.client.post(
                        f"/api/auth/{endpoint}",
                        json={field: email.upper(), "password": "synthetic-admin-password"},
                    )
                    self.assertEqual(response.status_code, 401)
            verify_password.assert_not_called()

    def test_student_jwt_cannot_access_admin_export(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        response = self.client.get(
            "/api/assessment/admin/export",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(response.status_code, 403)

    def test_student_jwt_cannot_access_cdc_student_results(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        response = self.client.get(
            "/api/cdc/student/STUDENT_1",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(response.status_code, 403)

    def test_jwt_requires_issuer_audience_and_role(self):
        from jose import jwt
        from modules.identity.auth import get_current_user
        import asyncio
        from config import settings
        secret = os.environ.get("API_SECRET_KEY") or settings.API_SECRET_KEY
        malformed = jwt.encode({"sub": "STUDENT_1", "role": "admin", "exp": 4102444800}, secret, algorithm="HS256")
        class Credentials:
            credentials = malformed
        with self.assertRaises(HTTPException):
            asyncio.run(get_current_user(Credentials()))

    def test_student_jwt_cannot_reset_another_candidate(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        response = self.client.post(
            "/api/assessment/reset",
            headers={"Authorization": f"Bearer {token}"},
            json={"user_id": "STUDENT_2"},
        )
        self.assertEqual(response.status_code, 403)

    def test_student_cannot_reset_own_attempts_and_legacy_admin_reset_is_retired(self):
        for role, expected_code in (("student", 403), ("admin", 410)):
            with self.subTest(role=role):
                token = create_access_token(user_id="STUDENT_1", role=role)
                with patch.object(assessment_db, "_get_pool") as get_pool:
                    response = self.client.post(
                        "/api/assessment/reset",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"user_id": "STUDENT_1"},
                    )
                self.assertEqual(response.status_code, expected_code)
                get_pool.assert_not_called()

    def test_admin_reset_preserves_other_sessions_and_completed_results(self):
        with closing(sqlite3.connect(":memory:")) as conn:
            db = SQLiteCursorAdapter(conn)
            multi_tenant_service.init_multi_tenant_tables(db)
            conn.execute("CREATE TABLE fixly_test_submissions (session_id TEXT PRIMARY KEY)")
            conn.execute("CREATE TABLE test_sessions (session_id TEXT PRIMARY KEY, answers TEXT)")
            conn.executemany(
                "INSERT INTO test_candidate_sessions (id, test_id, session_id, roll_number, student_name, status) VALUES (?, ?, ?, ?, 'Synthetic', 'in_progress')",
                [("live-1", "a", "first", "STUDENT_1"), ("live-2", "b", "second", "STUDENT_1"),
                 ("live-3", "a", "completed", "STUDENT_1"), ("live-4", "a", "other", "STUDENT_2")],
            )
            conn.executemany("INSERT INTO test_rosters (id, test_id, full_name, roll_number, attempt_status) VALUES (?, ?, 'Synthetic', 'STUDENT_1', 'IN_PROGRESS')", [("a-roster", "a"), ("b-roster", "b")])
            conn.execute("INSERT INTO test_sessions VALUES ('first', 'saved-answer')")
            conn.execute("INSERT INTO fixly_test_submissions VALUES ('completed')")

            for test_id, session_id in (("b", "first"), ("a", "completed")):
                with self.assertRaises(HTTPException) as raised:
                    multi_tenant_service.reset_candidate_session(db, test_id, "STUDENT_1", session_id)
                self.assertEqual(raised.exception.status_code, 409)
            multi_tenant_service.reset_candidate_session(db, "a", "STUDENT_1", "first")

            self.assertEqual(conn.execute("SELECT session_id FROM test_candidate_sessions ORDER BY session_id").fetchall(), [("completed",), ("other",), ("second",)])
            self.assertEqual(conn.execute("SELECT answers FROM test_sessions").fetchall(), [("saved-answer",)])
            self.assertEqual(conn.execute("SELECT session_id FROM fixly_test_submissions").fetchall(), [("completed",)])
            self.assertEqual(conn.execute("SELECT attempt_status FROM test_rosters WHERE test_id = 'b'").fetchone(), ("IN_PROGRESS",))

    def test_empty_production_catalog_does_not_seed_demo_companies(self):
        from unittest.mock import patch

        with patch.dict("os.environ", {"ENV": "production"}):
            with closing(sqlite3.connect(":memory:")) as conn:
                conn.row_factory = sqlite3.Row
                catalog = multi_tenant_service.get_all_tests_catalog(SQLiteCursorAdapter(conn))
                self.assertEqual(catalog["companies"], [])
                self.assertEqual(catalog["counts"]["total_tests"], 0)
                for table in ("startup_companies", "assessment_tests", "test_rosters", "test_questions"):
                    self.assertEqual(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_drive_catalog_and_lookup_use_utc_for_legacy_timestamp_columns(self):
        with closing(sqlite3.connect(":memory:", detect_types=sqlite3.PARSE_DECLTYPES)) as conn:
            conn.row_factory = sqlite3.Row
            db = SQLiteCursorAdapter(conn)
            multi_tenant_service.init_multi_tenant_tables(db)
            conn.execute("INSERT INTO startup_companies (id, name, slug) VALUES ('company', 'Synthetic', 'synthetic')")
            conn.execute("""CREATE TABLE fixly_test_submissions (
                id INTEGER, session_id TEXT, total_marks INTEGER, max_marks INTEGER, percentage REAL,
                status TEXT, submitted_at TIMESTAMP, roll_number TEXT
            )""")
            # The catalog counts each drive's submissions through their sessions, as the live monitor does.
            conn.execute("CREATE TABLE test_sessions (session_id TEXT PRIMARY KEY, test_id TEXT, student_roll_number TEXT)")
            utc_wall_time = datetime.now(timezone.utc).replace(tzinfo=None)
            conn.executemany(
                "INSERT INTO assessment_tests (id, company_id, test_name, role_track, start_time, end_time) "
                "VALUES (?, 'company', ?, 'Engineering', ?, ?)",
                [(drive, drive, str(utc_wall_time + timedelta(hours=start)), str(utc_wall_time + timedelta(hours=end)))
                 for drive, start, end in (("past", -3, -2), ("live", -1, 1), ("next", 2, 3))],
            )
            conn.execute("INSERT INTO test_rosters (id, test_id, full_name, roll_number) VALUES ('roster', 'next', 'Synthetic', 'TEST001')")

            catalog = multi_tenant_service.get_all_tests_catalog(db)
            for category, drive in (("past", "past"), ("ongoing", "live"), ("upcoming", "next")):
                with self.subTest(category=category):
                    item, = catalog[f"{category}_tests"]
                    self.assertEqual(item["id"], drive)
                    self.assertTrue(item["start_time"].endswith("+00:00"))

            result = multi_tenant_service.lookup_candidate_assessment(db, "TEST001", exact_roll=True)
            self.assertEqual(result["test"]["window_state"], "upcoming")
            self.assertGreater(result["test"]["time_until_start_seconds"], 0)

    def test_drive_monitor_and_heartbeat_isolate_shared_candidate(self):
        with closing(sqlite3.connect(":memory:")) as conn:
            conn.row_factory = sqlite3.Row
            db = SQLiteCursorAdapter(conn)
            multi_tenant_service.init_multi_tenant_tables(db)
            conn.execute("CREATE TABLE test_sessions (session_id TEXT PRIMARY KEY, test_id TEXT, student_roll_number TEXT)")
            conn.execute("""CREATE TABLE fixly_test_submissions (
                id INTEGER PRIMARY KEY, session_id TEXT, roll_number TEXT,
                total_marks INTEGER, submitted_at TEXT
            )""")
            conn.executemany(
                "INSERT INTO assessment_tests (id, company_id, test_name, role_track, start_time, end_time) "
                "VALUES (?, 'company', ?, 'Engineering', '2026-01-01', '2026-12-31')",
                [("drive-a", "Drive A"), ("drive-b", "Drive B")],
            )
            conn.executemany(
                "INSERT INTO test_rosters (id, test_id, full_name, roll_number) "
                "VALUES (?, ?, 'Synthetic candidate', 'SHARED001')",
                [("roster-a", "drive-a"), ("roster-b", "drive-b")],
            )
            conn.executemany(
                "INSERT INTO test_sessions VALUES (?, ?, 'SHARED001')",
                [("attempt-a", "drive-a"), ("attempt-b", "placement_assessment_v1")],
            )
            conn.executemany(
                "INSERT INTO fixly_test_submissions VALUES (?, ?, 'SHARED001', ?, ?)",
                [(1, "attempt-a", 11, "2026-04-01"), (2, "attempt-b", 22, "2026-05-01"),
                 (3, "unlinked", 33, "2026-06-01")],
            )

            multi_tenant_service.heartbeat_candidate_session(db, "drive-a", "SHARED001", "Candidate", "attempt-a", 3, 1)
            first_status = conn.execute("SELECT attempt_status FROM test_rosters WHERE id='roster-b'").fetchone()
            self.assertEqual(first_status[0], "NOT_ATTEMPTED")
            multi_tenant_service.heartbeat_candidate_session(db, "drive-b", "SHARED001", "Candidate", "attempt-b", 7, 2)
            multi_tenant_service.heartbeat_candidate_session(db, "drive-b", "SHARED001", "Candidate", "attempt-b", 9, 3)

            self.assertEqual(
                [tuple(row) for row in conn.execute(
                    "SELECT test_id, session_id, current_question_index, violations_count FROM test_candidate_sessions ORDER BY test_id"
                )],
                [("drive-a", "attempt-a", 3, 1), ("drive-b", "attempt-b", 9, 3)],
            )
            for test_id, marks in (("drive-a", 11), ("drive-b", 22)):
                monitor = multi_tenant_service.get_test_live_monitor(db, test_id)
                self.assertEqual([candidate["total_marks"] for candidate in monitor["completed"]], [marks])

            for operation in (
                lambda: multi_tenant_service.get_test_live_monitor(db, "missing-drive"),
                lambda: multi_tenant_service.bulk_assign_to_test(db, "missing-drive", ["OTHER001"]),
            ):
                with self.assertRaises(HTTPException) as denied:
                    operation()
                self.assertEqual(denied.exception.status_code, 404)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM test_rosters").fetchone()[0], 2)

    def test_student_assignment_lookup_requires_the_canonical_roster_roll(self):
        with closing(sqlite3.connect(":memory:")) as conn:
            conn.row_factory = sqlite3.Row
            db = SQLiteCursorAdapter(conn)
            multi_tenant_service.init_multi_tenant_tables(db)
            conn.execute("INSERT INTO assessment_tests (id, company_id, test_name, role_track, start_time, end_time) VALUES ('drive', 'company', 'Synthetic drive', 'Engineering', '2026-01-01', '2026-12-31')")
            conn.execute("INSERT INTO test_rosters (id, test_id, full_name, roll_number) VALUES ('roster', 'drive', 'Other synthetic candidate', 'TESTE0001')")
            user = User(id="TEST0001", email="student@example.org", role="student")
            result = assessment_candidates.lookup_candidate(user.email, user, db)
            self.assertFalse(result["found"])

    def test_candidate_identity_uses_canonical_token_subject_only(self):
        _assert_candidate_identity(
            User(id="STUDENT_1", email="student@example.org", role="student"),
            "STUDENT_1",
        )
        with self.assertRaises(HTTPException) as raised:
            _assert_candidate_identity(
                User(id="STUDENT_1", email="student@example.org", role="student"),
                "student",
            )
        self.assertEqual(raised.exception.status_code, 403)

    def test_candidate_cannot_access_other_session(self):
        with self.assertRaises(HTTPException) as raised:
            _assert_session_owner(
                User(id="STUDENT_1", email="student1@example.org", role="student"),
                {"student_roll_number": "STUDENT_2"},
            )
        self.assertEqual(raised.exception.status_code, 403)

    def test_autosave_does_not_update_foreign_session(self):
        db = MagicMock()
        db.fetchone.return_value = {
            "session_id": "session-2",
            "student_roll_number": "STUDENT_2",
            "status": "started",
        }
        with self.assertRaises(HTTPException) as raised:
            auto_save(
                AutoSaveRequest(attempt_id="session-2", answers={"q1": "B"}),
                User(id="STUDENT_1", email="student1@example.org", role="student"),
                db,
            )
        self.assertEqual(raised.exception.status_code, 403)
        db.execute.assert_called_once()

    def test_submit_rejects_cross_candidate_session(self):
        db = MagicMock()
        db.fetchone.return_value = {
            "session_id": "synthetic-session-2",
            "student_roll_number": "STUDENT_2",
            "status": "started",
        }
        with self.assertRaises(HTTPException) as raised:
            submit_test(
                SubmitTestRequest(attempt_id="synthetic-session-2"),
                MagicMock(),
                User(id="STUDENT_1", email="student1@example.org", role="student"),
                db,
            )
        self.assertEqual(raised.exception.status_code, 403)
        db.execute.assert_called_once()

    def test_analytics_rejects_foreign_session(self):
        db = MagicMock()
        db.fetchone.return_value = {
            "session_id": "synthetic-session-2",
            "student_roll_number": "STUDENT_2",
        }
        with self.assertRaises(HTTPException) as raised:
            get_session_analytics(
                "synthetic-session-2",
                User(id="STUDENT_1", email="student1@example.org", role="student"),
                db,
            )
        self.assertEqual(raised.exception.status_code, 403)
        db.execute.assert_called_once()

    def test_heartbeat_rejects_foreign_candidate_before_service_call(self):
        db = MagicMock()
        request = HeartbeatRequest(roll_number="STUDENT_2", session_id="synthetic-session-2")
        with patch("modules.assessment.api.multi_tenant_service.heartbeat_candidate_session") as heartbeat:
            with self.assertRaises(HTTPException) as raised:
                candidate_heartbeat(
                    request,
                    User(id="STUDENT_1", email="student1@example.org", role="student"),
                    db,
                )
        self.assertEqual(raised.exception.status_code, 403)
        heartbeat.assert_not_called()

    def test_student_cannot_write_client_calculated_direct_score(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        response = self.client.post(
            "/api/assessment/fixly/submit-direct",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "student_name": "Student",
                "roll_number": "STUDENT_1",
                "total_marks": 100,
                "percentage": 100,
            },
        )
        self.assertEqual(response.status_code, 403)

    def test_modified_client_code_scores_cannot_change_authoritative_marks(self):
        result = _score_coding_submission({
            "code": "print('synthetic')",
            "passed_cases": 100,
            "total_cases": 100,
            "score": 100,
            "percentage": 100,
            "status": "accepted",
        })
        self.assertEqual(result, (True, 0, 0, False, 0.0))

    def test_student_lookup_does_not_return_contact_details(self):
        with patch("modules.assessment.candidates._get_roster", return_value=[{
            "roll_number": "STUDENT_1",
            "name": "Student",
            "branch": "CSE",
            "role": "Candidate",
            "email": "student@example.org",
            "phone": "5550100",
        }]):
            user = User(id="STUDENT_1", email="student@example.org", role="student")
            response = lookup_student("STUDENT_1", user)
            self.assertEqual(lookup_student("STUDENT@EXAMPLE.ORG", user), response)
            with self.assertRaises(HTTPException) as raised:
                lookup_student("different@example.org", user)
            self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(set(response["student"]), {"roll_number", "name", "branch", "role"})

    def test_production_database_failure_does_not_fall_back_to_sqlite(self):
        with patch("modules.assessment.api.settings.IS_DEV", False), \
             patch("modules.assessment.db._get_pool", return_value=None), \
             patch("modules.assessment.db._init_sqlite_db") as initialize_sqlite:
            cursor = get_db_cursor()
            with self.assertRaises(HTTPException) as raised:
                next(cursor)
        self.assertEqual(raised.exception.status_code, 503)
        initialize_sqlite.assert_not_called()

    def test_production_schema_initialization_fails_closed_without_postgres(self):
        with patch("modules.assessment.api.settings.IS_DEV", False), \
             patch("modules.assessment.db._get_pool", return_value=None), \
             patch("modules.assessment.db._init_sqlite_db") as initialize_sqlite:
            with self.assertRaisesRegex(RuntimeError, "PostgreSQL database is unavailable"):
                ensure_schema()
        initialize_sqlite.assert_not_called()

    def test_staging_cannot_dispatch_results_to_the_default_cdc_webhook(self):
        with patch("modules.college_sync.cdc.settings.CDC_SYNC_ENABLED", False), \
             patch("modules.college_sync.cdc.settings.IS_DEV", False), \
             patch("requests.post") as outbound:
            dispatch_to_cdc_hitam_sync({"roll_number": "SYNTHETIC001"})
            with self.assertRaises(HTTPException) as disabled:
                trigger_manual_cdc_sync("SYNTHETIC001", MagicMock())
            self.assertEqual(disabled.exception.status_code, 503)
            outbound.assert_not_called()

    def test_cdc_production_read_and_write_do_not_fall_back_to_sqlite(self):
        with patch("modules.college_sync.cdc.settings.IS_DEV", False), \
             patch("modules.college_sync.cdc.settings.DATABASE_URL", None), \
             patch("modules.college_sync.cdc.sqlite3.connect") as sqlite_connect:
            with self.assertRaises(HTTPException) as raised:
                _fetch_submission_from_sources("SYNTHETIC-1")
            self.assertEqual(raised.exception.status_code, 503)
            saved = save_to_bulk_test_table({"roll_number": "SYNTHETIC-1", "percentage": 0})
        self.assertFalse(saved)
        sqlite_connect.assert_not_called()

    def test_student_denied_from_assessment_admin_read_endpoints(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        headers = {"Authorization": f"Bearer {token}"}
        for path in (
            "/api/assessment/admin/sessions",
            "/api/assessment/admin/export",
            "/api/assessment/fixly/submissions",
            "/api/assessment/fixly/export-excel",
            "/api/assessment/admin/tests/test-1/live",
            "/api/assessment/admin/session/session-1",
        ):
            with self.subTest(path=path):
                response = self.client.get(path, headers=headers)
                self.assertEqual(response.status_code, 403)

    def test_student_denied_from_assessment_admin_mutations(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        headers = {"Authorization": f"Bearer {token}"}
        calls = (
            ("/api/assessment/admin/tests", {"company_name": "Synthetic", "test_name": "Synthetic Test", "start_time": "2026-10-15T00:00:00Z", "end_time": "2026-10-16T00:00:00Z"}),
            ("/api/assessment/admin/tests/test-1/candidate-reset", {"roll_number": "STUDENT_2", "session_id": "test-session"}),
            ("/api/assessment/admin/tests/test-1/bulk-assign", {"emails_or_rolls": ["STUDENT_2"]}),
        )
        for path, body in calls:
            with self.subTest(path=path):
                response = self.client.post(path, headers=headers, json=body)
                self.assertEqual(response.status_code, 403)

    def test_student_cannot_query_another_candidate_lookup_or_submit_feedback(self):
        token = create_access_token(user_id="STUDENT_1", email="student@example.org", role="student")
        headers = {"Authorization": f"Bearer {token}"}
        lookup = self.client.get("/api/assessment/lookup-candidate?identifier=STUDENT_2", headers=headers)
        feedback = self.client.post(
            "/api/assessment/feedback",
            headers=headers,
            json={"roll_number": "STUDENT_2", "student_name": "Other", "rating": 5, "comments": "x"},
        )
        self.assertEqual(lookup.status_code, 403)
        self.assertEqual(feedback.status_code, 403)

if __name__ == "__main__":
    unittest.main()
