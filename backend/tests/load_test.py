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
from app import app
from auth_fixtures import create_test_access_token as create_access_token
from modules.assessment import api, coding_grader
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import questions as assessment_questions
from modules.assessment import results as assessment_results

API_KEY = os.environ.get("API_SECRET_KEY", "")
if not API_KEY:
    raise RuntimeError("Set API_SECRET_KEY to an isolated test credential before running this load script")

SAMPLE_QUESTIONS = [
    {
        "id": "apt_1",
        "category": "Aptitude",
        "question_type": "mcq",
        "difficulty": "Easy",
        "question": "If 2 + 2 = 4, choose A.",
        "options": ["4", "3", "2", "1"],
        "correct_option": "A",
        "marks": 1,
    },
    {
        "id": "code_load_01",
        "category": "Coding",
        "question_type": "coding",
        "difficulty": "Easy",
        "question": "Echo the synthetic input.",
        "marks": 10,
        "examples": [{"input": "5", "output": "5"}],
    },
]


def _configure_isolated_backend(tmp_dir: str) -> None:
    """Point assessment persistence at an isolated temporary SQLite database."""
    from modules.college_sync import cdc as cdc_integration

    assessment_db.DB_URL = None
    assessment_db._get_pool = lambda: None
    assessment_db.SQLITE_DB_PATH = os.path.join(tmp_dir, "load_test.db")
    assessment_db._sqlite_schema_initialized = False
    assessment_candidates._get_roster = lambda: []
    assessment_questions._get_all_questions_cached = lambda _: SAMPLE_QUESTIONS
    assessment_results._save_submission_file_backup = lambda _: None
    coding_grader.sample_assessment_coding_questions = lambda: [
        {
            **SAMPLE_QUESTIONS[1],
            "test_cases": [{"stdin": "5", "expected": "5"}],
        }
    ]
    cdc_integration.save_to_bulk_test_table = lambda *args, **kwargs: True
    cdc_integration.dispatch_to_cdc_hitam_sync = lambda _: None


def _auth_headers(roll: str) -> dict[str, str]:
    token = create_access_token(user_id=roll, email=f"{roll.lower()}@hitam.org", role="student")
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


async def main() -> int:
    print("=====================================================")
    print("HIGH-SCALE 120-USER VERIFICATION LOAD HARNESS")
    print("=====================================================")

    failures: list[str] = []

    with tempfile.TemporaryDirectory(prefix="learniverse_load_") as tmp_dir:
        _configure_isolated_backend(tmp_dir)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            print("\n--- 1. Testing DB Start Attempt Endpoint at 120 Concurrent Users ---")

            async def db_start_worker(idx: int):
                roll = f"23LD01A{idx:04d}"
                proctor_token = str(uuid4())
                headers = _auth_headers(roll)
                try:
                    res = await client.post(
                        "/api/assessment/start",
                        json={
                            "roll_number": roll,
                            "attempt_id": str(uuid4()),
                            "proctor_token": proctor_token,
                            "browser_info": {"load_test": True},
                        },
                        headers=headers,
                        timeout=35.0,
                    )
                    if res.status_code != 200:
                        return res.status_code
                    payload = res.json()
                    if not payload.get("attempt_id"):
                        return "missing_attempt_id"
                    return 200
                except Exception as exc:
                    return type(exc).__name__

            t0 = time.perf_counter()
            results = await asyncio.gather(*[db_start_worker(i) for i in range(120)])
            duration = time.perf_counter() - t0
            counts: dict[object, int] = {}
            for r in results:
                counts[r] = counts.get(r, 0) + 1

            ok_count = counts.get(200, 0)
            success_rate = (ok_count / 120) * 100
            error_rate = 100 - success_rate
            print(
                f"Concurrency: 120 | Duration: {duration:.2f}s | Success Rate: {success_rate:.1f}% "
                f"| Error Rate: {error_rate:.1f}% | Results: {counts}"
            )
            if ok_count != 120:
                failures.append(f"Expected 120/120 authenticated /start 200 responses, got {counts}")

            print("\n--- 2. Verifying Double-Submit Consistency (Concurrent Submit) ---")
            race_roll = "23RC01A0001"
            race_proctor = str(uuid4())
            race_headers = _auth_headers(race_roll)
            start_res = await client.post(
                "/api/assessment/start",
                json={
                    "roll_number": race_roll,
                    "attempt_id": str(uuid4()),
                    "proctor_token": race_proctor,
                    "browser_info": {"load_test": True},
                },
                headers=race_headers,
                timeout=35.0,
            )
            if start_res.status_code != 200:
                failures.append(f"Race start failed with {start_res.status_code}: {start_res.text}")
            else:
                attempt_id = start_res.json().get("attempt_id")
                submit_payload = {
                    "attempt_id": attempt_id,
                    "proctor_token": race_proctor,
                    "draft_revision": 0,
                    "answers": {"apt_1": "A"},
                    "coding_submissions": {},
                }
                res1, res2 = await asyncio.gather(
                    client.post("/api/assessment/submit", json=submit_payload, headers=race_headers, timeout=35.0),
                    client.post("/api/assessment/submit", json=submit_payload, headers=race_headers, timeout=35.0),
                )
                print(f"Double Submit Statuses: Request 1 -> {res1.status_code}, Request 2 -> {res2.status_code}")
                if not ({res1.status_code, res2.status_code} <= {200, 409}) or (res1.status_code != 200 and res2.status_code != 200):
                    failures.append(f"Unexpected double-submit statuses: {res1.status_code}, {res2.status_code}")

    if failures:
        print("\nLOAD TEST ASSERTIONS FAILED:")
        for item in failures:
            print(f" - {item}")
        return 1

    print("\nLOAD TEST PASSED: All 120 concurrent authenticated starts and race checks succeeded.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
