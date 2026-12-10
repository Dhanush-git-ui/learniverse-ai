import os
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app as app_module
from services.code_runner import engine
from modules.identity.auth import verify_api_key
from services.code_runner.policy import (
    CPU_TIME_LIMIT_SECONDS,
    MAX_FILE_SIZE_KB,
    MAX_OUTPUT_CHARS,
    MAX_PROCESSES_AND_THREADS,
    MEMORY_LIMIT_KB,
    WALL_TIME_LIMIT_SECONDS,
    normalize_language,
    validate_runner_configuration,
)


def test_language_allowlist_rejects_unsupported_languages():
    for valid in ("python", "py", "javascript", "js", "cpp", "c++", "java"):
        assert normalize_language(valid) in {"python", "javascript", "cpp", "java"}
    for invalid in ("bash", "sh", "ruby", "go", ""):
        try:
            normalize_language(invalid)
            raise AssertionError(f"Expected ValueError for unsupported language: {invalid!r}")
        except ValueError:
            pass


def test_judge0_enforces_sandbox_limits_for_both_practice_and_assessment():
    post_resp = MagicMock(status_code=201)
    post_resp.json.return_value = {"status": {"id": 3}, "stdout": None}

    for assessment_mode in (False, True):
        with patch.dict(
            os.environ,
            {
                "ENV": "development",
                "JUDGE0_URL": "http://127.0.0.1:2358",
                "JUDGE0_API_KEY": "synthetic-token",
            },
            clear=False,
        ), patch("requests.post", return_value=post_resp) as mock_post:
            result = engine.execute_code_via_judge0("python", "print(1)", "", assessment=assessment_mode)
        assert result is not None
        payload = mock_post.call_args.kwargs["json"]
        assert payload["enable_network"] is False
        assert payload["cpu_time_limit"] == CPU_TIME_LIMIT_SECONDS
        assert payload["wall_time_limit"] == WALL_TIME_LIMIT_SECONDS
        assert payload["memory_limit"] == MEMORY_LIMIT_KB
        assert payload["max_processes_and_or_threads"] == MAX_PROCESSES_AND_THREADS
        assert payload["max_file_size"] == MAX_FILE_SIZE_KB


def test_production_feature_gate_fails_closed_without_verified_isolation():
    app_module.app.dependency_overrides[verify_api_key] = lambda: "test_user"
    client = TestClient(app_module.app)
    try:
        with patch.dict(
            os.environ,
            {
                "ENV": "production",
                "CODE_EXECUTION_ENABLED": "true",
                "CODE_RUNNER_ISOLATION_VERIFIED": "false",
                "ALLOW_LOCAL_EXECUTION": "true",
                "PISTON_FALLBACK_ENABLED": "true",
                "JUDGE0_API_KEY": "synthetic-key",
            },
            clear=False,
        ):
            assert engine.execute_code_via_judge0("python", "print(1)", "") is None
            assert engine.execute_code_via_piston("python", "print(1)", "") is None
            local_res = engine.execute_code_locally("python", "print(1)", "")
            assert local_res["run"]["code"] == 1
            assert "disabled" in local_res["run"]["stderr"].lower()

            raw_res = client.post(
                "/api/code/execute-raw",
                json={"language": "python", "files": [{"content": "print(1)"}], "stdin": ""},
            )
            assert raw_res.status_code == 503

            run_res = client.post(
                "/api/code/run",
                json={"language": "python", "code": "print(1)", "problemId": "free_run"},
            )
            assert run_res.status_code == 503

            submit_res = client.post(
                "/api/code/submit",
                json={"language": "python", "code": "print(1)", "problemId": "prob_sample"},
            )
            assert submit_res.status_code == 503
    finally:
        app_module.app.dependency_overrides.clear()


def test_runner_configuration_rejects_insecure_non_loopback_http_in_production():
    with patch.dict(
        os.environ,
        {
            "ENV": "production",
            "CODE_EXECUTION_ENABLED": "true",
            "CODE_RUNNER_ISOLATION_VERIFIED": "true",
            "JUDGE0_URL": "http://judge0.example.com:2358",
            "JUDGE0_API_KEY": "synthetic-key",
        },
        clear=False,
    ):
        ok, reason = validate_runner_configuration()
        assert ok is False
        assert "HTTPS" in reason


def test_local_dev_runner_isolates_env_cwd_timeouts_and_output_limits():
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    with patch.dict(
        os.environ,
        {
            "ENV": "development",
            "ALLOW_LOCAL_EXECUTION": "true",
            "API_SECRET_KEY": "synthetic-secret-must-not-leak",
            "DATABASE_URL": "postgresql://user:pass@localhost/db",
            "JUDGE0_API_KEY": "synthetic-judge0-secret",
        },
        clear=False,
    ):
        probe_code = (
            "import os\n"
            "print(os.getcwd())\n"
            "print('SECRET=' + str(os.environ.get('API_SECRET_KEY')))\n"
            "print('DB=' + str(os.environ.get('DATABASE_URL')))\n"
            "print('J0=' + str(os.environ.get('JUDGE0_API_KEY')))\n"
        )
        res = engine.execute_code_locally("python", probe_code, "")
        assert res["run"]["code"] == 0
        lines = res["run"]["stdout"].strip().splitlines()
        assert lines[0] != backend_dir
        assert "SECRET=None" in lines
        assert "DB=None" in lines
        assert "J0=None" in lines

        # Output bounding
        big_out = engine.execute_code_locally("python", f"print('a' * {MAX_OUTPUT_CHARS + 5000})", "")
        assert big_out["run"]["code"] == 0
        assert len(big_out["run"]["stdout"]) < MAX_OUTPUT_CHARS + 100
        assert "truncated" in big_out["run"]["stdout"].lower()

        # Timeout enforcement
        timeout_res = engine.execute_code_locally("python", "while True:\n    pass", "")
        assert timeout_res["run"]["code"] == 124
        assert "time limit" in timeout_res["run"]["stderr"].lower()
