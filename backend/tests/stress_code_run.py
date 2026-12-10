import asyncio
import json
import os
import sys
import time

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

os.environ.setdefault("ENV", "development")

import httpx
import app as app_module
from services.code_runner import engine
from modules.practice import code_routes
from app import app
from auth_fixtures import create_test_access_token as create_access_token

API_KEY = os.environ.get("API_SECRET_KEY", "")
if not API_KEY:
    raise RuntimeError("Set API_SECRET_KEY to an isolated test credential before running this stress script")

USE_LIVE_JUDGE = os.environ.get("LOAD_TEST_USE_LIVE_JUDGE", "").lower() in {"1", "true", "yes"}

SAMPLE_CASES = [
    {"input": {"nums": [2, 7, 11, 15], "target": 9}, "expected": [0, 1]},
]


def _configure_compiler_backend() -> None:
    code_routes.get_test_cases_for_problem = lambda _pid: (SAMPLE_CASES, {}, {})
    if USE_LIVE_JUDGE:
        return

    def _simulated_judge(_language: str, code: str, stdin: str = "") -> dict:
        should_pass = "return [0, 1]" in code
        return {"run": {"stdout": "[0, 1]" if should_pass else "[1, 2]", "stderr": "", "code": 0}}

    engine.execute_code_via_piston = _simulated_judge


def _auth_headers(student_id: str) -> dict[str, str]:
    token = create_access_token(user_id=student_id, email=f"{student_id.lower()}@hitam.org", role="student")
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


async def run_concurrent_code_requests(batch_idx: int, concurrency: int) -> list[str]:
    transport = httpx.ASGITransport(app=app)
    pass_payload = {
        "problemId": "code_two_sum",
        "language": "python",
        "code": "def solve(nums, target):\n    return [0, 1]",
    }
    fail_payload = {
        "problemId": "code_two_sum",
        "language": "python",
        "code": "def solve(nums, target):\n    return [1, 2]",
    }

    start_time = time.perf_counter()
    successes = 0
    failures = 0
    verdict_mismatches = 0
    status_codes: dict[object, int] = {}
    latencies: list[float] = []

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        async def worker(idx: int):
            nonlocal successes, failures, verdict_mismatches
            student_id = f"23CS{batch_idx:02d}A{idx:04d}"
            headers = _auth_headers(student_id)
            expect_pass = (idx % 5 != 0)
            payload = pass_payload if expect_pass else fail_payload

            t0 = time.perf_counter()
            try:
                res = await client.post("/api/code/run", json=payload, headers=headers, timeout=40.0)
                elapsed = time.perf_counter() - t0
                latencies.append(elapsed)
                code = res.status_code
                status_codes[code] = status_codes.get(code, 0) + 1
                if code == 200:
                    data = res.json()
                    results = data.get("results") or []
                    if bool(data.get("passed")) is not expect_pass or len(results) != len(SAMPLE_CASES):
                        verdict_mismatches += 1
                    else:
                        successes += 1
                else:
                    failures += 1
            except Exception as exc:
                elapsed = time.perf_counter() - t0
                latencies.append(elapsed)
                failures += 1
                err_name = type(exc).__name__
                status_codes[err_name] = status_codes.get(err_name, 0) + 1

        await asyncio.gather(*[worker(i) for i in range(concurrency)])

    total_time = time.perf_counter() - start_time
    latencies.sort()
    p50 = latencies[int(len(latencies) * 0.50)] if latencies else 0
    p95 = latencies[int(len(latencies) * 0.95)] if latencies else 0

    print(
        f"Concurrency: {concurrency} | Duration: {total_time:.2f}s | Statuses: {status_codes} | "
        f"Verified: {successes}/{concurrency} | Verdict Mismatches: {verdict_mismatches} | p50: {p50:.2f}s | p95: {p95:.2f}s"
    )
    problems: list[str] = []
    if failures > 0 or verdict_mismatches > 0 or successes != concurrency:
        problems.append(
            f"Concurrency {concurrency}: verified={successes}/{concurrency}, statuses={status_codes}, "
            f"verdict_mismatches={verdict_mismatches}"
        )
    return problems


async def main() -> int:
    print("=====================================================")
    print("STRESS TESTING /api/code/run AT 80 & 120 CONCURRENT")
    print(f"[MODE] {'LIVE JUDGE' if USE_LIVE_JUDGE else 'SIMULATED JUDGE'}")
    print("=====================================================")

    _configure_compiler_backend()
    problems: list[str] = []

    print("\n--- Running 80 Concurrent Code Executions ---")
    problems.extend(await run_concurrent_code_requests(1, 80))

    print("\n--- Running 120 Concurrent Code Executions ---")
    problems.extend(await run_concurrent_code_requests(2, 120))

    if problems:
        print("\nSTRESS CODE RUN FAILED:")
        for p in problems:
            print(f" - {p}")
        return 1

    print("\nSTRESS CODE RUN PASSED: All 200 authenticated grading payloads verified.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
