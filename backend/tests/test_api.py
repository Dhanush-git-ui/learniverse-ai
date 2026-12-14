import asyncio
import sys
import os
import unittest
from unittest.mock import MagicMock, patch

# Ensure backend directory is in sys.path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from fastapi.testclient import TestClient
from app import app
from services.code_runner.engine import execute_code_locally, execute_code_via_judge0
from modules.identity.auth import verify_api_key

class TestAPI(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_home(self):
        """Test the root endpoint."""
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        dist_index = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "..", "dist", "index.html")
        if os.path.isfile(dist_index):
            # When the backend hosts the built app, the root opens the app (LV2-044).
            self.assertIn("text/html", response.headers["content-type"])
        else:
            self.assertEqual(response.json(), {"message": "Learniverse Backend Running"})

    def test_spa_fallback_never_serves_files_outside_dist(self):
        for path in ("/..%2Fbackend%2F.env", "/%2e%2e/backend/config.py", "/..%5Cbackend%5Cconfig.py"):
            response = self.client.get(path)
            self.assertNotIn("API_SECRET_KEY", response.text)
            self.assertNotIn("class Settings", response.text)

    def test_security_headers_and_body_limit(self):
        response = self.client.get("/health/live")
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        self.assertIn("default-src 'none'", response.headers["content-security-policy"])
        too_big = self.client.post("/api/assessment/autosave", content=b"x" * (3 * 1024 * 1024),
                                   headers={"content-type": "application/json"})
        self.assertEqual(too_big.status_code, 413)

    def test_production_readiness_requires_database_configuration(self):
        with patch("db_pool.DB_URL", None), patch("config.settings.IS_DEV", False):
            response = self.client.get("/readiness")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["checks"]["database"], "unconfigured")

    def test_production_readiness_checks_database_connection(self):
        connection = MagicMock()
        with patch("db_pool.DB_URL", "postgresql://synthetic"), \
             patch("config.settings.IS_DEV", False), \
             patch("db_pool.get_db_conn", return_value=connection), \
             patch("db_pool.release_db_conn"):
            response = self.client.get("/readiness")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["checks"]["database"], "ok")
        connection.cursor.return_value.execute.assert_called_once()
        query = connection.cursor.return_value.execute.call_args.args[0]
        for required in ("deadline_at", "draft_revision", "response_payload", "created_at"):
            self.assertIn(required, query)

    @patch("services.ai_tutor.rag.retriever.get_chroma_collection")
    def test_health(self, mock_get_chroma):
        """Test the health check endpoint."""
        from unittest.mock import MagicMock
        mock_col = MagicMock()
        mock_col.count.return_value = 1
        mock_get_chroma.return_value = (None, mock_col)
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with patch("config.settings.GEMINI_API_KEY", "test-key"):
                with patch("config.settings.OPENROUTER_API_KEY", "test-openrouter-key"):
                    response = self.client.get("/health")
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.json().get("status"), "healthy")

    def test_health_degrades_cleanly_without_seeded_chroma_index(self):
        """Health probe should report not_configured quickly without failing when chroma.sqlite3 is absent."""
        import tempfile
        from pathlib import Path
        from services.ai_tutor.rag import retriever as retriever

        with tempfile.TemporaryDirectory() as tmp_dir, \
             patch.object(retriever, "_chroma_client", None), \
             patch.object(retriever, "_dsa_collection", None), \
             patch.object(retriever, "CHROMA_DIR", Path(tmp_dir) / "chroma_db"):
            response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["checks"]["api"], "ok")
        self.assertEqual(body["checks"]["chromadb"], "not_configured")

    def test_coding_grader_parallel_cases_and_compile_short_circuit(self):
        from modules.assessment import coding_grader

        cases = [{"stdin": str(i), "expected": str(i * 2)} for i in range(1, 6)]
        calls = []

        def fake_run(_code, _lang, stdin):
            calls.append(stdin)
            val = int(stdin)
            return {"status_id": 3, "code": 0, "stdout": str(val * 2 if val != 3 else 999)}

        with patch.object(coding_grader, "run_case", side_effect=fake_run):
            passed, total = coding_grader.grade_code("code", "python", cases)
        self.assertEqual((passed, total), (4, 5))
        self.assertEqual(sorted(calls), ["1", "2", "3", "4", "5"])

        compile_calls = []

        def compile_error(_code, _lang, stdin):
            compile_calls.append(stdin)
            return {"status_id": 6, "code": 1, "stdout": ""}

        with patch.object(coding_grader, "run_case", side_effect=compile_error):
            passed, total = coding_grader.grade_code("broken", "cpp", cases)
        self.assertEqual((passed, total), (0, 5))
        self.assertEqual(compile_calls, ["1"])

    def test_judge0_batch_execution_and_telemetry(self):
        import base64
        from services.code_runner.engine import execute_code_batch_via_judge0

        post_resp = MagicMock(status_code=201)
        post_resp.json.return_value = [{"token": "tok-1"}, {"token": "tok-2"}]

        poll_pending = MagicMock(status_code=200)
        poll_pending.json.return_value = {"submissions": [{"status": {"id": 2}}, {"status": {"id": 1}}]}

        poll_done = MagicMock(status_code=200)
        poll_done.json.return_value = {
            "submissions": [
                {
                    "status": {"id": 3},
                    "stdout": base64.b64encode(b"10\n").decode("utf-8"),
                    "time": "0.025",
                    "memory": 2048,
                },
                {
                    "status": {"id": 5},
                    "stdout": None,
                    "time": "5.001",
                    "memory": 4096,
                },
            ]
        }

        with patch.dict(os.environ, {"JUDGE0_URL": "http://127.0.0.1:2358", "JUDGE0_API_KEY": "synthetic-token"}, clear=False), \
             patch("requests.post", return_value=post_resp) as mock_post, \
             patch("requests.get", side_effect=[poll_pending, poll_done]) as mock_get, \
             patch("time.sleep"):
            results = execute_code_batch_via_judge0("python", "print(int(input())*2)", ["5", "99"], assessment=True)

        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["run"]["verdict"], "Accepted")
        self.assertEqual(results[0]["run"]["time_ms"], 25.0)
        self.assertEqual(results[0]["run"]["memory_kb"], 2048)
        self.assertEqual(results[1]["run"]["verdict"], "Time Limit Exceeded")
        self.assertEqual(results[1]["run"]["code"], 124)
        self.assertIn("/submissions/batch", mock_post.call_args.args[0])
        self.assertEqual(mock_get.call_count, 2)

    def test_coding_grader_comparators_verdicts_and_suite_verification(self):
        from modules.assessment import coding_grader

        self.assertTrue(coding_grader.compare_output("1.000000 2.5", "1.0000001 2.4999999", comparator="float_tolerance"))
        self.assertFalse(coding_grader.compare_output("1.0", "1.1", comparator="float_tolerance"))
        self.assertTrue(coding_grader.compare_output("3 1 2", "1 2 3", comparator="unordered_tokens"))
        self.assertTrue(coding_grader.compare_output('[{"a":1},{"b":2}]', '[{"b":2},{"a":1}]', comparator="unordered_json"))

        cases = [{"stdin": "1", "expected": "2"}, {"stdin": "2", "expected": "4"}]
        mle_run = {"status_id": 11, "code": 137, "stderr": "MemoryError", "stdout": "", "time_ms": 12.5, "memory_kb": 65536}
        ok_run = {"status_id": 3, "code": 0, "stderr": "", "stdout": "2\n", "time_ms": 5.0, "memory_kb": 1024}

        with patch.object(coding_grader, "run_cases_batch", return_value=[ok_run, mle_run]):
            detail = coding_grader.grade_code_detailed("code", "python", cases)
        self.assertEqual(detail["passed_cases"], 1)
        self.assertEqual(detail["total_cases"], 2)
        self.assertEqual(detail["verdict"], "Memory Limit Exceeded")
        self.assertEqual(detail["runtime_ms"], 12.5)
        self.assertEqual(detail["memory_kb"], 65536)

        question = {
            "examples": [{"input": "1", "output": "2"}],
            "test_cases": cases,
            "optimal_code": "print(int(input()) * 2)",
        }
        with patch.object(coding_grader, "run_cases_batch", return_value=[ok_run, ok_run, {"status_id": 3, "code": 0, "stdout": "4"}]):
            verified = coding_grader.verify_problem_suite(question, execute_reference=True)
        self.assertTrue(verified["valid"])
        self.assertEqual(verified["verdict"], "Accepted")

    def test_code_submit_reports_real_runtime_memory_and_verdict(self):
        import app as app_module

        cases = [{"stdin": "1", "expected": "2"}, {"stdin": "2", "expected": "4"}]
        runs = [
            {"run": {"stdout": "2", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 14.2, "memory_kb": 3072}},
            {"run": {"stdout": "4", "stderr": "", "code": 0, "verdict": "Accepted", "time_ms": 18.6, "memory_kb": 4096}},
        ]
        app.dependency_overrides[verify_api_key] = lambda: "test_user"
        try:
            with patch("modules.practice.code_routes.get_test_cases_for_problem", return_value=(cases, {}, {})), \
                 patch("services.code_runner.engine.execute_code_via_piston", side_effect=runs), \
                 patch("modules.practice.code_routes.generate_code_review", return_value="clean"):
                res = self.client.post(
                    "/api/code/submit",
                    json={"problemId": "prob_io", "language": "python", "code": "x = int(input()); print(x * 2)"},
                )
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["passed_cases"], 2)
        self.assertEqual(body["verdict"], "Accepted")
        self.assertEqual(body["runtime"], "18.6ms")
        self.assertEqual(body["memory"], "4.0 MB")

    def test_get_topics(self):
        """Test the topics list retrieval endpoint."""
        response = self.client.get("/api/topics")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("categories", data)
        self.assertIn("topics", data)
        self.assertIn("DSA", data["categories"])

    def test_reported_topics_serve_distinct_lessons(self):
        topics = {
            "Hash Tables": "frequencies",
            "Linked Lists": "REVERSE",
            "Dynamic Programming": "climbWays",
            "Greedy Algorithms": "maxCompatible",
            "Complexity Analysis": "countHalvings",
        }
        for topic, example in topics.items():
            with self.subTest(topic=topic):
                response = self.client.get("/api/topic/all-content", params={"topic": topic})
                self.assertEqual(response.status_code, 200)
                lesson = response.json()
                self.assertEqual(lesson["topic"], topic)
                self.assertTrue(lesson["overview"]["when_to_use"])
                self.assertIn(example.lower(), lesson["pseudocode"].lower())
                self.assertTrue(lesson["mcqs"])
                for question in lesson["mcqs"]:
                    self.assertIn(question["answer"], question["options"])
                self.assertTrue(lesson["coding_problems"])
                self.assertTrue(all(problem["examples"] for problem in lesson["coding_problems"]))

    def test_admin_student_analytics_returns_retryable_failure_when_db_is_unavailable(self):
        from modules.analytics.router import admin_list_students
        from fastapi import HTTPException

        for failure in (None, RuntimeError("private connection error")):
            with self.subTest(failure=failure), \
                 patch("modules.analytics.router._require_admin"), \
                 patch("db_pool.get_db_conn", return_value=None, side_effect=failure), \
                 self.assertLogs("learniverse.analytics", level="ERROR"), \
                 self.assertRaises(HTTPException) as error:
                admin_list_students(None)
            self.assertEqual(error.exception.status_code, 503)
            self.assertEqual(error.exception.detail, "Student analytics could not be loaded. Please retry.")

    @patch.dict(os.environ, {"ALLOW_LOCAL_EXECUTION": "false", "ENV": "production"}, clear=False)
    def test_execute_code_locally_disabled(self):
        """Local execution should return a disabled response instead of crashing."""
        result = execute_code_locally("python", "print('hello')", "")
        self.assertEqual(result["run"]["code"], 1)
        self.assertIn("disabled", result["run"]["stderr"].lower())

    @patch.dict(os.environ, {"JUDGE0_URL": "http://127.0.0.1:2358", "JUDGE0_API_KEY": "synthetic-judge0-token"}, clear=False)
    @patch("requests.post")
    def test_self_hosted_judge0_uses_authentication_header(self, mock_post):
        mock_post.return_value.status_code = 201
        mock_post.return_value.json.return_value = {"status": {"id": 3}, "stdout": None}

        result = execute_code_via_judge0("python", "print('ok')", "")

        self.assertEqual(result["run"]["code"], 0)
        call = mock_post.call_args
        self.assertEqual(call.args[0], "http://127.0.0.1:2358/submissions?base64_encoded=true&wait=true")
        self.assertEqual(call.kwargs["headers"]["X-Auth-Token"], "synthetic-judge0-token")
        self.assertNotIn("x-rapidapi-key", call.kwargs["headers"])

    @patch.dict(os.environ, {"JUDGE0_URL": "https://judge0-ce.p.rapidapi.com", "JUDGE0_API_KEY": "test-rapidapi-key"}, clear=False)
    @patch("requests.post")
    def test_rapidapi_judge0_uses_rapidapi_headers(self, mock_post):
        mock_post.return_value.status_code = 201
        mock_post.return_value.json.return_value = {"status": {"id": 3}, "stdout": None}

        result = execute_code_via_judge0("python", "print('ok')", "")

        self.assertEqual(result["run"]["code"], 0)
        call = mock_post.call_args
        self.assertEqual(call.args[0], "https://judge0-ce.p.rapidapi.com/submissions?base64_encoded=true&wait=true")
        self.assertEqual(call.kwargs["headers"]["x-rapidapi-key"], "test-rapidapi-key")
        self.assertEqual(call.kwargs["headers"]["x-rapidapi-host"], "judge0-ce.p.rapidapi.com")
        self.assertNotIn("X-Auth-Token", call.kwargs["headers"])

    @patch.dict(os.environ, {"JUDGE0_URL": "http://localhost:2358", "JUDGE0_API_KEY": "synthetic-token"}, clear=False)
    @patch("requests.post")
    def test_assessment_judge_refuses_unfinished_or_internal_results(self, mock_post):
        mock_post.return_value.status_code = 201
        for status in ({}, {"id": 1}, {"id": 2}, {"id": 13}):
            with self.subTest(status=status):
                mock_post.return_value.json.return_value = {"status": status}
                self.assertIsNone(execute_code_via_judge0("python", "print(1)", "test", assessment=True))
        mock_post.return_value.json.return_value = {"status": {"id": 6}}
        self.assertEqual(execute_code_via_judge0("python", "?", "test", assessment=True)["run"]["status_id"], 6)
        call = mock_post.call_args
        self.assertTrue(call.args[0].startswith("http://localhost:2358/"))
        self.assertFalse(call.kwargs["json"]["enable_network"])
        self.assertNotIn("expected_output", call.kwargs["json"])

    @patch.dict(os.environ, {"API_SECRET_KEY": "runtime-secret"}, clear=False)
    def test_verify_api_key_uses_runtime_env(self):
        """API key validation should read the current environment value."""
        result = asyncio.run(verify_api_key("runtime-secret"))
        self.assertEqual(result, "service")

    @patch("services.ai_tutor.rag.rag_pipeline.run_rag_pipeline")
    def test_chat_success(self, mock_run_pipeline):
        """Test a successful call to the chat endpoint."""
        # Mock the return value of run_rag_pipeline
        mock_run_pipeline.return_value = {
            "teacher_answer": "Mocked teacher answer talking about AVL Trees.",
            "peer_answer": "Mocked peer answer.",
            "sources": [
                {
                    "book": "Open Data Structures",
                    "chapter": "AVL Trees",
                    "topic": "Rebalancing",
                    "score": 0.52,
                    "content_type": "theorem"
                }
            ]
        }

        payload = {
            "message": "What is an AVL Tree?",
            "topic": "AVL Tree",
            "category": "DSA",
            "history": []
        }
        headers = {"X-API-Key": os.environ.get("API_SECRET_KEY", "")}
        
        response = self.client.post("/api/chat", json=payload, headers=headers)
        self.assertEqual(response.status_code, 200)
        
        data = response.json()
        self.assertIn("teacher_answer", data)
        self.assertIn("peer_answer", data)
        self.assertIn("sources", data)
        self.assertEqual(data["teacher_answer"], "Mocked teacher answer talking about AVL Trees.")
        self.assertEqual(data["sources"][0]["book"], "Open Data Structures")
        self.assertEqual(data["sources"][0]["content_type"], "theorem")

    @patch("services.ai_tutor.rag.rag_pipeline.run_rag_pipeline")
    def test_chat_error_shielding(self, mock_run_pipeline):
        """Test that internal exceptions are shielded from the client."""
        # Force an exception inside the pipeline execution
        mock_run_pipeline.side_effect = Exception("Database connection failure")

        payload = {
            "message": "What is an AVL Tree?",
            "topic": "AVL Tree",
            "category": "DSA",
            "history": []
        }
        headers = {"X-API-Key": os.environ.get("API_SECRET_KEY", "")}
        
        response = self.client.post("/api/chat", json=payload, headers=headers)
        # Status code should be 500
        self.assertEqual(response.status_code, 500)
        # Detail should be our generic error message, not the traceback
        data = response.json()
        self.assertIn("detail", data)
        self.assertIn("internal server error", data["detail"].lower())
        self.assertNotIn("Database connection failure", data["detail"])

    def test_all_exposed_and_valid_topics_serve_populated_content_and_mcqs(self):
        """Every exposed and accepted topic must load a real lesson and RAG practice MCQs.

        DSA lessons must also carry a coding problem; placement lessons (aptitude, SQL, CS
        fundamentals) are MCQ-only and instead need key facts and a worked example.
        """
        from modules.practice import topics
        from services.ai_tutor.rag.rag_pipeline import get_topic_questions

        topics_res = self.client.get("/api/topics")
        self.assertEqual(topics_res.status_code, 200)
        exposed = topics_res.json()["topics"]["DSA"]
        self.assertNotIn("Red-Black Tree", exposed)
        self.assertEqual(topics_res.json()["topics"]["Placement"], topics.PLACEMENT_TOPICS)

        all_topics = sorted(set(exposed) | set(topics.VALID_TOPICS))
        prev_limiter_enabled = app.state.limiter.enabled
        app.state.limiter.enabled = False
        try:
            for topic in all_topics:
                with self.subTest(topic=topic):
                    res = self.client.get("/api/topic/all-content", params={"topic": topic})
                    self.assertEqual(res.status_code, 200)
                    lesson = res.json()
                    self.assertNotEqual(
                        lesson.get("overview", {}).get("what_is_it"),
                        "Topic data is currently being preloaded.",
                    )
                    self.assertTrue(lesson.get("mcqs"))
                    if topic in topics.PLACEMENT_TOPICS:
                        self.assertTrue(lesson.get("overview", {}).get("key_facts"))
                        self.assertTrue(lesson.get("worked_example"))
                    else:
                        self.assertTrue(lesson.get("coding_problems"))
                    self.assertTrue(get_topic_questions(topic))
        finally:
            app.state.limiter.enabled = prev_limiter_enabled

    def test_code_run_and_submit_fail_closed_on_empty_or_malformed_harness_output(self):
        """Legacy harness endpoints must never pass empty lists, partial counts, or non-JSON stdout."""
        from services.code_runner import harness

        sample_cases = [
            {"input": [1, 2], "expected": [2, 1]},
            {"input": [3, 4], "expected": [4, 3]},
        ]
        bad_outputs = [
            "",
            "not json",
            "[]",
            '[{"testcase": "Case 1", "passed": true}]',
            '[{"testcase": "Case 1", "passed": true}, {"testcase": "Tampered", "passed": true}]',
            '[{"testcase": "Case 1", "passed": "yes"}, {"testcase": "Case 2", "passed": true}]',
            '[{"testcase": "Input: [1, 2]", "passed": true, "actual": "Error: boom"}, {"testcase": "Case 2", "passed": true}]',
        ]
        for bad_stdout in bad_outputs:
            with self.subTest(bad_stdout=bad_stdout):
                _, passed_count, total_count, all_passed = harness._evaluate_harness_results(bad_stdout, sample_cases)
                self.assertFalse(all_passed)
                self.assertEqual(passed_count, 0)
                self.assertEqual(total_count, 2)

        app.dependency_overrides[verify_api_key] = lambda: "test_user"
        try:
            with patch("modules.practice.code_routes.get_test_cases_for_problem", return_value=(sample_cases, {}, {})), \
                 patch("services.code_runner.engine.execute_code_via_piston", return_value={"run": {"stdout": "[]", "stderr": "", "code": 0}}):
                run_res = self.client.post(
                    "/api/code/run",
                    json={"problemId": "prob_sample", "language": "python", "code": "def solve(x): return x"},
                )
                self.assertEqual(run_res.status_code, 200)
                self.assertEqual(run_res.json()["status"], "failed")
                self.assertFalse(run_res.json()["passed"])

            with patch("modules.practice.code_routes.get_test_cases_for_problem", return_value=(sample_cases, {}, {})), \
                 patch("services.code_runner.engine.execute_code_via_piston", return_value={"run": {"stdout": "invalid-json", "stderr": "", "code": 0}}), \
                 patch("modules.practice.code_routes.generate_code_review", return_value="ok"):
                sub_res = self.client.post(
                    "/api/code/submit",
                    json={"problemId": "prob_sample", "language": "python", "code": "def solve(x): return x"},
                )
                self.assertEqual(sub_res.status_code, 200)
                self.assertEqual(sub_res.json()["passed_cases"], 0)
                self.assertEqual(sub_res.json()["total_cases"], 2)
        finally:
            app.dependency_overrides.clear()

if __name__ == "__main__":
    unittest.main()

