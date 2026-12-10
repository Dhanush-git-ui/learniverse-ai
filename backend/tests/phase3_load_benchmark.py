"""Progressive synthetic load benchmark (before/after LEV-010 remediation)."""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time
from uuid import uuid4

import httpx
import psutil
from modules.assessment import candidates as assessment_candidates
from modules.assessment import db as assessment_db
from modules.assessment import questions as assessment_questions
from modules.assessment import results as assessment_results

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("ENV", "development")
os.environ["DATABASE_URL"] = ""
os.environ["PYTHON_DOTENV_DISABLED"] = "true"
os.environ.setdefault("API_SECRET_KEY", "synthetic-phase3-benchmark-key-1234567890")
os.environ.setdefault("ALLOW_LOCAL_EXECUTION", "false")
os.environ.setdefault("PISTON_FALLBACK_ENABLED", "false")


STOP_P95_MS = 2500.0
STOP_ERROR_RATE_PCT = 2.0
REQUEST_TIMEOUT_S = 15.0
LEVELS = (50, 100, 150, 250, 500, 1000)


def percentile(values: list[float], ratio: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil(ratio * len(ordered)) - 1))
    return round(ordered[idx], 2)


def _setup_isolated_env(tmp_dir: Path) -> None:
    import app as web
    from services.code_runner import engine
    from modules.analytics import router as analytics_api
    from modules.analytics import service as analytics_service
    from modules.college_sync import cdc as cdc_integration
    from modules.practice import receipts as execution_receipts
    from modules.identity import store as identity_store
    from modules.identity import sessions as session_store
    from modules.assessment import api, coding_grader

    tmp_dir.mkdir(parents=True, exist_ok=True)
    db_file = tmp_dir / "phase3_bench.db"
    roster = tmp_dir / "roster.csv"
    roster.write_text("roll_number,email,name,branch\n", encoding="utf-8")

    assessment_db.DB_URL = None
    assessment_db._get_pool = lambda: None
    assessment_db.SQLITE_DB_PATH = str(tmp_dir / "assessment_bench.db")
    assessment_db._sqlite_schema_initialized = False
    assessment_candidates._get_roster = lambda: []
    assessment_questions._get_all_questions_cached = lambda *_: [
        {
            "id": "bench-mcq-1",
            "category": "Aptitude",
            "question_type": "mcq",
            "difficulty": "Easy",
            "question": "Pick option A.",
            "options": ["A", "B", "C", "D"],
            "correct_option": "A",
            "marks": 1,
        }
    ]
    assessment_results._save_submission_file_backup = lambda _: None
    coding_grader.sample_assessment_coding_questions = lambda: []
    cdc_integration.save_to_bulk_test_table = lambda *args, **kwargs: True
    cdc_integration.dispatch_to_cdc_hitam_sync = lambda _: None
    engine.execute_code_via_piston = lambda *args, **kwargs: {"run": {"stdout": "2\n", "stderr": "", "code": 0}}
    if getattr(web.app.state, "limiter", None) is not None:
        web.app.state.limiter.enabled = False

    identity_store.DEVELOPMENT_DB = db_file
    session_store.DEVELOPMENT_DB = db_file
    execution_receipts.DEVELOPMENT_DB = db_file
    analytics_api._ensure_user = lambda _payload: None
    analytics_service.get_dashboard_summary = lambda user_id, **kw: {
        "empty": False,
        "coding_solved": 1,
        "verified_coding_solved": 1,
        "top100_solved": 1,
        "mcq_by_topic": [],
        "recent_submissions": [],
    }
    analytics_service.get_top100_progress_for_user = lambda user_id, roll="": {"2": {"status": "solved"}}
    analytics_service.log_mcq_attempt = lambda *args, **kwargs: True


async def run_stage(client: httpx.AsyncClient, users: int, stage_idx: int, proc: psutil.Process) -> dict:
    from modules.identity import router as auth_api
    from modules.identity import sessions as session_store
    from modules.identity.auth import create_access_token
    from modules.assessment import api

    latencies_ms: list[float] = []
    submit_latencies_ms: list[float] = []
    status_counts: dict[str, int] = {}
    errors = 0
    lost_submissions = 0
    duplicate_submissions = 0
    sessions_created: list[tuple[str, str]] = []

    cpu_start = sum(proc.cpu_times()[:2])
    rss_start = proc.memory_info().rss
    peak_rss = rss_start
    wall_start = time.perf_counter()

    # Pre-seed verified Google mock + sessions cleanly per synthetic student
    orig_verify = auth_api.verify_google_id_token
    try:
        async def timed_req(method: str, path: str, headers: dict[str, str], **kwargs):
            nonlocal errors, peak_rss
            t0 = time.perf_counter()
            try:
                resp = await asyncio.wait_for(client.request(method, path, headers=headers, **kwargs), REQUEST_TIMEOUT_S)
                code = str(resp.status_code)
            except asyncio.TimeoutError:
                resp, code = None, "timeout"
                errors += 1
            except Exception as exc:
                resp, code = None, type(exc).__name__
                errors += 1
            dt_ms = (time.perf_counter() - t0) * 1000.0
            latencies_ms.append(dt_ms)
            status_counts[code] = status_counts.get(code, 0) + 1
            if resp is not None and resp.status_code >= 500:
                errors += 1
            peak_rss = max(peak_rss, proc.memory_info().rss)
            return resp, dt_ms

        submit_barrier = asyncio.Event()
        ready_for_burst = 0
        ready_lock = asyncio.Lock()

        async def student_journey(idx: int):
            nonlocal ready_for_burst, lost_submissions, duplicate_submissions
            roll = f"P3L{stage_idx}{users:04d}{idx:04d}"
            principal = str(uuid4())
            bundle = session_store.create_session(
                user_id=principal,
                role="student",
                student_record_key=roll,
                email=f"{roll.lower()}@example.edu",
                name=f"Student {idx}",
            )
            token = create_access_token(
                user_id=principal,
                email=f"{roll.lower()}@example.edu",
                role="student",
                session_id=bundle.session_id,
                student_record_key=roll,
            )
            headers = {"Authorization": f"Bearer {token}"}

            # Staggered realistic ramp-up across first 400ms
            await asyncio.sleep((idx % 20) * 0.02)

            # 0. Session refresh (with CSRF token & cookie)
            refresh_res, _ = await timed_req(
                "POST",
                "/api/auth/refresh",
                {"X-CSRF-Token": bundle.csrf_token},
                cookies={"learniverse_refresh": bundle.refresh_token},
            )
            if refresh_res is not None and refresh_res.status_code == 200:
                refreshed_tok = refresh_res.json().get("token")
                if refreshed_tok:
                    headers = {"Authorization": f"Bearer {refreshed_tok}"}

            # 1. Assessment Discovery + Student Dashboard + Top 100 Progress
            await timed_req("GET", "/api/assessment/published-tests", headers)
            await timed_req("GET", "/api/analytics/dashboard", headers)
            await timed_req("GET", "/api/analytics/top100-progress", headers)

            # 2. Assessment Start
            attempt_id = str(uuid4())
            proctor_token = str(uuid4())
            start_resp, _ = await timed_req(
                "POST",
                "/api/assessment/start",
                headers,
                json={"roll_number": roll, "attempt_id": attempt_id, "proctor_token": proctor_token, "browser_info": {"synthetic": True}},
            )
            if start_resp is None or start_resp.status_code != 200:
                lost_submissions += 1
                async with ready_lock:
                    ready_for_burst += 1
                    if ready_for_burst == users:
                        submit_barrier.set()
                return

            actual_attempt = start_resp.json().get("attempt_id", attempt_id)
            sessions_created.append((roll, actual_attempt))

            # 3. Answer Autosave + Analytics MCQ event
            autosave_resp, _ = await timed_req(
                "POST",
                "/api/assessment/autosave",
                headers,
                json={"attempt_id": actual_attempt, "proctor_token": proctor_token, "answers": {"bench-mcq-1": "A"}, "draft_revision": 0},
            )
            rev = autosave_resp.json().get("draft_revision", 1) if autosave_resp is not None and autosave_resp.status_code == 200 else 0
            await timed_req(
                "POST",
                "/api/analytics/mcq-attempt",
                headers,
                json={
                    "topic_slug": "arrays",
                    "question_id": "bench-mcq-1",
                    "selected_idx": 0,
                    "correct_idx": 0,
                    "is_correct": True,
                    "idempotency_key": f"bench-{actual_attempt}",
                },
            )

            # Wait at simultaneous assessment submission barrier
            async with ready_lock:
                ready_for_burst += 1
                if ready_for_burst == users:
                    submit_barrier.set()
            await asyncio.wait_for(submit_barrier.wait(), timeout=30.0)

            # 4. Simultaneous submission burst
            sub_resp, sub_ms = await timed_req(
                "POST",
                "/api/assessment/submit",
                headers,
                json={"attempt_id": actual_attempt, "proctor_token": proctor_token, "answers": {"bench-mcq-1": "A"}, "draft_revision": rev},
            )
            submit_latencies_ms.append(sub_ms)
            if sub_resp is None or sub_resp.status_code != 200:
                lost_submissions += 1

        await asyncio.gather(*[student_journey(i) for i in range(users)])

        # Verify zero duplicate fixly_test_submissions rows for created sessions
        import sqlite3
        with sqlite3.connect(assessment_db.SQLITE_DB_PATH) as conn:
            cur = conn.cursor()
            cur.execute("SELECT COUNT(*), COUNT(DISTINCT session_id) FROM fixly_test_submissions")
            total_rows, distinct_sessions = cur.fetchone()
            duplicate_submissions = max(0, (total_rows or 0) - (distinct_sessions or 0))
    finally:
        auth_api.verify_google_id_token = orig_verify

    wall_s = max(0.001, time.perf_counter() - wall_start)
    cpu_s = max(0.0, sum(proc.cpu_times()[:2]) - cpu_start)
    total_reqs = len(latencies_ms)
    err_rate = round((errors / total_reqs * 100.0), 2) if total_reqs else 100.0
    p95 = percentile(latencies_ms, 0.95)
    sub_p95 = percentile(submit_latencies_ms, 0.95)
    passed_gate = (err_rate <= STOP_ERROR_RATE_PCT) and (p95 <= STOP_P95_MS) and (sub_p95 <= STOP_P95_MS)

    # Recovery probe after burst
    rec_start = time.perf_counter()
    rec_resp = await client.get("/health")
    rec_ms = round((time.perf_counter() - rec_start) * 1000.0, 2)

    return {
        "concurrent_users": users,
        "total_requests": total_reqs,
        "requests_per_sec": round(total_reqs / wall_s, 2),
        "wall_seconds": round(wall_s, 3),
        "error_count": errors,
        "error_rate_pct": err_rate,
        "p50_ms": percentile(latencies_ms, 0.50),
        "p95_ms": p95,
        "p99_ms": percentile(latencies_ms, 0.99),
        "submit_p50_ms": percentile(submit_latencies_ms, 0.50),
        "submit_p95_ms": sub_p95,
        "submit_p99_ms": percentile(submit_latencies_ms, 0.99),
        "cpu_seconds": round(cpu_s, 3),
        "cpu_util_pct": round((cpu_s / wall_s) * 100.0, 1),
        "peak_rss_mb": round(peak_rss / (1024 * 1024), 2),
        "duplicate_submissions": duplicate_submissions,
        "lost_submissions": lost_submissions,
        "post_burst_recovery_status": rec_resp.status_code,
        "post_burst_recovery_ms": rec_ms,
        "status_counts": status_counts,
        "within_thresholds": passed_gate,
    }


async def run_suite(label: str, output_path: Path) -> None:
    import app as web
    proc = psutil.Process()
    stages = []
    halted_reason = None

    with tempfile.TemporaryDirectory(prefix="lv_p3_bench_", ignore_cleanup_errors=True) as tmp:
        _setup_isolated_env(Path(tmp))
        transport = httpx.ASGITransport(app=web.app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://bench.test") as client:
            for idx, level in enumerate(LEVELS):
                # Reset per-stage DB cleanly
                _setup_isolated_env(Path(tmp) / f"stage_{level}")
                (Path(tmp) / f"stage_{level}").mkdir(parents=True, exist_ok=True)
                result = await run_stage(client, level, idx, proc)
                stages.append(result)
                print(
                    f"[{label}] users={level} reqs={result['total_requests']} rps={result['requests_per_sec']} "
                    f"p50={result['p50_ms']}ms p95={result['p95_ms']}ms sub_p95={result['submit_p95_ms']}ms "
                    f"err={result['error_rate_pct']}% dup={result['duplicate_submissions']} lost={result['lost_submissions']}"
                )
                if not result["within_thresholds"]:
                    halted_reason = (
                        f"Stopped escalation after {level} users: "
                        f"p95={result['p95_ms']}ms, submit_p95={result['submit_p95_ms']}ms, err={result['error_rate_pct']}%"
                    )
                    break

    report = {
        "label": label,
        "thresholds": {
            "max_p95_ms": STOP_P95_MS,
            "max_error_rate_pct": STOP_ERROR_RATE_PCT,
        },
        "stages": stages,
        "halted_reason": halted_reason,
        "max_healthy_users": max((s["concurrent_users"] for s in stages if s["within_thresholds"]), default=0),
    }
    output_path.write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--label", default="baseline")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    asyncio.run(run_suite(args.label, Path(args.out)))
