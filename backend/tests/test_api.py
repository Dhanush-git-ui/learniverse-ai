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
from app import app, execute_code_locally, execute_code_via_judge0
from auth import verify_api_key

class TestAPI(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_home(self):
        """Test the root endpoint."""
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"message": "Learniverse Backend Running"})

    def test_production_readiness_requires_database_configuration(self):
        with patch("app.DB_URL", None), patch("config.settings.IS_DEV", False):
            response = self.client.get("/readiness")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["checks"]["database"], "unconfigured")

    def test_production_readiness_checks_database_connection(self):
        connection = MagicMock()
        with patch("app.DB_URL", "postgresql://synthetic"), \
             patch("config.settings.IS_DEV", False), \
             patch("app.get_db_conn", return_value=connection), \
             patch("app.release_db_conn"):
            response = self.client.get("/readiness")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["checks"]["database"], "ok")
        connection.cursor.return_value.execute.assert_called_once()
        query = connection.cursor.return_value.execute.call_args.args[0]
        for required in ("deadline_at", "draft_revision", "response_payload", "created_at"):
            self.assertIn(required, query)

    @patch("rag.retriever.get_chroma_collection")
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
        from analytics_api import admin_list_students
        from fastapi import HTTPException

        for failure in (None, RuntimeError("private connection error")):
            with self.subTest(failure=failure), \
                 patch("analytics_api._require_admin"), \
                 patch("app.get_db_conn", return_value=None, side_effect=failure), \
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

    @patch.dict(os.environ, {"API_SECRET_KEY": "runtime-secret"}, clear=False)
    def test_verify_api_key_uses_runtime_env(self):
        """API key validation should read the current environment value."""
        result = asyncio.run(verify_api_key("runtime-secret"))
        self.assertEqual(result, "service")

    @patch("rag.rag_pipeline.run_rag_pipeline")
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

    @patch("rag.rag_pipeline.run_rag_pipeline")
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

if __name__ == "__main__":
    unittest.main()

