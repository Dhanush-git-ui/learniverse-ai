"""Bounded, credential-safe readiness checks for core and optional platform features (LEV-006)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from datetime import datetime, timezone
import os
import threading
import time
from typing import Any, Callable

from config import settings

PROBE_TIMEOUT_SECONDS = 1.5
_PROBE_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="readiness-probe")
_WORKER_STATE_LOCK = threading.Lock()
_WORKER_STATE: dict[str, Any] = {
    "started_at": None,
    "last_tick_at": None,
    "last_error": None,
}


def record_worker_heartbeat(*, error: str | None = None) -> None:
    """Record background worker liveness without storing sensitive exception details."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with _WORKER_STATE_LOCK:
        if _WORKER_STATE["started_at"] is None:
            _WORKER_STATE["started_at"] = now_iso
        _WORKER_STATE["last_tick_at"] = now_iso
        _WORKER_STATE["last_error"] = error


def _run_bounded(probe_fn: Callable[[], dict[str, Any]], *, fallback_status: str, fallback_message: str) -> dict[str, Any]:
    future = _PROBE_EXECUTOR.submit(probe_fn)
    try:
        return future.result(timeout=PROBE_TIMEOUT_SECONDS)
    except FuturesTimeoutError:
        return {
            "status": "timeout",
            "available": False,
            "message": fallback_message,
        }
    except Exception:
        return {
            "status": fallback_status,
            "available": False,
            "message": fallback_message,
        }


def probe_database(db_url: str | None) -> dict[str, Any]:
    if not db_url:
        if settings.IS_DEV:
            return {"status": "not-required-in-development", "available": True, "message": "Development store active."}
        return {"status": "unconfigured", "available": False, "message": "Database is unavailable."}

    def _check() -> dict[str, Any]:
        from db_pool import get_pool, release_connection

        pool = get_pool(db_url)
        conn = pool.getconn()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
            return {"status": "ok", "available": True, "message": "Database ready."}
        finally:
            release_connection(conn)

    return _run_bounded(
        _check,
        fallback_status="unavailable",
        fallback_message="Database is unavailable.",
    )


def probe_assessments(db_url: str | None, *, conn_provider: Callable[[], Any] | None = None) -> dict[str, Any]:
    if not db_url:
        if settings.IS_DEV:
            return {"status": "ok", "available": True, "message": "Assessments ready (development mode)."}
        return {"status": "unavailable", "available": False, "message": "Assessments are temporarily unavailable."}

    def _check() -> dict[str, Any]:
        if conn_provider is not None:
            with conn_provider() as conn:
                if not conn:
                    raise RuntimeError("Database pool is unavailable")
                cursor = conn.cursor()
                try:
                    cursor.execute("""
                        SELECT s.deadline_at, s.draft_revision, s.proctor_token_hash, s.coding_grading,
                               v.created_at, f.response_payload, m.selected_answer
                        FROM test_sessions s CROSS JOIN violations v CROSS JOIN fixly_test_submissions f
                        CROSS JOIN mcq_attempts m
                        LIMIT 0
                    """)
                finally:
                    cursor.close()
            return {"status": "ok", "available": True, "message": "Assessments ready."}

        from db_pool import get_pool, release_connection

        pool = get_pool(db_url)
        conn = pool.getconn()
        try:
            cursor = conn.cursor()
            try:
                cursor.execute("""
                    SELECT s.deadline_at, s.draft_revision, s.proctor_token_hash, s.coding_grading,
                           v.created_at, f.response_payload, m.selected_answer
                    FROM test_sessions s CROSS JOIN violations v CROSS JOIN fixly_test_submissions f
                    CROSS JOIN mcq_attempts m
                    LIMIT 0
                """)
            finally:
                cursor.close()
            return {"status": "ok", "available": True, "message": "Assessments ready."}
        finally:
            release_connection(conn)

    return _run_bounded(
        _check,
        fallback_status="unavailable",
        fallback_message="Assessments are temporarily unavailable.",
    )


def probe_question_bank() -> dict[str, Any]:
    """Check that the private question bank folder holds the files exams need.

    Only file names are reported, never the folder path or any file contents.
    """
    from modules.assessment import missing_question_bank_files

    missing = missing_question_bank_files()
    if missing:
        return {
            "status": "missing",
            "available": False,
            "message": "Question bank files are missing: " + ", ".join(missing) + ". Set QUESTION_BANK_DIR.",
        }
    return {"status": "ok", "available": True, "message": "Question bank available."}


def probe_code_execution() -> dict[str, Any]:
    try:
        from services.code_runner.client import runner_configured

        # This only checks the configuration; it never sends code to the runner, so
        # it does not use any of the daily Judge0 runs.
        configured, _reason = runner_configured()
        if not configured:
            raise RuntimeError("code runner is not configured")
        return {"status": "ok", "available": True, "message": "Code runner available."}
    except Exception:
        return {
            "status": "unavailable",
            "available": False,
            "message": "Code execution is temporarily unavailable. You can continue using learning modules and MCQs.",
        }


def probe_ai_tutor() -> dict[str, Any]:
    from services.ai_tutor import client as tutor

    if tutor.is_remote():
        configured = tutor.readiness().get("llm") == "ok"
    else:
        configured = _local_llm_configured()
    if configured:
        return {"status": "ok", "available": True, "message": "AI tutor ready."}
    return {
        "status": "unconfigured",
        "available": False,
        "message": "AI tutor responses are temporarily unavailable.",
    }


def _local_llm_configured() -> bool:
    return bool(
        os.environ.get("OPENROUTER_API_KEY", "").strip()
        or settings.OPENROUTER_API_KEY
        or os.environ.get("GEMINI_API_KEY", "").strip()
        or os.environ.get("GOOGLE_API_KEY", "").strip()
        or settings.GEMINI_API_KEY
    )


def probe_rag() -> dict[str, Any]:
    def _check() -> dict[str, Any]:
        from services.ai_tutor import client as tutor

        if tutor.readiness().get("chromadb") != "ok":
            raise RuntimeError("vector index unavailable")
        return {
            "status": "ok",
            "available": True,
            "message": "Document retrieval ready.",
        }

    res = _run_bounded(
        _check,
        fallback_status="not_configured",
        fallback_message="Reference document retrieval is currently unavailable.",
    )
    if res["status"] in ("unavailable", "timeout", "not_configured"):
        res["status"] = "not_configured"
        res["available"] = False
    return res


def probe_background_workers() -> dict[str, Any]:
    with _WORKER_STATE_LOCK:
        last_tick = _WORKER_STATE["last_tick_at"]
        started = _WORKER_STATE["started_at"]
        last_error = _WORKER_STATE["last_error"]
    if started is None:
        return {"status": "starting", "available": True, "message": "Background workers initializing."}
    if last_error:
        return {"status": "degraded", "available": False, "message": "Background reconciliation reported a transient error."}
    if last_tick:
        return {"status": "ok", "available": True, "message": "Background workers healthy."}
    return {"status": "ok", "available": True, "message": "Background workers idle."}


def collect_feature_readiness(db_url: str | None = None) -> dict[str, Any]:
    """Return credential-free availability matrix for all independent platform capabilities."""
    active_db_url = os.environ.get("DATABASE_URL") if db_url is None else db_url
    active_db_url = (active_db_url or "").strip() or None

    start = time.perf_counter()
    db_probe = probe_database(active_db_url)
    assessment_probe = probe_assessments(active_db_url) if db_probe["available"] else {
        "status": "unavailable",
        "available": False,
        "message": "Assessments are temporarily unavailable.",
    }
    features = {
        "process": {"status": "ok", "available": True, "message": "Application process running."},
        "database": db_probe,
        "assessments": assessment_probe,
        "code_execution": probe_code_execution(),
        "ai_tutor": probe_ai_tutor(),
        "rag": probe_rag(),
        "background_workers": probe_background_workers(),
    }
    critical_ready = bool(features["database"]["available"] and features["assessments"]["available"])
    return {
        "status": "ready" if critical_ready else "not_ready",
        "critical_ready": critical_ready,
        "checked_in_ms": round((time.perf_counter() - start) * 1000, 1),
        "features": features,
    }
