import asyncio
import json
import os
import sys
import tempfile
import time
from uuid import uuid4

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

os.environ.setdefault("ENV", "development")

import httpx
import app as app_module
from services.code_runner import engine
from modules.practice import code_routes
from app import app
from modules.practice.code_routes import get_code_execution_semaphore
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import api, coding_grader
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import questions as assessment_questions
from modules.assessment import results as assessment_results

API_KEY = os.environ.get("API_SECRET_KEY", "")
if not API_KEY:
    raise RuntimeError("Set API_SECRET_KEY to an isolated test credential before running this verification script")

USE_LIVE_JUDGE = os.environ.get("LOAD_TEST_USE_LIVE_JUDGE", "").lower() in {"1", "true", "yes"}

SAMPLE_QUESTIONS = [
    {
        "id": "apt_0001",
        "category": "Aptitude",
        "question_type": "mcq",
        "difficulty": "Easy",
        "question": "Select A for verification load test.",
        "options": ["Option A", "Option B", "Option C", "Option D"],
        "correct_option": "A",
        "marks": 1,
    },
    {
        "id": "code_0001",
        "category": "Coding",
        "question_type": "coding",
        "difficulty": "Easy",
        "question": "Return nums unchanged.",
        "marks": 10,
        "examples": [{"input": "nums=[1,2]", "output": "[1, 2]"}],
    },
]

CODE_TEST_CASES = [
    {"input": [1, 2], "expected": [1, 2]},
]


def _configure_isolated_backend(tmp_dir: str) -> None:
    """Isolate database and external grading side-effects for deterministic load runs."""
    from modules.college_sync import cdc as cdc_integration

    assessment_db.DB_URL = None
    assessment_db._get_pool = lambda: None
    assessment_db.SQLITE_DB_PATH = os.path.join(tmp_dir, "verification_load.db")
    assessment_db._sqlite_schema_initialized = False
    assessment_candidates._get_roster = lambda: []
    assessment_questions._get_all_questions_cached = lambda _: SAMPLE_QUESTIONS
    assessment_results._save_submission_file_backup = lambda _: None
    coding_grader.sample_assessment_coding_questions = lambda: [
        {
            **SAMPLE_QUESTIONS[1],
            "test_cases": [{"stdin": "1 2", "expected": "1 2"}],
        }
    ]
    cdc_integration.save_to_bulk_test_table = lambda *args, **kwargs: True
    cdc_integration.dispatch_to_cdc_hitam_sync = lambda _: None

    if not USE_LIVE_JUDGE:
        code_routes.get_test_cases_for_problem = lambda _pid: (CODE_TEST_CASES, {}, {})
        engine.execute_code_via_piston = lambda _lang, _code, stdin="": {
            "run": {
                "stdout": "[1, 2]",
                "stderr": "",
                "code": 0,
            }
        }


def _auth_headers(roll: str) -> dict[str, str]:
    token = create_access_token(user_id=roll, email=f"{roll.lower()}@hitam.org", role="student")
    return {
        "Authorization": f"Bearer {token}",
        "X-Roll-Number": roll,
        "Content-Type": "application/json",
    }


async def run_scenario(level_idx: int, concurrency: int) -> list[str]:
    get_code_execution_semaphore()
    failures: list[str] = []

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        start_time = time.perf_counter()
        status_counts: dict[object, int] = {}
        latencies: list[float] = []
        compiler_failures = 0
        verdict_failures = 0
        total_requests = 0

        async def student_flow(idx: int):
            nonlocal total_requests, compiler_failures, verdict_failures
            roll = f"23V{level_idx:02d}A{idx:04d}"
            proctor_token = str(uuid4())
            headers = _auth_headers(roll)

            # Step 1: Start Attempt
            t0 = time.perf_counter()
            try:
                res1 = await client.post(
                    "/api/assessment/start",
                    json={
                        "roll_number": roll,
                        "attempt_id": str(uuid4()),
                        "proctor_token": proctor_token,
                        "browser_info": {"level": concurrency},
                    },
                    headers=headers,
                    timeout=30.0,
                )
                latencies.append(time.perf_counter() - t0)
                code = res1.status_code
                status_counts[code] = status_counts.get(code, 0) + 1
                total_requests += 1
                if code != 200:
                    return
                data = res1.json()
                attempt_id = data.get("attempt_id")
                draft_revision = data.get("draft_revision", 0)
            except Exception as exc:
                latencies.append(time.perf_counter() - t0)
                err = type(exc).__name__
                status_counts[err] = status_counts.get(err, 0) + 1
                total_requests += 1
                return

            # Step 2: Log Violation
            t0 = time.perf_counter()
            try:
                res2 = await client.post(
                    "/api/assessment/log-violation",
                    json={
                        "attempt_id": attempt_id,
                        "proctor_token": proctor_token,
                        "violation_type": "fullscreen_exit",
                        "details": "Exited fullscreen",
                    },
                    headers=headers,
                    timeout=10.0,
                )
                latencies.append(time.perf_counter() - t0)
                code = res2.status_code
                status_counts[code] = status_counts.get(code, 0) + 1
                total_requests += 1
            except Exception as exc:
                latencies.append(time.perf_counter() - t0)
                err = type(exc).__name__
                status_counts[err] = status_counts.get(err, 0) + 1
                total_requests += 1

            # Step 3: Periodic Auto-Save
            t0 = time.perf_counter()
            try:
                res_auto = await client.post(
                    "/api/assessment/autosave",
                    json={
                        "attempt_id": attempt_id,
                        "proctor_token": proctor_token,
                        "draft_revision": draft_revision,
                        "answers": {"apt_0001": "A"},
                        "coding_submissions": {},
                    },
                    headers=headers,
                    timeout=10.0,
                )
                latencies.append(time.perf_counter() - t0)
                code = res_auto.status_code
                status_counts[code] = status_counts.get(code, 0) + 1
                total_requests += 1
                if code == 200:
                    draft_revision = res_auto.json().get("draft_revision", draft_revision + 1)
            except Exception as exc:
                latencies.append(time.perf_counter() - t0)
                err = type(exc).__name__
                status_counts[err] = status_counts.get(err, 0) + 1
                total_requests += 1

            # Step 4: Run Code & verify grading payload
            t0 = time.perf_counter()
            try:
                res3 = await client.post(
                    "/api/code/run",
                    json={
                        "problemId": "code_0001",
                        "language": "python",
                        "code": "def solve(nums):\n    return nums",
                    },
                    headers=headers,
                    timeout=30.0,
                )
                latencies.append(time.perf_counter() - t0)
                code = res3.status_code
                status_counts[code] = status_counts.get(code, 0) + 1
                total_requests += 1
                if code != 200:
                    compiler_failures += 1
                else:
                    body = res3.json()
                    if not body.get("passed") or not body.get("results"):
                        verdict_failures += 1
            except Exception as exc:
                latencies.append(time.perf_counter() - t0)
                compiler_failures += 1
                err = type(exc).__name__
                status_counts[err] = status_counts.get(err, 0) + 1
                total_requests += 1

            # Step 5: Submit Final Assessment
            t0 = time.perf_counter()
            try:
                res4 = await client.post(
                    "/api/assessment/submit",
                    json={
                        "attempt_id": attempt_id,
                        "proctor_token": proctor_token,
                        "draft_revision": draft_revision,
                        "answers": {"apt_0001": "A"},
                        "coding_submissions": {},
                    },
                    headers=headers,
                    timeout=30.0,
                )
                latencies.append(time.perf_counter() - t0)
                code = res4.status_code
                status_counts[code] = status_counts.get(code, 0) + 1
                total_requests += 1
            except Exception as exc:
                latencies.append(time.perf_counter() - t0)
                err = type(exc).__name__
                status_counts[err] = status_counts.get(err, 0) + 1
                total_requests += 1

        await asyncio.gather(*[student_flow(i) for i in range(concurrency)])

        duration = time.perf_counter() - start_time
        latencies.sort()
        p50 = latencies[int(len(latencies) * 0.50)] if latencies else 0
        p95 = latencies[int(len(latencies) * 0.95)] if latencies else 0
        p99 = latencies[int(len(latencies) * 0.99)] if latencies else 0
        avg_lat = sum(latencies) / len(latencies) if latencies else 0
        max_lat = latencies[-1] if latencies else 0

        succ = status_counts.get(200, 0)
        fails = total_requests - succ
        rps = round(total_requests / duration, 2) if duration > 0 else 0

        print(f"=== Concurrency Level: {concurrency} ===")
        print(f"Duration: {duration:.2f}s | RPS: {rps} | Total Requests: {total_requests} | Successes: {succ} | Failures: {fails}")
        print(f"Status Breakdown: {status_counts}")
        print(f"Latencies -> Avg: {avg_lat*1000:.1f}ms | p50: {p50*1000:.1f}ms | p95: {p95*1000:.1f}ms | p99: {p99*1000:.1f}ms | Max: {max_lat*1000:.1f}ms")
        print(f"Compiler Failures / Verdict Failures: {compiler_failures} / {verdict_failures}\n")

        if fails > 0 or compiler_failures > 0 or verdict_failures > 0:
            failures.append(
                f"Level {concurrency}: successes={succ}/{total_requests}, statuses={status_counts}, "
                f"compiler_failures={compiler_failures}, verdict_failures={verdict_failures}"
            )

    return failures


async def main() -> int:
    print("=========================================================")
    print("POST-FIX VERIFICATION LOAD TEST (1 to 150 CONCURRENT USERS)")
    print("=========================================================")
    print(f"[MODE] {'LIVE JUDGE' if USE_LIVE_JUDGE else 'SIMULATED JUDGE'} | Isolated Temp SQLite\n")

    all_failures: list[str] = []
    with tempfile.TemporaryDirectory(prefix="learniverse_vload_") as tmp_dir:
        _configure_isolated_backend(tmp_dir)
        for level_idx, c in enumerate([1, 10, 25, 50, 75, 100, 120, 150], start=1):
            all_failures.extend(await run_scenario(level_idx, c))

    if all_failures:
        print("VERIFICATION LOAD TEST FAILED:")
        for item in all_failures:
            print(f" - {item}")
        return 1

    print("VERIFICATION LOAD TEST PASSED: All levels [1..150] returned 100% authenticated 200 responses.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
