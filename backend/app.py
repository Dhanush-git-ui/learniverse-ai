"""Learniverse core API: builds the FastAPI app from the feature modules.

Feature code lives in modules/<name>/ (identity, assessment, practice, admin,
analytics, college_sync) and services/<name>/ (code_runner, ai_tutor). This file
only wires them together: logging, startup work, middleware, routers and the SPA.
"""
import asyncio
import logging
import os
import sys

# Ensure backend directory is in sys.path
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
from log_redaction import StudentIdentifierRedactionFilter

for _handler in logging.getLogger().handlers:
    _handler.addFilter(StudentIdentifierRedactionFilter())
logger = logging.getLogger("learniverse.backend")
logger.addFilter(StudentIdentifierRedactionFilter())

from dotenv import load_dotenv

env_path = os.path.join(backend_dir, ".env")
if os.path.exists(env_path):
    load_dotenv(env_path)
load_dotenv()

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from starlette.middleware.gzip import GZipMiddleware
from starlette.requests import Request

import db_pool
import http_middleware
from config import ALLOWED_ORIGINS, settings
from rate_limiter import limiter
from utils.http_client import http_client

BACKGROUND_LOCK_ID = 724901


WEEKLY_RELEASE_INTERVAL_SECONDS = 300
_last_weekly_release = 0.0


def _release_weekly_tests():
    """Publish each plan's weekly cumulative test. Idempotent, so a repeat run creates nothing."""
    global _last_weekly_release
    import time

    from modules.assessment.weekly_tests import run_release_job

    if time.monotonic() - _last_weekly_release < WEEKLY_RELEASE_INTERVAL_SECONDS and _last_weekly_release:
        return
    _last_weekly_release = time.monotonic()
    try:
        run_release_job()
    except Exception:
        logger.exception("Weekly test release failed")


def _run_background_worker_cycle():
    """Expire finished exam windows and deliver queued post-submit events, on one worker at a time."""
    from modules.assessment.submit import expire_scheduled_attempts
    from modules.college_sync.outbox import reconcile_pending_outbox

    if db_pool.DB_URL:
        conn = None
        locked = False
        try:
            conn = db_pool.get_db_conn()
            if conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT pg_try_advisory_lock(%s)", (BACKGROUND_LOCK_ID,))
                    locked = bool((cur.fetchone() or [False])[0])
                if not locked:
                    return
                expire_scheduled_attempts()
                reconcile_pending_outbox(limit=25)
                _release_weekly_tests()
                return
        finally:
            if conn:
                if locked:
                    try:
                        with conn.cursor() as cur:
                            cur.execute("SELECT pg_advisory_unlock(%s)", (BACKGROUND_LOCK_ID,))
                    except Exception:
                        pass
                db_pool.release_db_conn(conn)
    expire_scheduled_attempts()
    reconcile_pending_outbox(limit=25)
    _release_weekly_tests()


@asynccontextmanager
async def lifespan(app: FastAPI):
    from modules.practice.code_routes import reset_code_execution_semaphore
    from modules.practice.topics import load_preloaded_topic
    from modules.practice.tutor_routes import reset_ai_tutor_semaphore
    from readiness_service import record_worker_heartbeat

    reset_code_execution_semaphore()
    reset_ai_tutor_semaphore()
    record_worker_heartbeat()
    if not db_pool.DB_URL and not settings.IS_DEV:
        raise RuntimeError("DATABASE_URL must be configured outside development")
    if db_pool.DB_URL:
        try:
            db_pool.get_pool(db_pool.DB_URL)
        except Exception as exc:
            logger.error("PostgreSQL pool initialization failed (%s)", type(exc).__name__)
            if not settings.IS_DEV:
                raise RuntimeError("PostgreSQL pool initialization failed") from exc

    try:
        for topic in ["Stack & Queue", "Linked Lists", "Sorting Algorithms", "Searching Algorithms", "Binary Trees", "Graph Algorithms"]:
            load_preloaded_topic(topic)
    except Exception as e:
        print(f"Failed to preload topics: {e}")

    async def finalize_expired_uploads():
        while True:
            await asyncio.sleep(10)
            try:
                await asyncio.to_thread(_run_background_worker_cycle)
                record_worker_heartbeat()
            except Exception as err:
                record_worker_heartbeat(error=type(err).__name__)
                logger.exception("Could not run background maintenance cycle")

    expiry_task = asyncio.create_task(finalize_expired_uploads())
    try:
        yield
    finally:
        expiry_task.cancel()
        try:
            await expiry_task
        except asyncio.CancelledError:
            pass

    db_pool.close_pool()
    await http_client.aclose()


_DOCS_ENABLED = settings.IS_DEV or os.environ.get("ENABLE_API_DOCS", "false").strip().lower() == "true"
app = FastAPI(
    title="Learniverse AI RAG Backend",
    lifespan=lifespan,
    docs_url="/docs" if _DOCS_ENABLED else None,
    redoc_url="/redoc" if _DOCS_ENABLED else None,
    openapi_url="/openapi.json" if _DOCS_ENABLED else None,
)

# Compression for API responses (reduces bandwidth and speeds up transfer)
app.add_middleware(GZipMiddleware, minimum_size=500)

app.state.limiter = limiter


def rate_limit_handler(request: Request, exc: Exception) -> Response:
    return _rate_limit_exceeded_handler(request, exc)


app.add_exception_handler(RateLimitExceeded, rate_limit_handler)

# Auto-bootstrap: ensure ChromaDB persistent folder exists to avoid silent failures
CHROMA_DIR = os.path.join(os.path.dirname(__file__), "chroma_db")
if not os.path.exists(CHROMA_DIR):
    try:
        os.makedirs(CHROMA_DIR, exist_ok=True)
        print(f"Created missing ChromaDB directory at: {CHROMA_DIR}")
    except Exception as e:
        print(f"Warning: Could not create ChromaDB directory: {e}")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-API-Key", "X-CSRF-Token"],
    max_age=3600,
)
http_middleware.install(app)

# --- Routers, grouped by module -------------------------------------------------
from modules.assessment.api import router as assessment_router
from modules.assessment.monitor import router as assessment_monitor_router
from modules.assessment.open_registration import guest_request_blocked, router as open_registration_router
from modules.assessment.question_bank_admin import router as admin_question_bank_router
from modules.assessment.exam_day import router as exam_day_router
from modules.college_sync.cdc import cdc_router
from modules.identity.router import auth_router
from modules.identity.dev_login import dev_login_router
from modules.analytics.router import analytics_router
from modules.analytics.portfolio import router as portfolio_router
from modules.analytics.readiness import router as readiness_index_router
from modules.analytics.teacher import router as teacher_router
from modules.practice.tutor_routes import router as tutor_router
from modules.practice.topics import router as topics_router
from modules.practice.code_routes import router as code_router
from modules.interview.routes import router as interview_router
from modules.practice.practise_next import router as practise_next_router
import health

app.include_router(assessment_router)
app.include_router(open_registration_router)


@app.middleware("http")
async def limit_link_registrations(request: Request, call_next):
    """Students who registered through a test link may only take that test."""
    if request.method != "OPTIONS" and guest_request_blocked(request.scope["path"], request.headers.get("authorization")):
        return JSONResponse({"detail": "This sign-in can only be used to take the test."}, status_code=403)
    return await call_next(request)


app.include_router(admin_question_bank_router)
app.include_router(exam_day_router)
app.include_router(cdc_router)
app.include_router(auth_router)
# Development-only test sign-in for e2e/; answers 404 unless ENV=development (see dev_login.py).
app.include_router(dev_login_router)
app.include_router(analytics_router)
app.include_router(readiness_index_router)
app.include_router(teacher_router)
app.include_router(assessment_monitor_router)
app.include_router(tutor_router)
app.include_router(portfolio_router)
app.include_router(health.router)
app.include_router(topics_router)
app.include_router(code_router)
app.include_router(interview_router)
app.include_router(practise_next_router)


@app.get("/")
def home():
    index_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dist", "index.html"))
    if os.path.isfile(index_path):
        return FileResponse(index_path, media_type="text/html")
    return {"message": "Learniverse Backend Running"}


# Serve built frontend (Vite `dist/`) when available, registered after all API routes so
# /{full_path:path} never shadows backend GET handlers.
DIST_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dist"))
if os.path.isdir(DIST_DIR):
    try:
        app.mount("/_dist", StaticFiles(directory=DIST_DIR), name="dist")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def _serve_spa(full_path: str):
            if full_path.startswith("api") or full_path.startswith("health"):
                raise HTTPException(status_code=404)
            file_path = os.path.realpath(os.path.join(DIST_DIR, full_path))
            inside_dist = os.path.commonpath([file_path, os.path.realpath(DIST_DIR)]) == os.path.realpath(DIST_DIR)
            if inside_dist and os.path.isfile(file_path):
                return FileResponse(file_path)
            index_path = os.path.join(DIST_DIR, "index.html")
            if os.path.exists(index_path):
                return FileResponse(index_path, media_type="text/html")
            raise HTTPException(status_code=404)
    except Exception as e:
        print(f"Warning: could not mount frontend dist directory: {e}")


if __name__ == "__main__":
    import uvicorn

    if os.environ.get("ENV", "development") == "development":
        uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
    else:
        uvicorn.run("app:app", host="0.0.0.0", port=8000, workers=4)
