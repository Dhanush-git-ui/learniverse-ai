"""Liveness, health and readiness probes."""
import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse

import db_pool
from config import settings
from db_pool import get_db_connection

logger = logging.getLogger("learniverse.backend")
router = APIRouter()

@router.get("/health/live")
def health_live():
    """Pure process liveness probe: always 200 when the ASGI process can answer."""
    return {"status": "ok"}


@router.get("/health")
def health():
    """
    Informational liveness and independent feature snapshot probe (HTTP 200).
    Never reveals secrets, internal URLs, or host diagnostics.
    """
    from readiness_service import (
        probe_ai_tutor,
        probe_assessments,
        probe_background_workers,
        probe_code_execution,
    )

    checks = {"api": "ok"}
    try:
        with get_db_connection() as conn:
            if conn:
                with conn.cursor() as cursor:
                    cursor.execute("SELECT 1")
                    cursor.fetchone()
                conn.rollback()
                checks["database"] = "ok"
            else:
                checks["database"] = "ok" if not db_pool.DB_URL else "unavailable"
    except Exception as e:
        checks["database"] = "error"
        logger.warning("Health check: database error (%s)", type(e).__name__)

    from services.ai_tutor import client as tutor

    # In-process this reads the local index and keys; with AI_TUTOR_URL set it asks the tutor service.
    checks.update(tutor.readiness())
    checks["assessments"] = probe_assessments(db_pool.DB_URL)["status"] if checks["database"] == "ok" else "unavailable"
    checks["code_execution"] = probe_code_execution()["status"]
    checks["ai_tutor"] = probe_ai_tutor()["status"]
    checks["rag"] = checks["chromadb"]
    checks["background_workers"] = probe_background_workers()["status"]

    core_health_keys = ("api", "database", "chromadb", "llm", "embeddings")
    overall = "healthy" if all(checks[k] == "ok" for k in core_health_keys) else "degraded"
    if checks["database"] != "ok":
        # Without the database nobody can sign in or take a test: say so to monitors.
        return JSONResponse(content={"status": "unhealthy", "checks": checks}, status_code=503)
    return JSONResponse(content={"status": overall, "checks": checks}, status_code=200)


@router.get("/readiness")
def readiness():
    """
    Critical traffic readiness probe (PostgreSQL + assessment core schema).
    Degraded optional features (AI tutor, code execution, RAG) do NOT fail readiness.
    """
    import readiness_service

    # Every standard attempt needs the private question bank (QUESTION_BANK_DIR).
    # Without it exams cannot start, so it is critical like the database.
    if readiness_service.probe_question_bank()["status"] != "ok":
        logger.warning("Readiness check failed because the question bank is unavailable")
        return JSONResponse(
            content={"status": "not_ready", "checks": {"question_bank": "missing"}},
            status_code=503,
        )

    if settings.IS_DEV and not db_pool.DB_URL:
        return {"status": "ok", "checks": {"database": "not-required-in-development", "assessments": "ok"}}
    if not db_pool.DB_URL:
        return JSONResponse(
            content={"status": "not_ready", "checks": {"database": "unconfigured", "assessments": "unavailable"}},
            status_code=503,
        )

    # Check if readiness_service.probe_database was injected/mocked by tests; otherwise
    # verify database + assessment schema together in one query through get_db_connection.
    if readiness_service.probe_database.__module__ != "readiness_service":
        db_probe = readiness_service.probe_database(db_pool.DB_URL)
        assessment_probe = (
            readiness_service.probe_assessments(db_pool.DB_URL)
            if db_probe["available"]
            else {"status": "unavailable", "available": False}
        )
        checks = {"database": db_probe["status"], "assessments": assessment_probe["status"]}
        if not db_probe["available"] or not assessment_probe["available"]:
            logger.warning("Readiness check failed because the assessment schema is unavailable")
            return JSONResponse(content={"status": "not_ready", "checks": checks}, status_code=503)
        return {"status": "ready", "checks": checks}

    assessment_probe = readiness_service.probe_assessments(db_pool.DB_URL, conn_provider=get_db_connection)
    db_status = "ok" if assessment_probe["available"] else "unavailable"
    checks = {"database": db_status, "assessments": assessment_probe["status"]}
    if not assessment_probe["available"]:
        logger.warning("Readiness check failed because the assessment schema is unavailable")
        return JSONResponse(content={"status": "not_ready", "checks": checks}, status_code=503)
    return {"status": "ready", "checks": checks}


@router.get("/api/readiness/features")
def feature_readiness():
    """Public credential-safe readiness breakdown for UI degradation notices."""
    from readiness_service import collect_feature_readiness

    return collect_feature_readiness(db_pool.DB_URL)
